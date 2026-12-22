import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {PrivacyCleanupManager} from '../packages/domain/privacy-cleanup.ts';
import {Workspace} from '../packages/domain/workspace.ts';
import {makeCleanupFixture,disposableFiles,protectedHashes} from './fixtures/privacy-cleanup.mjs';
import {CLEANUP_CATEGORIES} from '../packages/contracts/privacy-cleanup.ts';
import {portableOllamaEnvironment,redactPortableOllamaLog} from '../packages/domain/ollama-portable.ts';
import {desktopPortableEnvironment} from '../packages/domain/portable-environment.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';

function fixture(t,profile='personal'){
  fs.mkdirSync('test-output',{recursive:true});const parent=fs.mkdtempSync(path.resolve('test-output/phase08-controlled-'));t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  return {parent,ws:makeCleanupFixture(path.join(parent,'workspace'),profile)};
}
const bytes=Object.values(disposableFiles).reduce((sum,value)=>sum+Buffer.byteLength(value),0);
test('cleanup preview deletes nothing; selected known artifacts are removed and every protected hash survives',async t=>{
  const {ws}=fixture(t),before=protectedHashes(ws);let cache=1024,clears=0;
  const manager=new PrivacyCleanupManager(ws,()=>true,{cacheSize:async()=>cache,clear:async()=>{cache=0;clears++;}});
  const preview=await manager.preview([...CLEANUP_CATEGORIES]);assert.equal(preview.files,7);assert.equal(preview.bytes,bytes);assert.equal(preview.groups.find(group=>group.id==='renderer-session').bytes,1024);assert.equal(clears,0);
  assert.ok(Object.keys(disposableFiles).every(relative=>fs.existsSync(ws.resolve(relative))));
  const result=await manager.execute(preview.id);assert.equal(result.state,'complete');assert.equal(result.removedFiles,7);assert.equal(result.removedBytes,bytes);assert.equal(result.session,'cleared');assert.equal(result.sessionCacheAfter,0);assert.equal(clears,1);assert.deepEqual(protectedHashes(ws),before);
  assert.ok(Object.keys(disposableFiles).every(relative=>!fs.existsSync(ws.resolve(relative,true))));
  await assert.rejects(manager.execute(preview.id),/expired or changed/);
});
test('invalid categories, unapproved plan, active tasks and changed or new files fail closed',async t=>{
  const {ws}=fixture(t);let idle=false;const manager=new PrivacyCleanupManager(ws,()=>idle);
  await assert.rejects(manager.preview(['../logs']),/Invalid cleanup/);await assert.rejects(manager.preview(['engine-cache','engine-cache']),/Invalid cleanup/);
  const preview=await manager.preview(['engine-temp']);await assert.rejects(manager.execute(preview.id),/Pause active tasks/);idle=true;
  await assert.rejects(manager.execute(randomUUID()),/expired or changed/);
  fs.writeFileSync(ws.resolve('temp/llama/work.tmp'),'changed after preview');fs.writeFileSync(ws.resolve('temp/ollama/new.tmp',true),'new after preview');
  const result=await manager.execute(preview.id);assert.equal(result.state,'partial');assert.equal(result.removedFiles,1);assert.equal(result.skippedFiles,1);
  assert.equal(fs.readFileSync(ws.resolve('temp/llama/work.tmp'),'utf8'),'changed after preview');assert.equal(fs.readFileSync(ws.resolve('temp/ollama/new.tmp'),'utf8'),'new after preview');
});
test('hard links, junctions and misplaced sensitive payloads are blocked',async t=>{
  const {ws,parent}=fixture(t),outside=path.join(parent,'outside');fs.mkdirSync(outside);const sentinel=path.join(outside,'sentinel.txt');fs.writeFileSync(sentinel,'outside protected');
  fs.linkSync(sentinel,ws.resolve('cache/llama/alias',true));fs.symlinkSync(outside,ws.resolve('cache/ollama/junction',true),process.platform==='win32'?'junction':'dir');
  fs.writeFileSync(ws.resolve('cache/ollama/accidental.pdf',true),'protected payload');
  const manager=new PrivacyCleanupManager(ws,()=>true);const plan=await manager.preview(['engine-cache']);assert.equal(plan.blocked,3);assert.equal(plan.files,2);
  const result=await manager.execute(plan.id);assert.equal(result.state,'partial');assert.equal(result.removedFiles,2);assert.equal(fs.readFileSync(sentinel,'utf8'),'outside protected');assert.ok(fs.existsSync(ws.resolve('cache/ollama/accidental.pdf')));
});
test('directory replacement after preview is refused and no external file is touched',async t=>{
  const {ws,parent}=fixture(t),outside=path.join(parent,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'work.tmp'),'outside data');
  const manager=new PrivacyCleanupManager(ws,()=>true);const plan=await manager.preview(['engine-temp']);
  fs.renameSync(ws.resolve('temp/ollama'),ws.resolve('temp/old-ollama',true));fs.symlinkSync(outside,path.join(ws.root,'temp','ollama'),process.platform==='win32'?'junction':'dir');
  const result=await manager.execute(plan.id);assert.equal(result.skippedFiles,1);assert.equal(fs.readFileSync(path.join(outside,'work.tmp'),'utf8'),'outside data');assert.ok(fs.existsSync(ws.resolve('temp/old-ollama/work.tmp')));
});
test('expired previews, scan limits, institutional state and workspace replacement are rejected',async t=>{
  const {ws,parent}=fixture(t),manager=new PrivacyCleanupManager(ws,()=>true);
  const plan=await manager.preview(['engine-cache']);const clock=t.mock.method(Date,'now',()=>new Date(plan.expiresAt).getTime()+1000);await assert.rejects(manager.execute(plan.id),/expired/);clock.mock.restore();
  const deep='cache/llama/'+Array.from({length:26},(_,index)=>'d'+index).join('/');ws.createDirectory(deep);fs.writeFileSync(ws.resolve(deep+'/file',true),'keep');
  const limited=await manager.preview(['engine-cache']);assert.equal(limited.groups[0].limited,true);assert.equal(limited.files,0);assert.ok(fs.existsSync(ws.resolve('cache/llama/cuda/compiled.bin')));
  const next=await manager.preview(['engine-temp']);const old=path.join(parent,'original');fs.renameSync(ws.root,old);makeCleanupFixture(ws.root);
  await assert.rejects(manager.execute(next.id),/disconnected or replaced/);assert.ok(fs.existsSync(path.join(old,'temp','llama','work.tmp')));
  const institutional=makeCleanupFixture(path.join(parent,'institutional'),'institutional');await assert.rejects(new PrivacyCleanupManager(institutional,()=>true).preview(['technical-logs']),/Institutional/);
});
test('actual progress, cancellation and session failure report partial or cancelled results',async t=>{
  const {ws}=fixture(t);for(let index=0;index<60;index++)fs.writeFileSync(ws.resolve('temp/ollama/'+index+'.tmp',true),'temporary');
  const manager=new PrivacyCleanupManager(ws,()=>true);const plan=await manager.preview(['engine-temp']);const pending=manager.execute(plan.id);
  await delay(5);const progress=manager.status();assert.equal(progress.state,'running');assert.ok(progress.processedFiles<plan.files);
  const cancelled=await manager.cancel();assert.equal(cancelled.state,'cancelled');assert.equal((await pending).removedFiles,cancelled.removedFiles);assert.ok(cancelled.removedFiles<plan.files);
  assert.equal(cancelled.removedFiles,plan.files-(await manager.preview(['engine-temp'])).files);
  const session=new PrivacyCleanupManager(ws,()=>true,{cacheSize:async()=>512,clear:async()=>{throw new Error('controlled failure');}});
  const preview=await session.preview(['renderer-session','technical-logs']);const result=await session.execute(preview.id);assert.equal(result.state,'partial');assert.equal(result.session,'failed');assert.equal(result.removedFiles,2);
});
test('Ollama portable environment routes CUDA, XDG, temp, model and profile to the relocated workspace',t=>{
  const {ws,parent}=fixture(t);const newRoot=path.join(parent,'relocated');fs.renameSync(ws.root,newRoot);const moved=new Workspace(newRoot);
  const environment=portableOllamaEnvironment(moved,moved.resolve('engines'),54321,'CPU');
  for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','CUDA_CACHE_PATH','OLLAMA_MODELS'])assert.ok(environment[key].startsWith(newRoot+path.sep),key);
  assert.equal(environment.OLLAMA_HOST,'127.0.0.1:54321');assert.equal(environment.OLLAMA_NO_CLOUD,'1');assert.equal(environment.OLLAMA_LLM_LIBRARY,'cpu');assert.equal(environment.OLLAMA_NOPRUNE,'true');
  const desktop=desktopPortableEnvironment(moved,{USERPROFILE:'normal host profile',NODE_OPTIONS:'untrusted',CHROME_LOG_FILE:'outside.log',ELECTRON_LOG_FILE:'outside.log'});
  for(const key of ['TEMP','TMP','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','CUDA_CACHE_PATH'])assert.ok(desktop[key].startsWith(newRoot+path.sep),key);
  assert.equal(desktop.USERPROFILE,'normal host profile');assert.equal(desktop.NODE_OPTIONS,undefined);assert.equal(desktop.CHROME_LOG_FILE,undefined);assert.equal(desktop.ELECTRON_LOG_FILE,undefined);
  const log=redactPortableOllamaLog('profile '+newRoot+' env '+newRoot.replaceAll('\\','\\\\')+' ssh-ed25519 AAAATESTKEY\nOllama cloud disabled: true',newRoot);
  assert.ok(!log.includes(newRoot));assert.ok(!log.includes('AAAATESTKEY'));assert.match(log,/cloud disabled: true/);
});
test('model metadata revocation and shutdown wait for actual abort completion',async t=>{
  const {ws}=fixture(t);let drained=false;
  const transport={search:async(_query,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>setTimeout(()=>{drained=true;reject(new Error('controlled aborted query'));},20),{once:true})),inspect:async()=>{throw new Error('unexpected metadata call');},open:async()=>{throw new Error('unexpected download');}};
  const hub=new ModelHub(ws,()=>new HardwareMonitor().sample(emptyGraphics(),null),()=> 'cpu-only',transport);
  await assert.rejects(hub.search('fictional model'),/Authorize online/);hub.authorizeOnline();
  const search=hub.search('fictional model');const rejected=assert.rejects(search,/controlled aborted/);assert.equal(hub.isBusy(),true);
  await hub.revokeOnline();await rejected;assert.equal(drained,true);assert.equal(hub.isBusy(),false);assert.equal(hub.status().online,false);
  drained=false;hub.authorizeOnline();const next=hub.search('fictional model');const nextRejected=assert.rejects(next,/controlled aborted/);
  await hub.shutdown();await nextRejected;assert.equal(drained,true);assert.equal(hub.isBusy(),false);assert.equal(hub.status().online,false);
});
