import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {generateKeyPairSync,sign,createHash,randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {UPDATE_REPOSITORY} from '../packages/contracts/updates.ts';
import {UPDATE_MAGIC,SIGNATURE_CONTEXT,stageUpdatePackage,verifySlot,validateManifest} from '../packages/domain/update-package.ts';
import {chooseCandidate,GitHubReleaseTransport,UpdateManager,UpdateSlots} from '../packages/domain/update-manager.ts';
import {translate} from '../packages/contracts/localization.ts';
import {ManagedUpdateSupervisor,MANAGED_RESTART_EXIT} from '../packages/domain/update-supervisor.ts';

const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'pem'});
const target={platform:'win32',arch:'x64',profile:'personal',dataSchema:1};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function makePackage(version,{compatibility=target,healthy=true,extra=[],override={}}={}){
  // The health module is a controlled test fixture. No external repository code is used.
  const script=Buffer.from('console.log(JSON.stringify({version:'+JSON.stringify(version)+',healthy:'+healthy+'}));setInterval(()=>{},1000);');
  const inputs=compatibility.platform==='win32-browser'?[{path:'server.cjs',bytes:script,executable:true},...['bridge.js','renderer.js','renderer.css','index.html','document-worker.cjs','pdf-assets.zip','browser-version.json'].map(name=>({path:name,bytes:Buffer.from(name+' '+version),executable:false})),...extra]:[{path:compatibility.platform==='darwin'?'Contents/MacOS/Electron':'electron.exe',bytes:Buffer.from('fixture '+version),executable:true},{path:'health.mjs',bytes:script,executable:false},...extra];
  const manifest={schemaVersion:1,repository:UPDATE_REPOSITORY,version,...compatibility,entrypoint:inputs[0].path,files:inputs.map(file=>({path:file.path,size:file.bytes.length,sha256:digest(file.bytes),executable:file.executable})),...override};
  const data=Buffer.from(JSON.stringify(manifest)),length=Buffer.alloc(4);length.writeUInt32LE(data.length);
  return Buffer.concat([UPDATE_MAGIC,length,data,sign(null,Buffer.concat([SIGNATURE_CONTEXT,data]),privateKey),...inputs.map(file=>file.bytes)]);
}
function fixture(t,profile='personal',physical=false){
  fs.mkdirSync('test-output',{recursive:true});
  const parent=physical?'D:\\Looping-AI-Pocket-Phase01D-Test':path.resolve('test-output');
  const root=fs.mkdtempSync(path.join(parent,'update-controlled-'));
  if(!physical)t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  else console.log('Physical USB controlled fixture:',root);
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const ws=new Workspace(root);ws.initialize();ws.createDirectory('updates/downloads');return ws;
}
function staged(ws,bytes,version,compatibility=target){
  const relative='updates/downloads/'+randomUUID()+'.pocket-update';fs.writeFileSync(ws.resolve(relative,true),bytes);
  return stageUpdatePackage(ws,relative,key,compatibility,version);
}
function release(version,bytes,compatibility=target){
  const tag='v'+version,name='Looping-AI-Pocket-'+version+'-'+compatibility.platform+'-'+compatibility.arch+'-'+compatibility.profile+'.pocket-update';
  return {tag_name:tag,draft:false,prerelease:false,body:'Controlled release '+version,assets:[{name,state:'uploaded',size:bytes.length,digest:'sha256:'+digest(bytes),browser_download_url:'https://github.com/'+UPDATE_REPOSITORY+'/releases/download/'+tag+'/'+name}]};
}
async function serverFixture(t,bytes){
  let interrupt=false,corrupt=false,requests=0;
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/releases'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify([release('0.2.0',bytes)]));return;}
    if(req.url!=='/package'){res.writeHead(404).end();return;}
    requests++;res.setHeader('Content-Length',bytes.length);
    const first=Math.floor(bytes.length/2);res.write(bytes.subarray(0,first));await pause(150);
    if(interrupt){res.destroy();return;}
    const rest=Buffer.from(bytes.subarray(first));if(corrupt)rest[rest.length-1]^=1;
    res.end(rest);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port;
  const transport={releases:async signal=>(await fetch(url+'/releases',{signal})).json(),asset:async(candidate,signal)=>{
    const response=await fetch(url+'/package',{signal});return response.body;
  }};
  return {transport,interrupt:value=>{interrupt=value;},corrupt:value=>{corrupt=value;},requests:()=>requests};
}
test('release selection filters wrong target, older versions, prereleases and unverified assets',()=>{
  const bytes=makePackage('0.2.0');
  const good=release('0.2.0',bytes),latest=release('0.3.0',bytes);
  latest.prerelease=true;
  const wrong=release('9.0.0',bytes,{...target,arch:'arm64'});
  const unverified=release('8.0.0',bytes);delete unverified.assets[0].digest;
  const redirect=release('7.0.0',bytes);redirect.assets[0].browser_download_url='https://example.invalid/file';
  const result=chooseCandidate([latest,wrong,unverified,redirect,good,release('0.0.9',bytes)],'0.1.0',target);
  assert.equal(result.version,'0.2.0');assert.equal(result.sha256,digest(bytes));assert.equal(chooseCandidate([good],'0.2.0',target),null);
});
test('signed framed package verifies actual files and rejects tampering, bad key, version and target',t=>{
  const ws=fixture(t);const bytes=makePackage('0.2.0');const good=staged(ws,bytes,'0.2.0');
  assert.equal(verifySlot(ws,good.id,key,target).version,'0.2.0');
  const corrupt=Buffer.from(bytes);corrupt[corrupt.length-1]^=1;
  assert.throws(()=>staged(ws,corrupt,'0.2.0'),/hash mismatch/);
  assert.throws(()=>staged(ws,bytes,'0.3.0'),/version mismatch/);
  assert.throws(()=>staged(ws,makePackage('0.2.0',{compatibility:{...target,arch:'arm64'}}),'0.2.0'),/Incompatible/);
  assert.throws(()=>staged(ws,makePackage('0.2.0',{extra:[{path:'../outside.txt',bytes:Buffer.from('unsafe'),executable:false}]}),'0.2.0'),/Unsafe/);
  const relative='updates/downloads/test-key.pocket-update';fs.writeFileSync(ws.resolve(relative,true),bytes);
  assert.throws(()=>stageUpdatePackage(ws,relative,null,target,'0.2.0'),/No approved/);
  assert.throws(()=>stageUpdatePackage(ws,relative,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}),target,'0.2.0'),/signature/);
  fs.writeFileSync(ws.resolve('updates/slots/'+good.id+'/payload/health.mjs'),'tampered');
  assert.throws(()=>verifySlot(ws,good.id,key,target),/size|integrity/);
});
test('case collisions, private traversal and extra slot bytes are rejected',t=>{
  const ws=fixture(t);
  assert.throws(()=>staged(ws,makePackage('0.2.0',{extra:[{path:'HEALTH.mjs',bytes:Buffer.from('x'),executable:false}]}),'0.2.0'),/Colliding/);
  const good=staged(ws,makePackage('0.2.0'),'0.2.0');
  fs.writeFileSync(ws.resolve('updates/slots/'+good.id+'/payload/unlisted.js',true),'not approved');
  assert.throws(()=>verifySlot(ws,good.id,key,target),/integrity/);
});
test('offline default, explicit session authorization, actual streaming interruption, retry and integrity checks',async t=>{
  const ws=fixture(t);const bytes=makePackage('0.2.0',{extra:[{path:'resources/data.bin',bytes:Buffer.alloc(128*1024,5),executable:false}]});
  const remote=await serverFixture(t,bytes),manager=new UpdateManager(ws,'0.1.0',target,key,remote.transport);
  await assert.rejects(manager.check(),/authorization/);assert.equal(remote.requests(),0);
  assert.equal(manager.authorizeOnline().canCheck,true);
  assert.equal((await manager.check()).latestCompatibleVersion,'0.2.0');
  remote.interrupt(true);
  const running=manager.download();for(let i=0;i<50&&manager.status().downloadedBytes===0;i++)await pause(10);const progress=manager.status();
  assert.equal(progress.phase,'downloading');assert.ok(progress.downloadedBytes>0&&progress.downloadedBytes<bytes.length);
  assert.equal((await running).phase,'error');assert.equal(fs.readdirSync(ws.resolve('updates/downloads')).filter(name=>name.endsWith('.partial')).length,0);
  remote.interrupt(false);remote.corrupt(true);assert.equal((await manager.download()).phase,'error');
  remote.corrupt(false);const result=await manager.download();
  assert.equal(result.phase,'verified');assert.equal(result.downloadedBytes,bytes.length);assert.equal(result.canInstall,false);
  await manager.shutdown();assert.equal(manager.status().onlineAuthorized,false);
});
test('missing approved key permits metadata only and blocks download without request',async t=>{
  const ws=fixture(t),remote=await serverFixture(t,makePackage('0.2.0'));
  const manager=new UpdateManager(ws,'0.1.0',target,null,remote.transport);
  manager.authorizeOnline();const result=await manager.check();
  assert.equal(result.phase,'available');assert.equal(result.canDownload,false);await assert.rejects(manager.download(),/unavailable/);assert.equal(remote.requests(),0);
});
test('institutional network stays disabled and offline import requires trusted administrator and verified compatible package',async t=>{
  const ws=fixture(t,'institutional'),compatibility={platform:'darwin',arch:'arm64',profile:'institutional',dataSchema:1};
  const transport={releases:()=>{throw Error('Network must not be called');},asset:()=>{throw Error('Network must not be called');}};
  const manager=new UpdateManager(ws,'0.1.0',compatibility,key,transport);
  assert.throws(()=>manager.authorizeOnline(),/offline/);await assert.rejects(manager.check(),/authorization/);
  const file=ws.resolve('updates/downloads/offline-test.pocket-update',true);fs.writeFileSync(file,makePackage('0.2.0',{compatibility}));
  const admin={session:{userId:'fictional-admin',role:'administrator',authenticated:true,expiresAt:Date.now()+60000,locked:false},governanceApproved:true,emergencyStopped:false};
  assert.throws(()=>manager.importOffline(file,{...admin,session:null}),/administrator/);
  assert.throws(()=>manager.importOffline(file,{...admin,session:{...admin.session,role:'operator'}}),/administrator/);
  assert.equal(manager.importOffline(file,admin).phase,'verified');assert.equal(manager.status().canInstall,false);
});
test('GitHub client rejects arbitrary initial URL and unapproved redirects',async ()=>{
  const transport=new GitHubReleaseTransport((...args)=>globalThis.fetch(...args)),candidate=chooseCandidate([release('0.2.0',makePackage('0.2.0'))],'0.1.0',target);
  await assert.rejects(transport.asset({...candidate,url:'https://example.invalid/file'},new AbortController().signal),/Unapproved/);
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1:9000/private'}});
  try{await assert.rejects(transport.asset(candidate,new AbortController().signal),/Unapproved release redirect/);}
  finally{globalThis.fetch=original;}
});
test('controlled update starts actual validated fixture processes, preserves data, restores and recovers interrupted state',async t=>{
  const ws=fixture(t);const baseline=staged(ws,makePackage('0.1.0'),'0.1.0'),bad=staged(ws,makePackage('0.3.0',{healthy:false}),'0.3.0');
  const remote=await serverFixture(t,makePackage('0.2.0'));
  const paths=['projects/Fictional/Documents/input.txt','models/model.gguf','workspace/conversations.json','config/preferences.json','Structure/Journaux/protected.txt'];
  for(const file of paths){ws.createDirectory(file.split('/').slice(0,-1).join('/'));fs.writeFileSync(ws.resolve(file,true),'synthetic preserved '+file);}
  const before=paths.map(file=>digest(fs.readFileSync(ws.resolve(file))));
  const slots=new UpdateSlots(ws,target,key);slots.initialize(baseline.id);
  let child=null;const events=[];
  async function drain(){
    if(child){const owned=child;child=null;if(owned.exitCode===null&&owned.signalCode===null){const closed=new Promise(resolve=>owned.once('close',resolve));owned.kill();await closed;}events.push('drained');}
  }
  async function launch(slot){
    const script=ws.resolve('updates/slots/'+slot.id+'/payload/health.mjs');
    child=spawn(process.execPath,[script],{cwd:ws.root,windowsHide:true,stdio:['ignore','pipe','ignore']});
    const owned=child;let timer;
    try{
      const message=await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('Fixture readiness timeout')),5000);owned.stdout.once('data',chunk=>resolve(JSON.parse(chunk.toString())));owned.once('error',reject);owned.once('close',()=>reject(Error('Fixture exited early')));});
      events.push(message.version+':'+message.healthy);
      if(!message.healthy||message.version!==slot.version){await drain();return false;}return true;
    }finally{clearTimeout(timer);}
  }
  const supervisor={drain,startAndValidate:launch,restorePrevious:async previous=>{await drain();assert.equal(await launch(previous),true);}};
  try{
    assert.equal(await launch(baseline),true);
    const manager=new UpdateManager(ws,'0.1.0',target,key,remote.transport,{slots,supervisor});
    manager.authorizeOnline();await manager.check();assert.equal((await manager.download()).canInstall,true);
    const installed=await manager.install();assert.equal(installed.phase,'installed');assert.equal(installed.currentVersion,'0.2.0');assert.equal(installed.previousVersion,'0.1.0');
    const candidate=slots.current().active;assert.equal(candidate.version,'0.2.0');
    await assert.rejects(slots.activate(bad.id,supervisor),/did not validate/);assert.equal(slots.current().active.version,'0.2.0');assert.equal(slots.current().pending,false);
    const restored=await manager.restore();assert.equal(restored.phase,'restored');assert.equal(restored.currentVersion,'0.1.0');assert.equal(slots.current().active.version,'0.1.0');
    const state=JSON.parse(fs.readFileSync(ws.resolve('updates/installation.json'),'utf8'));
    ws.atomicWrite('updates/installation.json',JSON.stringify({...state,pending:{candidate:candidate.id,kind:'install'}}));
    slots.recoverInterrupted();assert.equal(slots.current().active.version,'0.1.0');assert.equal(slots.current().pending,false);
    assert.ok(events.includes('0.3.0:false'));assert.ok(events.filter(entry=>entry==='drained').length>=3);
    assert.deepEqual(paths.map(file=>digest(fs.readFileSync(ws.resolve(file)))),before);
  }finally{await drain();}
});
test('software updates labels are bilingual',()=>{
  for(const label of ['Software Updates','Check for updates','Installed version','Restore previous version','Download progress','Import approved offline package'])assert.notEqual(translate('fr',label),label);
});
test('browser packages authenticate and maintain independent desktop and browser activation pointers',t=>{
  const ws=fixture(t),browser={...target,platform:'win32-browser'};
  const desktop=staged(ws,makePackage('0.1.0'),'0.1.0'),initial=staged(ws,makePackage('0.1.2',{compatibility:browser}),'0.1.2',browser),candidate=staged(ws,makePackage('0.1.3',{compatibility:browser}),'0.1.3',browser);
  const desktopSlots=new UpdateSlots(ws,target,key),browserSlots=new UpdateSlots(ws,browser,key);desktopSlots.initialize(desktop.id);browserSlots.initialize(initial.id);
  assert.throws(()=>verifySlot(ws,candidate.id,key,target),/Incompatible/);assert.throws(()=>verifySlot(ws,desktop.id,key,browser),/Incompatible/);
  assert.throws(()=>staged(ws,makePackage('0.1.3',{compatibility:browser,extra:[{path:'arbitrary.mjs',bytes:Buffer.from('x'),executable:false}]}),'0.1.3',browser),/Unexpected browser/);
  const run=randomUUID();browserSlots.queueChange(candidate.id,'install',run);browserSlots.commitQueued(run,candidate.id);
  assert.equal(browserSlots.current().active.version,'0.1.3');assert.equal(desktopSlots.current().active.id,desktop.id);
  const back=randomUUID();browserSlots.queueChange(initial.id,'restore',back);browserSlots.commitQueued(back,initial.id);assert.equal(browserSlots.current().active.version,'0.1.2');assert.equal(desktopSlots.current().active.id,desktop.id);
});

