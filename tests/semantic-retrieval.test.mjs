import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {parseGguf} from '../packages/domain/gguf.ts';
import {importManagedEmbeddingModel,ollamaEmbed,importManagedOllamaModel} from '../packages/domain/ollama-import.ts';
import {OllamaEngine} from '../packages/domain/ollama-engine.ts';

const digest='a'.repeat(64),key='ollama-embedding-v1:'+digest;
async function fixture(t){
  fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/semantic-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();const vault=new PersonalVault(ws);await vault.unlock('Fictional-Semantic-42','Fictional-Semantic-42');
  return {ws,vault,store:new ProjectStore(ws)};
}
function upload(ws,store,project,chat,name,content){
  const dir='temp/browser-full/import/'+randomUUID();ws.createDirectory(dir);const relative=dir+'/'+name;
  ws.writeProtectedFile(relative,Buffer.from(content),true);
  return store.importFiles(project.id,chat.id,[ws.resolve(relative)],true).projects.find(p=>p.id===project.id).documents.at(-1);
}
// Controlled, deterministic vectors; these are not claimed to be model outputs.
function provider(calls,embeddingKey=key){return async work=>work({key:embeddingKey,embed:async inputs=>{
  calls.push([...inputs]);return inputs.map(input=>/automobile|vehicle|garage/i.test(input)?[1,0,0,0,0,0,0,0]:[0,1,0,0,0,0,0,0]);
}});}

test('semantic search retrieves paraphrased evidence, encrypts reusable vectors, invalidates on model or document change and excludes other chats',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional semantic').projects[0],chat=project.conversations[0];
  const file=upload(ws,store,project,chat,'notes.md','# Project notes\nThe apple is red.\nThe vehicle is in the garage.\n');
  const other=store.createProject('Fictional isolated').projects.find(p=>p.name==='Fictional isolated');
  upload(ws,store,other,other.conversations[0],'secret.md','The vehicle is in the SECRET-WAREHOUSE.');
  const calls=[],embedding=provider(calls),query='Where is the automobile?';
  const ordinary=await store.attachmentSources(chat.id,query);assert.equal(ordinary.sources[0].locator,'Line 1');
  const retrieved=await store.attachmentSources(chat.id,query,undefined,false,embedding);
  assert.equal(retrieved.sources[0].locator,'Line 3');assert.match(retrieved.sources[0].text,/garage/);
  assert.ok(!JSON.stringify(calls).includes('SECRET-WAREHOUSE'));
  const cache=project.folder+'/Conversations/.semantic-'+file.id+'.json';assert.ok(ws.isEncryptedFile(cache));
  assert.ok(!fs.readFileSync(ws.resolve(cache)).includes(Buffer.from(digest)));
  assert.equal(JSON.parse(ws.readProtectedFile(cache,4*1024**2).toString()).sha256,createHash('sha256').update(ws.readProtectedFile(file.relativePath,1024**2)).digest('hex'));
  calls.length=0;await store.attachmentSources(chat.id,query,undefined,false,embedding);assert.deepEqual(calls,[[query]]);
  calls.length=0;await store.attachmentSources(chat.id,query,undefined,false,provider(calls,'ollama-embedding-v1:'+'b'.repeat(64)));assert.ok(calls.length>1);
  calls.length=0;const changed=ws.readProtectedFile(file.relativePath,1024**2).toString().replace('garage','carbay');ws.writeProtectedFile(file.relativePath,Buffer.from(changed));
  await store.attachmentSources(chat.id,query,undefined,false,provider(calls,'ollama-embedding-v1:'+'b'.repeat(64)));assert.ok(calls.length>1);
  const newChat=store.createConversation(project.id).projects.find(p=>p.id===project.id).conversations.at(-1);
  calls.length=0;assert.equal((await store.attachmentSources(newChat.id,query,undefined,false,embedding)).sources.length,0);assert.equal(calls.length,0);
  store.removeAttachment(chat.id,file.id);assert.equal((await store.attachmentSources(chat.id,query,undefined,false,embedding)).sources.length,0);assert.equal(calls.length,0);
  vault.lock();
});

