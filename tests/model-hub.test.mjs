import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {Workspace} from '../packages/domain/workspace.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {parseRepository,repositoryId,HuggingFaceTransport} from '../packages/domain/hugging-face.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {translate} from '../packages/contracts/localization.ts';

const repo='Example/Fixture-GGUF',revision='a'.repeat(40);
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;};
const str=s=>Buffer.concat([u64(Buffer.byteLength(s)),Buffer.from(s)]);
function gguf(architecture='qwen2',split=1,index=0,total=split){
  const fields={'general.architecture':architecture,'general.file_type':15,'qwen2.context_length':32768,'qwen2.block_count':28,'qwen2.attention.head_count':12,'qwen2.attention.head_count_kv':2,'qwen2.embedding_length':1536,'tokenizer.chat_template':'fixture','split.count':split,'tokenizer.ggml.eos_token_id':1};
  if(split>1){fields['split.no']=index;fields['split.tensors.count']=total;}
  const parts=[Buffer.from('GGUF'),u32(3),u64(1),u64(Object.keys(fields).length+1)];
  for(const [key,value] of Object.entries(fields))parts.push(str(key),u32(typeof value==='string'?8:4),typeof value==='string'?str(value):u32(value));
  parts.push(str('tokenizer.ggml.tokens'),u32(9),u32(8),u64(2),str('hello'),str('<end>'));
  parts.push(str('fixture.weight.'+index),u32(1),u64(4),u32(0),u64(0));
  const header=Buffer.concat(parts);
  return Buffer.concat([header,Buffer.alloc((32-header.length%32)%32+16)]);
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function metadata(data,extra={}){
  return {id:repo,sha:revision,gguf:{architecture:'qwen2'},cardData:{license:'apache-2.0'},siblings:[{rfilename:'fixture-Q4_K_M.gguf',lfs:{size:data.length,sha256:digest(data)}}],...extra};
}
function workspace(t,profile='personal'){
  fs.mkdirSync('test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('test-output/phase04-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const ws=new Workspace(root);ws.initialize();return ws;
}
function hardware(){const hw=new HardwareMonitor().sample(emptyGraphics(),null);hw.memory={totalBytes:16*1024**3,freeBytes:12*1024**3};return hw;}
function manager(ws,transport){return new ModelHub(ws,hardware,()=> 'cpu-only',transport);}
async function waitFor(hub,predicate){
  for(let i=0;i<300;i++){const state=hub.status();if(predicate(state))return state;await new Promise(resolve=>setTimeout(resolve,10));}
  throw new Error('Timed out waiting for model job');
}
async function server(t,bytes,options={}){
  let requests=0;const offsets=[];
  const svc=createServer((req,res)=>{
    if(req.url==='/search'){res.setHeader('content-type','application/json');res.end(JSON.stringify([{id:repo,gated:false}]));return;}
    if(req.url==='/metadata'){res.setHeader('content-type','application/json');res.end(JSON.stringify(metadata(bytes,options.metadata??{})));return;}
    requests++;const offset=Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1]??0);offsets.push(offset);
    const payload=options.shards?.[decodeURIComponent(req.url.slice('/file/'.length))]??bytes;
    if(options.range416&&offset){res.writeHead(416,{'content-range':'bytes */'+payload.length});res.end();return;}
    const actual=options.restart?0:offset;const source=options.corrupt?Buffer.from(payload.map((b,i)=>i===payload.length-1?b^1:b)):payload;
    res.writeHead(actual?206:200,{'content-length':source.length-actual,...(actual?{'content-range':options.wrongRange?'bytes 0-0/1':`bytes ${actual}-${source.length-1}/${source.length}`}:{})});
    if(options.interrupt&&requests===1){res.write(source.subarray(actual,Math.floor(source.length/2)));setTimeout(()=>res.destroy(),80);return;}
    if(options.slow){let cursor=actual;const interval=setInterval(()=>{if(cursor>=source.length){clearInterval(interval);res.end();return;}const next=Math.min(source.length,cursor+64);res.write(source.subarray(cursor,next));cursor=next;},20);res.on('close',()=>clearInterval(interval));}
    else res.end(source.subarray(actual));
  });
  await new Promise(resolve=>svc.listen(0,'127.0.0.1',resolve));
  t.after(()=>{svc.closeAllConnections();svc.close();});const base='http://127.0.0.1:'+svc.address().port;
  const transport={search:async(_q,signal)=>(await fetch(base+'/search',{signal})).json(),inspect:async(_repo,signal)=>(await fetch(base+'/metadata',{signal})).json(),open:async(_model,file,offset,signal)=>fetch(base+'/file/'+encodeURIComponent(file.path),{signal,headers:offset?{Range:'bytes='+offset+'-'}:{}})};
  return {transport,offsets,get requests(){return requests;}};
}
test('Hugging Face URLs, metadata, license, revision, quantization, gating and split completeness',()=>{
  const bytes=gguf(),[model]=parseRepository(metadata(bytes),repo);
  assert.equal(model.revision,revision);assert.equal(model.license,'apache-2.0');assert.equal(model.quantization,'Q4_K_M');assert.equal(model.files[0].sha256,digest(bytes));
  assert.equal(repositoryId('https://huggingface.co/'+repo+'/tree/main'),repo);
  assert.throws(()=>repositoryId('https://evil.example/'+repo));
  assert.throws(()=>parseRepository(metadata(bytes,{gated:'auto'}),repo),/Gated/);
  assert.equal(parseRepository(metadata(bytes,{gguf:{architecture:'unknown'}}),repo)[0].blocked,'Unsupported architecture');
  const siblings=[1,2].map(n=>({rfilename:'fixture-Q4_K_M-0000'+n+'-of-00002.gguf',lfs:{size:bytes.length,sha256:digest(bytes)}}));
  assert.equal(parseRepository(metadata(bytes,{siblings}),repo)[0].blocked,null);
  assert.match(parseRepository(metadata(bytes,{siblings:siblings.slice(0,1)}),repo)[0].blocked,/Incomplete/);
});
test('complete split models verify every shard, indices, tensor inventory and hash; remain blocked for inference',async t=>{
  const ws=workspace(t),a=gguf('qwen2',2,0),b=gguf('qwen2',2,1);
  const names=['fixture-Q4_K_M-00001-of-00002.gguf','fixture-Q4_K_M-00002-of-00002.gguf'];
  const siblings=[a,b].map((bytes,i)=>({rfilename:names[i],lfs:{size:bytes.length,sha256:digest(bytes)}}));
  const fixture=await server(t,a,{metadata:{siblings},shards:{[names[0]]:a,[names[1]]:b}}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);hub.download(candidate.id);
  const state=await waitFor(hub,s=>['complete','error'].includes(s.jobs[0].state));assert.equal(state.jobs[0].state,'complete',state.jobs[0].error);
  const item=state.installed[0];assert.equal(item.files.length,2);assert.equal(item.integrity,'publisher-verified');assert.match(item.blocked,/Split GGUF validated/);assert.equal(item.model.sizeBytes,a.length+b.length);
  await assert.rejects(hub.select(item.id),/single-file/);assert.equal((await hub.refresh()).installed.length,1);
  const restarted=manager(ws,fixture.transport);assert.equal(restarted.status().installed[0].files.length,2);restarted.remove(item.id,null);
});
test('wrong split shard index cannot be registered even with matching published checksums',async t=>{
  const ws=workspace(t),a=gguf('qwen2',2,0),b=gguf('qwen2',2,0);
  const names=['fixture-Q4_K_M-00001-of-00002.gguf','fixture-Q4_K_M-00002-of-00002.gguf'];
  const siblings=[a,b].map((bytes,i)=>({rfilename:names[i],lfs:{size:bytes.length,sha256:digest(bytes)}}));
  const fixture=await server(t,a,{metadata:{siblings},shards:{[names[0]]:a,[names[1]]:b}}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);hub.download(candidate.id);
  const state=await waitFor(hub,s=>['complete','error'].includes(s.jobs[0].state));assert.equal(state.jobs[0].state,'error');assert.match(state.jobs[0].error,/shard index/);assert.equal(state.installed.length,0);
});
test('actual loopback search, interrupted transfer, reconstructed manager resumes pinned range and registers verified model',async t=>{
  const ws=workspace(t),bytes=gguf(),fixture=await server(t,bytes,{interrupt:true});
  let hub=manager(ws,fixture.transport);
  await assert.rejects(hub.search('fixture'),/Authorize/);hub.authorizeOnline();
  assert.equal((await hub.search('fixture'))[0].repository,repo);
  const [candidate]=await hub.inspect(repo);hub.download(candidate.id);
  let state=await waitFor(hub,s=>s.jobs[0].state==='error');
  assert.ok(state.jobs[0].received>0&&state.jobs[0].received<bytes.length);
  const part=state.jobs[0].received;await hub.shutdown();
  hub=manager(ws,fixture.transport);hub.authorizeOnline();assert.equal(hub.status().jobs[0].received,part);
  hub.resume(candidate.id);state=await waitFor(hub,s=>s.jobs[0].state==='complete'||s.jobs[0].state==='error');
  assert.equal(state.jobs[0].state,'complete',state.jobs[0].error);assert.equal(fixture.offsets[1],part);
  const item=state.installed[0];assert.equal(item.model.sha256,digest(bytes));assert.equal(item.integrity,'publisher-verified');
  assert.equal(item.configuration.context,2048);assert.equal(item.configuration.settings.gpuLayers,0);assert.deepEqual(item.configuration.stopTokens,['<end>']);
  assert.match(item.configuration.ollamaModelfile,/FROM \.\/model\.gguf/);assert.ok(fs.existsSync(ws.resolve('models/hub-'+item.id+'/Modelfile')));
  assert.equal(hub.configure(item.id,1024,0.5).installed[0].configuration.temperature,0.5);
  assert.equal(hub.configuration(item.model.relativePath).context,1024);
  assert.throws(()=>hub.configure(item.id,999999,0.5),/Context/);
  assert.throws(()=>hub.download(candidate.id),/already/);await hub.select(item.id);assert.equal(hub.status().selected,item.model.relativePath);
  assert.throws(()=>hub.remove(item.id,item.model.relativePath),/Unload/);hub.remove(item.id,null);assert.equal(hub.status().installed.length,0);
});
test('pause, resume, revoke authorization and cancel preserve only authorized partial bytes',async t=>{
  const ws=workspace(t),bytes=gguf(),fixture=await server(t,bytes,{slow:true}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);hub.download(candidate.id);
  await waitFor(hub,s=>s.jobs[0].received>0);await hub.pause(candidate.id);
  assert.equal(hub.status().jobs[0].state,'paused');const before=hub.status().jobs[0].received;
  hub.resume(candidate.id);await waitFor(hub,s=>s.jobs[0].received>before);await hub.revokeOnline();
  assert.equal(hub.status().online,false);assert.throws(()=>hub.resume(candidate.id),/authorization/);
  await hub.cancel(candidate.id);assert.equal(hub.status().jobs.length,0);
  assert.equal(fs.existsSync(ws.resolve('models/.model-hub/'+candidate.id+'/model.partial',true)),false);
});
test('server ignores resumed range: restart safely; tampered data cannot register',async t=>{
  const bytes=gguf(),ws=workspace(t),fixture=await server(t,bytes,{interrupt:true,restart:true,corrupt:true}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);hub.download(candidate.id);
  await waitFor(hub,s=>s.jobs[0].state==='error');hub.resume(candidate.id);
  const state=await waitFor(hub,s=>s.jobs[0].state==='error');assert.match(state.jobs[0].error,/SHA-256/);assert.equal(state.installed.length,0);
});
test('range mismatch and insufficient portable space fail closed',async t=>{
  const ws=workspace(t),bytes=gguf(),fixture=await server(t,bytes,{interrupt:true,wrongRange:true}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);
  const original=ws.availableBytes.bind(ws);ws.availableBytes=()=>0;assert.throws(()=>hub.download(candidate.id),/Insufficient/);
  ws.availableBytes=original;hub.download(candidate.id);await waitFor(hub,s=>s.jobs[0].state==='error');hub.resume(candidate.id);
  const state=await waitFor(hub,s=>s.jobs[0].state==='error');assert.match(state.jobs[0].error,/Content-Range/);assert.equal(state.installed.length,0);
});
test('range 416 with matching total restarts safely and verifies final bytes',async t=>{
  const ws=workspace(t),bytes=gguf(),fixture=await server(t,bytes,{interrupt:true,range416:true}),hub=manager(ws,fixture.transport);
  hub.authorizeOnline();const [candidate]=await hub.inspect(repo);hub.download(candidate.id);await waitFor(hub,s=>s.jobs[0].state==='error');hub.resume(candidate.id);
  const state=await waitFor(hub,s=>['complete','error'].includes(s.jobs[0].state));assert.equal(state.jobs[0].state,'complete',state.jobs[0].error);assert.ok(fixture.offsets[1]>0);assert.equal(fixture.offsets[2],0);assert.equal(state.installed[0].model.sha256,digest(bytes));
});
test('local import copies original, rejects broken data, duplicate digest, split and unsupported architecture',async t=>{
  const ws=workspace(t),hub=manager(ws,{});
  const source=path.join(ws.root,'source.gguf');fs.writeFileSync(source,gguf());
  const state=await hub.importLocal(source);assert.equal(state.installed[0].model.sha256,digest(gguf()));assert.equal(fs.readFileSync(source).compare(gguf()),0);
  await assert.rejects(hub.importLocal(source),/already installed/);
  fs.writeFileSync(source,Buffer.from('bad'));await assert.rejects(hub.importLocal(source));
  fs.writeFileSync(source,gguf('unknown'));await assert.rejects(hub.importLocal(source),/architecture/);
  fs.writeFileSync(source,gguf('qwen2',2));await assert.rejects(hub.importLocal(source),/Split GGUF/);
  assert.equal(hub.status().installed.length,1);
});
test('fast startup marks a stored model pending verification and the full check catches same-size corruption',async t=>{
  const ws=workspace(t),hub=manager(ws,{}),source=path.join(ws.root,'startup.gguf');fs.writeFileSync(source,gguf());
  const registered=await hub.importLocal(source),model=registered.installed[0];const reopened=manager(ws,{});
  const quick=await reopened.refresh(false);assert.equal(quick.installed[0].integrityPending,true);
  const file=ws.resolve(model.model.relativePath),bytes=fs.readFileSync(file);bytes[bytes.length-1]^=1;fs.writeFileSync(file,bytes);
  const verified=await reopened.refresh(true);assert.match(verified.installed[0].blocked,/integrity verification failed/);
  assert.equal(verified.installed[0].integrityPending,true);
});
test('offline import of all local split shards validates group and preserves originals',async t=>{
  const ws=workspace(t),hub=manager(ws,{}),names=[1,2].map(n=>path.join(ws.root,'local-0000'+n+'-of-00002.gguf'));
  const bytes=[gguf('qwen2',2,0),gguf('qwen2',2,1)];names.forEach((name,i)=>fs.writeFileSync(name,bytes[i]));
  const state=await hub.importLocal(names);assert.equal(state.installed[0].files.length,2);assert.match(state.installed[0].blocked,/Split GGUF validated/);names.forEach((name,i)=>assert.deepEqual(fs.readFileSync(name),bytes[i]));
});
test('model inference evidence requires genuine completed engine state and the registered digest',async t=>{
  const ws=workspace(t),hub=manager(ws,{}),source=path.join(ws.root,'validation.gguf');fs.writeFileSync(source,gguf());
  const item=(await hub.importLocal(source)).installed[0];
  const state={engine:'ollama',settings:{backend:'CPU'},activeModel:item.model,acceleration:'cpu',runtimeCandidates:[{backend:'CPU',version:'test-fixture',verified:true}],generation:'failed',response:'Controlled partial'};
  hub.recordInferenceValidation(state);assert.equal(hub.status().installed[0].inferenceEvidence,undefined);
  hub.recordInferenceValidation({...state,generation:'complete',activeModel:{...item.model,sha256:'0'.repeat(64)}});assert.equal(hub.status().installed[0].inferenceEvidence,undefined);
  hub.recordInferenceValidation({...state,generation:'complete',response:'Controlled completed response'});
  const evidence=hub.status().installed[0].inferenceEvidence;assert.equal(evidence.length,1);assert.equal(evidence[0].backend,'CPU');assert.equal(evidence[0].sha256,item.model.sha256);
  const reopened=manager(ws,{});assert.equal(reopened.status().installed[0].inferenceEvidence.length,1);
});
test('institutional workspace never authorizes model network/import and does not call transport',async t=>{
  const ws=workspace(t,'institutional');let calls=0;const hub=manager(ws,{search:async()=>{calls++;},inspect:async()=>{calls++;}});
  assert.equal(hub.status().institutional,true);assert.throws(()=>hub.authorizeOnline(),/administrator/);
  await assert.rejects(hub.search('fixture'),/administrator/);await assert.rejects(hub.inspect(repo),/administrator/);await assert.rejects(hub.importLocal('x'),/administrator/);assert.equal(calls,0);
});
test('approved institutional administrator can import offline digest-pinned synthetic model with no network',async t=>{
  const ws=workspace(t,'institutional'),data=gguf(),file=path.join(ws.root,'approved.gguf');fs.writeFileSync(file,data);
  let calls=0;const session={role:'administrator',userId:'fictional-admin',authenticated:true,expiresAt:Date.now()+60000,locked:false};
  let approved=[];const hub=new ModelHub(ws,hardware,()=> 'cpu-only',{search:async()=>{calls++;},inspect:async()=>{calls++;}},()=>({session,governanceApproved:true,emergencyStopped:false,approvedModelSha256:approved}));
  await assert.rejects(hub.importLocal(file),/administrator/);approved=['0'.repeat(64)];await assert.rejects(hub.importLocal(file),/approved institutional inventory/);
  approved=[digest(data)];const state=await hub.importLocal(file);assert.equal(state.installed[0].model.sha256,digest(data));assert.equal(state.online,false);
  assert.throws(()=>hub.authorizeOnline(),/administrator/);await assert.rejects(hub.inspect(repo),/administrator/);assert.equal(calls,0);
});
test('external download client rejects unexpected redirects',async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:'https://evil.example/model'}});
  try{const model=parseRepository(metadata(gguf()),repo)[0];await assert.rejects(new HuggingFaceTransport((...args)=>globalThis.fetch(...args)).open(model,model.files[0],0,AbortSignal.timeout(1000)),/Unapproved/);}
  finally{globalThis.fetch=original;}
});
test('new model manager labels have French translations',()=>{for(const label of ['Recommended models','Search Hugging Face','Import local GGUF','Model name or Hugging Face URL','Manage models','Inference blocked'])assert.notEqual(translate('fr',label),label);});

