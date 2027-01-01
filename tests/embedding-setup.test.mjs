import test from 'node:test';
import assert from 'node:assert/strict';
import {runEmbeddingSetup,EMBEDDING_SETUP_REPOSITORY as repo,EMBEDDING_SETUP_FILE as file} from '../apps/desktop/renderer/embedding-setup.ts';
import {confirmOnline} from '../apps/desktop/renderer/online-consent.ts';

const candidate={id:'a'.repeat(32),repository:repo,architecture:'nomic-bert',blocked:null,license:'apache-2.0',revision:'b'.repeat(40),files:[{path:file,bytes:84000000,sha256:'c'.repeat(64)}],bytes:84000000,quantization:'Q4_K_M'};
function fixture({status={},matches=[candidate],decisions=[]}={}){
  const events=[];let state={installed:[],jobs:[],online:false,institutional:false,...status};
  const api={status:async()=>{events.push('status');return state;},authorizeOnline:async a=>{events.push(a.action);assert.equal(a.confirmed,true);return state={...state,online:true};},inspect:async(r,a)=>{assert.equal(r,repo);events.push(a.action);assert.equal(a.confirmed,true);return matches;},download:async(id,a)=>{assert.equal(id,candidate.id);events.push(a.action);assert.equal(a.confirmed,true);return state;},resume:async(id,a)=>{assert.equal(id,candidate.id);events.push(a.action);assert.equal(a.confirmed,true);return state;}};
  const details=[];const confirm=(lang,scope,action,detail,enable)=>confirmOnline(lang,scope,action,detail,enable??false,async(title,message)=>{details.push(message);events.push('confirm');return decisions.shift()??true;});
  return {events,details,run:()=>runEmbeddingSetup(api,'en',()=>{},confirm)};
}

test('guided embedding setup requires two enable prompts, metadata consent and exact download consent',async()=>{
  const f=fixture();assert.equal((await f.run()).state,'started');
  assert.deepEqual(f.events,['status','confirm','confirm','models-enable','confirm','models-inspect:'+repo,'confirm','models-download:'+candidate.id]);
  assert.match(f.details.at(-1),new RegExp(file.replaceAll('.','\\.')));assert.match(f.details.at(-1),/SHA-256: c{64}/);
});
test('cancel at every consent stage prevents that operation',async()=>{
  for(let step=0;step<4;step++){
    const f=fixture({decisions:[...Array(step).fill(true),false]});
    assert.equal((await f.run()).state,'cancelled');assert.ok(!f.events.some(e=>e.startsWith('models-download:')));
    if(step<2)assert.ok(!f.events.includes('models-enable'));
    if(step<3)assert.ok(!f.events.some(e=>e.startsWith('models-inspect:')));
  }
});
test('unverified publisher metadata does not trigger any model download',async()=>{
  for(const wrong of [{repository:'unverified/model'},{license:'unknown'},{revision:'main'},{architecture:'llama'},{files:[{...candidate.files[0],sha256:undefined}]},{files:[{...candidate.files[0],path:'wrong.gguf'}]}]){
    const f=fixture({status:{online:true},matches:[{...candidate,...wrong}]});await assert.rejects(f.run(),/could not be verified/);
    assert.ok(!f.events.some(e=>e.startsWith('models-download:')));
  }
});
test('institutional, installed and busy states never request network access',async()=>{
  const locked=fixture({status:{institutional:true}});await assert.rejects(locked.run(),/locked/);assert.deepEqual(locked.events,['status']);
  const installed=fixture({status:{installed:[{...candidate,model:{embeddingOnly:true}}]}});assert.equal((await installed.run()).state,'installed');assert.deepEqual(installed.events,['status']);
  const busy=fixture({status:{jobs:[{state:'downloading',model:candidate}]}});assert.equal((await busy.run()).state,'already-running');assert.deepEqual(busy.events,['status']);
});
test('resume is tied to the approved pinned job rather than repeating metadata queries',async()=>{
  const f=fixture({status:{online:true,jobs:[{state:'paused',model:candidate}]}});assert.equal((await f.run()).state,'started');assert.deepEqual(f.events,['status','confirm','models-resume:'+candidate.id]);
});