test('ordinary conversation uses actual semantic-ranked source in model prompt and safely falls back on embedding failure',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional chat').projects[0],chat=project.conversations[0];
  upload(ws,store,project,chat,'notes.markdown','The apple is red.\nThe vehicle is in the garage.');
  const state={state:'ready',activeModel:{id:'models/chat.gguf'},settings:{context:1024},engine:'ollama'};let received;
  const fake={status:()=>state,withEmbeddings:async(_reference,work)=>provider([])(work),generateConversation:async(_id,messages)=>{received=messages;return {...state,generation:'complete',response:'The vehicle is in the garage [S1].'};}};
  const service=new ConversationService(store,fake,()=>state.activeModel.id,()=>false,undefined,()=>({relativePath:'models/hub-'+'a'.repeat(32)+'/model.gguf',sha256:digest}));
  const result=await service.send(chat.id,'Where is the automobile?');
  assert.match(JSON.stringify(received),/The vehicle is in the garage/);
  assert.equal(result.projects[0].conversations[0].messages.at(-1).sources[0].locator,'Line 2');
  const fallback=await store.attachmentSources(chat.id,'garage',undefined,false,async()=>{throw new Error('Runtime unsupported');});
  assert.equal(fallback.sources[0].locator,'Line 2');assert.ok(fallback.warnings.some(w=>w.includes('keyword matching used')));
  await assert.rejects(store.attachmentSources(chat.id,'garage',undefined,false,async()=>{throw new DOMException('Cancelled','AbortError');}),{name:'AbortError'});
  vault.lock();
});

test('bounded indexing reports partial coverage, invalid vectors fall back, and no plaintext index is written',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional bounds').projects[0],chat=project.conversations[0];
  const file=upload(ws,store,project,chat,'many.md',Array.from({length:100},(_,i)=>'Entry '+i).join('\n'));
  const calls=[];const result=await store.attachmentSources(chat.id,'entry',undefined,false,provider(calls));
  assert.ok(result.warnings.some(w=>w.includes('Semantic index is partial')));assert.equal(calls.flat().length,65);assert.ok(calls.every(batch=>batch.length<=8));
  const cache=project.folder+'/Conversations/.semantic-'+file.id+'.json';assert.ok(ws.isEncryptedFile(cache));
  const malformed=await store.attachmentSources(chat.id,'entry',undefined,false,async work=>work({key,embed:async inputs=>inputs.map(()=>[0,0,0,0,0,0,0,0])}));
  assert.ok(malformed.warnings.some(w=>w.includes('keyword matching used')));
  vault.lock();await assert.rejects(store.attachmentSources(chat.id,'entry',undefined,false,provider([])),/Unlock/);
});

const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;},u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;};
const str=s=>Buffer.concat([u64(Buffer.byteLength(s)),Buffer.from(s)]);
function embeddingFixture(architecture='bert'){
  const fields={'general.architecture':architecture,'general.file_type':1,[architecture+'.context_length']:architecture==='bert'?512:4096,[architecture+'.block_count']:2,[architecture+'.attention.head_count']:2,[architecture+'.embedding_length']:8};
  if(architecture==='qwen2')fields['tokenizer.chat_template']='fixture-chat-template';
  const parts=[Buffer.from('GGUF'),u32(3),u64(1),u64(Object.keys(fields).length)];
  for(const [k,v] of Object.entries(fields))parts.push(str(k),u32(typeof v==='string'?8:4),typeof v==='string'?str(v):u32(v));
  parts.push(str('fixture.weight'),u32(1),u64(4),u32(0),u64(0));const header=Buffer.concat(parts);return Buffer.concat([header,Buffer.alloc((32-header.length%32)%32+16)]);
}
test('embedding GGUF import is separately identified, cannot be selected for chat, and registration/embedding requests stay on the verified local transport',async t=>{
  const {ws,vault}=await fixture(t),bytes=embeddingFixture(),file=ws.resolve('temp/embedding-fixture.gguf',true);fs.writeFileSync(file,bytes);
  const parsed=parseGguf(bytes,bytes.length,'models/fixture.gguf');assert.equal(parsed.embeddingOnly,true);assert.equal(parsed.chatTemplate,false);
  const hw=new HardwareMonitor().sample(emptyGraphics(),null);hw.memory={totalBytes:16*1024**3,freeBytes:12*1024**3};
  const hub=new ModelHub(ws,()=>hw,()=> 'cpu-only',{});const status=await hub.importLocal(file),item=status.installed[0];
  assert.equal(item.model.embeddingOnly,true);assert.equal(item.configuration.chatTemplate,'embedding GGUF');await assert.rejects(hub.select(item.id),/chat inference/);
  const reference=hub.embeddingCandidate();assert.equal(reference.sha256,createHash('sha256').update(bytes).digest('hex'));
  let present=false;const requests=[];
  const transport={blobExists:async()=>present,uploadBlob:async(hash,filename)=>{assert.equal(hash,'sha256:'+reference.sha256);assert.equal(filename,ws.resolve(reference.relativePath));present=true;},request:async(route,body)=>{
    requests.push({route,body});if(route==='/api/create')return {status:'success'};if(route==='/api/embed')return {embeddings:body.input.map(()=>[1,0,0,0,0,0,0,0])};throw Error('Unexpected route');
  }};
  const plan=await importManagedEmbeddingModel(ws,reference,transport,AbortSignal.timeout(5000));
  const output=await ollamaEmbed(transport,plan,['fictional'],AbortSignal.timeout(5000));assert.equal(output.length,1);
  assert.deepEqual(requests.map(x=>x.route),['/api/create','/api/embed']);assert.equal(requests[1].body.truncate,false);assert.equal(requests[1].body.model,plan.name);
  await assert.rejects(importManagedOllamaModel(ws,reference.relativePath,reference.sha256,transport,AbortSignal.timeout(5000)),/cannot be loaded for chat/);
  await assert.rejects(ollamaEmbed({...transport,request:async()=>({embeddings:[[NaN,0,0,0,0,0,0,0]]})},plan,['fictional'],AbortSignal.timeout(5000)),/Invalid local embedding vectors/);
  vault.lock();
});