test('explicit real Hugging Face transport is separately approved, never automatically contacts the service, and honours strict offline',async t=>{
  const ws=workspace(t);let calls=0;
  const transport=new HuggingFaceTransport(async(url,opts)=>{
    calls++;assert.equal(opts.credentials,'omit');assert.match(String(url),/^https:\/\/huggingface\.co\/api\/models\//);
    return Response.json(metadata(gguf()));
  });
  const hub=manager(ws,transport);assert.equal(hub.status().online,false);
  await assert.rejects(hub.inspect(repo),/Authorize/);assert.equal(calls,0);
  const old=process.env.POCKET_STRICT_OFFLINE;
  try{process.env.POCKET_STRICT_OFFLINE='1';assert.throws(()=>hub.authorizeOnline(),/Strict offline/);}
  finally{if(old===undefined)delete process.env.POCKET_STRICT_OFFLINE;else process.env.POCKET_STRICT_OFFLINE=old;}
  hub.authorizeOnline();assert.equal(calls,0);
  const [candidate]=await hub.inspect(repo);assert.equal(candidate.repository,repo);assert.equal(calls,1);
  await hub.revokeOnline();assert.equal(hub.status().online,false);
  assert.throws(()=>hub.download(candidate.id),/Authorize/);assert.equal(calls,1);
  await hub.shutdown();
});
