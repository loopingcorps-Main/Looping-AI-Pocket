import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Workspace} from '../packages/domain/workspace.ts';
import {PortableOllamaSupervisor,portableOllamaEnvironment,allocateLoopbackPort,ownedOllamaReady,portableOllamaCandidates} from '../packages/domain/ollama-portable.ts';
import {PersonalDevelopmentOllamaTransport,AuthenticatedOllamaTransport} from '../packages/domain/ollama-transport.ts';
import {OLLAMA_PORTABLE_PIN as pin} from '../packages/contracts/pinned-ollama.ts';
import {InferenceCoordinator} from '../packages/domain/inference-coordinator.ts';
import {initialInferenceStatus} from '../packages/domain/llama-engine.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
function fixture(t,profile='personal'){
  fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/phase05b-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));const workspace=new Workspace(root);workspace.initialize();return workspace;
}
test('Personal portable Ollama environment is loopback, offline and relative to workspace; CPU and CUDA settings differ',t=>{
  const ws=fixture(t),directory=ws.resolve('engines'),env=portableOllamaEnvironment(ws,directory,49152,'CPU');
  assert.equal(env.OLLAMA_HOST,'127.0.0.1:49152');assert.equal(env.OLLAMA_NO_CLOUD,'1');assert.equal(env.OLLAMA_CREATE_REMOTE,'false');
  for(const key of ['HOME','APPDATA','LOCALAPPDATA','USERPROFILE','TEMP','TMP','TMPDIR','OLLAMA_MODELS','XDG_CACHE_HOME'])assert.ok(env[key].startsWith(ws.root+path.sep),key);
  assert.equal(env.CUDA_VISIBLE_DEVICES,'-1');assert.equal(portableOllamaEnvironment(ws,directory,49153,'CUDA').CUDA_VISIBLE_DEVICES,undefined);
  assert.equal(env.OLLAMA_API_KEY,undefined);assert.equal(env.HTTP_PROXY,undefined);assert.equal(env.OLLAMA_DEBUG_LOG_REQUESTS,'false');
  assert.throws(()=>portableOllamaEnvironment(ws,directory,0,'CPU'),/Invalid/);
  const inst=fixture(t,'institutional');assert.throws(()=>portableOllamaEnvironment(inst,inst.resolve('engines'),49152,'CPU'),/Invalid/);
});
test('approved Personal transport verifies owned local server version; authenticated operational transport still rejects unauthenticated API',async t=>{
  const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/api/version'?{version:pin.version}:{models:[]}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});
  const port=server.address().port,signal=AbortSignal.timeout(3000);
  assert.throws(()=>new PersonalDevelopmentOllamaTransport(port,false),/owner approval/);
  const dev=new PersonalDevelopmentOllamaTransport(port,true);await assert.rejects(dev.request('/api/tags',undefined,signal),/not passed/);
  await assert.rejects(dev.verifyServer('wrong-version',signal),/version/);
  await dev.verifyServer(pin.version,signal);assert.deepEqual(await dev.request('/api/tags',undefined,signal),{models:[]});
  const authenticated=new AuthenticatedOllamaTransport(port,'a'.repeat(64));await assert.rejects(authenticated.verifyAuthentication(signal),/does not enforce/);
});
test('pinned supervisor requires owner approval and reports missing runtime without spawning',{timeout:15000},async t=>{
  const ws=fixture(t);
  assert.deepEqual(portableOllamaCandidates(ws,false),[]);
  const supervisor=new PortableOllamaSupervisor(ws,true);assert.ok(supervisor.candidates().every(item=>!item.installed));
  const expected=process.platform==='win32'&&process.arch==='x64'?/Missing portable Ollama runtime/:process.platform==='darwin'?/Mac runtime|ENOENT|Mac architecture/i:/not been verified and staged/;
  await assert.rejects(supervisor.start(new AbortController().signal),expected);
  assert.equal(supervisor.isAlive(),false);await supervisor.stop();assert.equal(supervisor.isAlive(),false);
  await assert.rejects(new PortableOllamaSupervisor(ws,false).start(AbortSignal.timeout(1000)),/approval/);
  const inst=fixture(t,'institutional');assert.deepEqual(portableOllamaCandidates(inst,true),[]);
});
test('readiness requires exact localhost bind, pinned version and offline evidence',async()=>{
  const port=await allocateLoopbackPort();assert.ok(port>0&&port<65536);
  assert.equal(ownedOllamaReady('Listening on 127.0.0.1:'+port+' (version '+pin.version+')\nOLLAMA_NO_CLOUD:true',port),true);
  assert.equal(ownedOllamaReady('Listening on 0.0.0.0:'+port+' (version '+pin.version+')\nOLLAMA_NO_CLOUD:true',port),false);
  assert.equal(ownedOllamaReady('Listening on 127.0.0.1:'+port+' (version '+pin.version+')',port),false);
});
test('automatic coordinator prefers an installed approved Ollama candidate and leaves alternatives available',async t=>{
  const workspace=fixture(t),calls=[];
  function engine(id){
    const state={...initialInferenceStatus(),runtimeCandidates:[{installed:true,verified:true,backend:'CPU',version:'test',relativeExecutable:'fixture'}]};
    return {engineId:id,status:()=>({...state}),scan:async()=>({...state}),load:async()=>{calls.push(id);state.state='ready';return {...state};},generate:async()=>({...state}),generateMessages:async()=>({...state}),cancel:async()=>({...state}),unload:async()=>({...state}),clear:()=>({...state})};
  }
  const coordinator=new InferenceCoordinator(workspace,[engine('llama.cpp'),engine('ollama'),engine('llamafile')]);
  const hardware=new HardwareMonitor().sample(emptyGraphics(),null);hardware.memory={totalBytes:16*1024**3,freeBytes:10*1024**3};
  await coordinator.load('models/test.gguf','CPU',hardware,'cpu-only',null,undefined,'automatic');assert.deepEqual(calls,['ollama']);
  assert.equal(coordinator.status().engine,'ollama');assert.equal(coordinator.status().engines.length,3);
});