test('embedding operation uses a separate managed model and restores the selected chat model on success and failed embeddings',async t=>{
  const {ws,vault}=await fixture(t),hw=new HardwareMonitor().sample(emptyGraphics(),null);hw.memory={totalBytes:16*1024**3,freeBytes:12*1024**3};
  const hub=new ModelHub(ws,()=>hw,()=> 'cpu-only',{});
  const chatFile=ws.resolve('temp/chat-fixture.gguf',true);fs.writeFileSync(chatFile,embeddingFixture('qwen2'));
  const chat=(await hub.importLocal(chatFile)).installed[0];
  const embeddingFile=ws.resolve('temp/embedding-fixture.gguf',true);fs.writeFileSync(embeddingFile,embeddingFixture());await hub.importLocal(embeddingFile);
  const reference=hub.embeddingCandidate(),blobs=new Set(),models=new Map();let loaded=null,fail=false;
  const calls=[];
  const transport={blobExists:async hash=>blobs.has(hash),uploadBlob:async hash=>{blobs.add(hash);},request:async(route,body)=>{
    calls.push([route,body?.model]);
    if(route==='/api/create'){models.set(body.model,body.parameters);return {status:'success'};}
    if(route==='/api/show'){const p=models.get(body.model);return {template:'fixture',parameters:`num_ctx ${p.num_ctx}\ntemperature ${p.temperature}`};}
    if(route==='/api/tags')return {models:[...models.keys()].map(name=>({name}))};
    if(route==='/api/chat'){loaded=body.keep_alive===0?null:body.model;return {done:true};}
    if(route==='/api/ps')return {models:loaded?[{name:loaded,size:1024,size_vram:0}]:[]};
    if(route==='/api/embed'){loaded=body.model;if(fail)throw new Error('Unsupported embedding runner');return {embeddings:body.input.map(()=>[1,0,0,0,0,0,0,0])};}
    throw Error('Unexpected operation');
  }};
  const supervisor={candidates:()=>[],start:async()=>({transport,pid:99}),stop:async()=>{loaded=null;}};
  const engine=new OllamaEngine(ws,supervisor,()=>hw);await engine.scan();
  const config=hub.configuration(chat.model.relativePath);const state=await engine.load(chat.model.id,'CPU',hw,'cpu-only',chat.model.sha256,config);
  assert.equal(state.state,'ready',state.error);const chatName=loaded;
  const result=await engine.withEmbeddings(reference,session=>session.embed(['fictional query'],'query'));
  assert.equal(result.length,1);assert.equal(loaded,chatName);assert.equal(engine.status().activeModel.id,chat.model.id);assert.equal(engine.status().state,'ready');
  assert.ok(calls.some(([route,model])=>route==='/api/embed'&&model.startsWith('pocket-embed-')&&model!==chatName));
  fail=true;await assert.rejects(engine.withEmbeddings(reference,session=>session.embed(['fictional text'],'document')),/Unsupported embedding runner/);
  assert.equal(loaded,chatName);assert.equal(engine.status().state,'ready');await engine.unload();vault.lock();
});
test('chat progress reports actual completed query and batch vectors, cache reuse and classified fallback',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional progress').projects[0],chat=project.conversations[0];
  upload(ws,store,project,chat,'notes.md',Array.from({length:12},(_,i)=>'Fictional detail '+i).join('\n'));
  const state={state:'ready',activeModel:{id:'models/chat.gguf'},settings:{context:2048},engine:'ollama'};
  const events=[];let fail=false,service;
  const fake={status:()=>state,withEmbeddings:async(_reference,work)=>{
    events.push(service.progress());
    if(fail)throw new Error('Insufficient available RAM for local embedding model');
    return work({key,embed:async inputs=>{events.push(service.progress());return inputs.map(()=>[1,0,0,0,0,0,0,0]);}});
  },generateConversation:async()=>{events.push(service.progress());return {...state,generation:'complete',response:'Fictional detail [S1].'};}};
  service=new ConversationService(store,fake,()=>state.activeModel.id,()=>false,undefined,()=>({relativePath:'models/hub-'+'a'.repeat(32)+'/model.gguf',sha256:digest}));
  const first=(await service.send(chat.id,'Summarise the details')).projects[0].conversations[0].messages.at(-1).documentRead;
  assert.equal(first.embedding,'semantic');assert.equal(first.queryEmbedded,true);assert.equal(first.vectorsCreated,12);assert.equal(first.vectorsCached,0);
  assert.ok(events.some(p=>p.phase==='embedding'&&p.queryEmbedded&&p.vectorsCreated===8));
  const second=(await service.send(chat.id,'Summarise the details again')).projects[0].conversations[0].messages.at(-1).documentRead;
  assert.equal(second.embedding,'semantic');assert.equal(second.vectorsCreated,0);assert.equal(second.vectorsCached,12);
  fail=true;
  const third=(await service.send(chat.id,'Summarise the details again')).projects[0].conversations[0].messages.at(-1).documentRead;
  assert.equal(third.embedding,'fallback');assert.equal(third.embeddingReason,'memory');assert.equal(third.queryEmbedded,false);
  assert.equal(service.progress(),null);vault.lock();
});
test('HTTP 413 shrinks embedding batches and splits rejected individual passages without truncating evidence; encrypted cache reused',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional payload limit').projects[0],chat=project.conversations[0];
  const long='Fictional game rules '+('game feature '.repeat(13));
  const file=upload(ws,store,project,chat,'rules.md',Array.from({length:12},(_,i)=>long+' '+i).join('\n'));
  const updates=[],calls=[];
  const bounded=async work=>work({key,embed:async(input,role)=>{
    calls.push({role,count:input.length});
    if(role==='document'&&(input.length>2||input.some(text=>text.length>100)))throw new Error('Ollama /api/embed failed (413): input too long');
    return input.map(()=>[1,0,0,0,0,0,0,0]);
  }});
  const first=await store.attachmentSources(chat.id,'game rules',undefined,false,bounded,p=>updates.push(p));
  assert.ok(first.sources.some(s=>s.text.includes(long)));assert.ok(updates.some(p=>p.embeddingRetries>0));
  assert.equal(updates.filter(p=>p.vectorsCreated!==undefined).at(-1).vectorsCreated,12);
  assert.ok(updates.some(p=>p.embedding==='semantic'));
  assert.ok(ws.isEncryptedFile(project.folder+'/Conversations/.semantic-'+file.id+'.json'));
  calls.length=0;updates.length=0;
  await store.attachmentSources(chat.id,'game rules',undefined,false,bounded,p=>updates.push(p));
  assert.ok(updates.some(p=>p.vectorsCached===12));assert.ok(calls.every(c=>c.role==='query'));vault.lock();
});
test('successful vectors are cached when a later embedding batch fails',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional interrupted index').projects[0],chat=project.conversations[0];
  const file=upload(ws,store,project,chat,'notes.md',Array.from({length:18},(_,i)=>'Detail '+i).join('\n'));
  let batches=0;
  const fallback=await store.attachmentSources(chat.id,'details',undefined,false,async work=>work({key,embed:async(input,role)=>{
    if(role==='document'&&++batches>1)throw new Error('Local runtime failed');
    return input.map(()=>[1,0,0,0,0,0,0,0]);
  }}));
  assert.ok(fallback.warnings.some(w=>w.includes('keyword matching used')));
  const cached=project.folder+'/Conversations/.semantic-'+file.id+'.json';
  assert.ok(ws.isEncryptedFile(cached));
  assert.equal(Object.keys(JSON.parse(ws.readProtectedFile(cached,4*1024**2).toString()).entries).length,8);
  vault.lock();
});
test('a permanently rejected passage does not discard other valid semantic vectors',async t=>{
  const {ws,store,vault}=await fixture(t),project=store.createProject('Fictional rejected vector').projects[0],chat=project.conversations[0];
  upload(ws,store,project,chat,'notes.md','Normal fictional text\nREJECT_ONLY\nMore normal fictional text');
  const progress=[];
  const result=await store.attachmentSources(chat.id,'fictional',undefined,false,async work=>work({key,embed:async(input,role)=>{
    if(role==='document'&&input.some(text=>text.includes('REJECT_ONLY')))throw new Error('Ollama /api/embed failed (413): input too long');
    return input.map(()=>[1,0,0,0,0,0,0,0]);
  }}),p=>progress.push(p));
  assert.ok(progress.some(p=>p.embedding==='semantic'));
  assert.ok(progress.some(p=>p.vectorsSkipped===1&&p.vectorsCreated===2));
  assert.ok(result.warnings.some(w=>w.includes('passages still exceeded')));
  vault.lock();
});