test('managed supervisor commits a healthy actual child, restores previous, rejects failed trial and preserves data',async t=>{
  const ws=fixture(t,'personal',process.env.POCKET_PHASE09_USB_TEST==='1'),slots=new UpdateSlots(ws,target,key);
  const baseline=staged(ws,makePackage('0.1.0'),'0.1.0');
  const update=staged(ws,makePackage('0.2.0'),'0.2.0');
  const bad=staged(ws,makePackage('0.3.0'),'0.3.0');
  slots.initialize(baseline.id);
  const paths=['projects/sample.txt','models/sample.gguf','workspace/dialogue.json','config/preferences.json','Structure/Journaux/protected.txt'];
  for(const relative of paths){ws.createDirectory(relative.split('/').slice(0,-1).join('/'));ws.atomicWrite(relative,'synthetic '+relative);}
  const hashes=()=>paths.map(relative=>digest(fs.readFileSync(ws.resolve(relative))));
  const before=hashes(),events=[];
  const script=`const fs=require('node:fs'); const [health,ack,record,command]=process.argv.slice(1); const parsed=JSON.parse(record); parsed.pid=process.pid; if(command==='bad')process.exit(7); fs.writeFileSync(health+'.partial',JSON.stringify(parsed)); fs.renameSync(health+'.partial',health); const timer=setInterval(()=>{if(fs.existsSync(ack)){clearInterval(timer);console.log('ready');process.stdin.resume();process.stdin.once('data',data=>process.exit(Number(data.toString())));}},20);`;
  const plans=[{slot:baseline.id,next:update.id,kind:'install'},{slot:update.id,next:baseline.id,kind:'restore'},{slot:baseline.id,next:bad.id,kind:'install'},{slot:bad.id,bad:true},{slot:baseline.id}];
  const children=[];
  const supervisor=new ManagedUpdateSupervisor(ws,slots,launch=>{
    const plan=plans.shift();assert.equal(launch.slot.id,plan.slot);events.push(launch.slot.version);
    const folder=ws.resolve('updates/handshake');const result={schemaVersion:1,workspaceId:ws.id,runId:launch.runId,slotId:launch.slot.id,version:launch.slot.version};
    const child=spawn(process.execPath,['-e',script,path.join(folder,launch.runId+'.health.json'),path.join(folder,launch.runId+'.ack.json'),JSON.stringify(result),plan.bad?'bad':'ok'],{cwd:ws.root,windowsHide:true,stdio:['pipe','pipe','ignore']});
    children.push(child);let alive=true;
    const closed=new Promise(resolve=>child.once('close',(code,signal)=>{alive=false;resolve({code,signal});}));
    child.stdout.once('data',()=>{if(plan.next){slots.queueChange(plan.next,plan.kind,launch.runId);child.stdin.end(String(MANAGED_RESTART_EXIT));}else child.stdin.end('0');});
    return {pid:child.pid,alive:()=>alive,closed,stop:async()=>{if(alive)child.kill();await closed;}};
  },5000);
  try{assert.equal(await supervisor.run(),0);assert.equal(plans.length,0);assert.deepEqual(events,['0.1.0','0.2.0','0.1.0','0.3.0','0.1.0']);assert.equal(slots.current().active.id,baseline.id);assert.equal(slots.current().pending,false);assert.equal(JSON.parse(fs.readFileSync(ws.resolve('updates/last-result.json'),'utf8')).state,'rolled-back');assert.deepEqual(hashes(),before);assert.ok(children.every(child=>child.exitCode!==null||child.signalCode!==null));}
  finally{await supervisor.shutdown();}
  slots.queueChange(update.id,'install',randomUUID());assert.equal(slots.recoverForLaunch().slot.id,baseline.id);assert.equal(slots.current().pending,false);
  ws.atomicWrite('updates/installation.json','corrupt');assert.equal(slots.recoverForLaunch().slot.id,baseline.id);assert.deepEqual(hashes(),before);
});

test('managed launcher can validate a required staged package before any older application starts',async t=>{
  const ws=fixture(t),browser={...target,platform:'win32-browser'},slots=new UpdateSlots(ws,browser,key);
  const old=staged(ws,makePackage('0.2.2',{compatibility:browser}),'0.2.2',browser),next=staged(ws,makePackage('0.3.0',{compatibility:browser}),'0.3.0',browser);slots.initialize(old.id);
  const launched=[];
  const supervisor=new ManagedUpdateSupervisor(ws,slots,launch=>{
    launched.push(launch.slot.version);const folder=ws.resolve('updates/handshake');const receipt={schemaVersion:1,workspaceId:ws.id,runId:launch.runId,slotId:launch.slot.id,version:launch.slot.version};
    const script=`const fs=require('node:fs');const [health,ack,record]=process.argv.slice(1);const value=JSON.parse(record);value.pid=process.pid;fs.writeFileSync(health,JSON.stringify(value));const timer=setInterval(()=>{if(fs.existsSync(ack)){clearInterval(timer);process.exit(0);}},20);`;
    const child=spawn(process.execPath,['-e',script,path.join(folder,launch.runId+'.health.json'),path.join(folder,launch.runId+'.ack.json'),JSON.stringify(receipt)],{cwd:ws.root,windowsHide:true,stdio:'ignore'});let alive=true;const closed=new Promise(resolve=>child.once('close',(code,signal)=>{alive=false;resolve({code,signal});}));return {pid:child.pid,alive:()=>alive,closed,stop:async()=>{if(alive)child.kill();await closed;}};
  },5000);
  try{assert.equal(await supervisor.run(next.id),0);assert.deepEqual(launched,['0.3.0']);assert.equal(slots.current().active.version,'0.3.0');assert.equal(slots.current().pending,false);}finally{await supervisor.shutdown();}
});

test('explicit real GitHub transport stays idle until approval, revokes and respects strict offline launch',async t=>{
  const ws=fixture(t);let calls=0;
  const bytes=makePackage('0.2.0');
  const transport=new GitHubReleaseTransport(async(url,opts)=>{
    calls++;
    assert.equal(opts.credentials,'omit');
    assert.match(String(url),/^https:\/\/api\.github\.com\/repos\//);
    return Response.json([release('0.2.0',bytes)]);
  });
  const mgr=new UpdateManager(ws,'0.1.0',target,key,transport);
  assert.equal(mgr.status().onlineAuthorized,false);
  await assert.rejects(mgr.check(),/authorization/);assert.equal(calls,0);
  const old=process.env.POCKET_STRICT_OFFLINE;
  try{process.env.POCKET_STRICT_OFFLINE='1';assert.throws(()=>mgr.authorizeOnline(),/Strict offline/);}
  finally{if(old===undefined)delete process.env.POCKET_STRICT_OFFLINE;else process.env.POCKET_STRICT_OFFLINE=old;}
  mgr.authorizeOnline();assert.equal(calls,0);
  const result=await mgr.check();assert.equal(result.phase,'available');assert.equal(result.candidateBytes,bytes.length);assert.equal(calls,1);
  await mgr.revokeOnline();assert.equal(mgr.status().onlineAuthorized,false);
  await assert.rejects(mgr.download(),/authorization/);assert.equal(calls,1);
  await mgr.shutdown();
});
