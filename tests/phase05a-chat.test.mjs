import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';
import {InferenceCoordinator} from '../packages/domain/inference-coordinator.ts';
import {initialInferenceStatus} from '../packages/domain/llama-engine.ts';
import {HardwareMonitor,emptyGraphics} from '../packages/domain/hardware.ts';
import {AuthenticatedOllamaTransport} from '../packages/domain/ollama-transport.ts';
import {importManagedOllamaModel,parseGeneratedModelfile,readOllamaStream,ollamaChat,ollamaLoad,ollamaUnload} from '../packages/domain/ollama-import.ts';
import {OllamaEngine} from '../packages/domain/ollama-engine.ts';
import {translate} from '../packages/contracts/localization.ts';
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;};
const str=s=>Buffer.concat([u64(Buffer.byteLength(s)),Buffer.from(s)]);
function gguf(){
  const fields={'general.architecture':'qwen2','general.file_type':15,'qwen2.context_length':32768,'qwen2.block_count':28,'qwen2.attention.head_count':12,'qwen2.attention.head_count_kv':2,'qwen2.embedding_length':1536,'tokenizer.chat_template':'fixture'};
  const parts=[Buffer.from('GGUF'),u32(3),u64(1),u64(Object.keys(fields).length)];
  for(const [key,value] of Object.entries(fields))parts.push(str(key),u32(typeof value==='string'?8:4),typeof value==='string'?str(value):u32(value));
  parts.push(str('fixture.weight'),u32(1),u64(4),u32(0),u64(0));
  const header=Buffer.concat(parts);return Buffer.concat([header,Buffer.alloc((32-header.length%32)%32+16)]);
}
function workspace(t,profile='personal'){
  fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/phase05a-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));const ws=new Workspace(root);ws.initialize();return ws;
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function hardware(){const value=new HardwareMonitor().sample(emptyGraphics(),null);value.memory={totalBytes:16*1024**3,freeBytes:10*1024**3};return value;}
function fixtureModel(ws){const relative='models/hub-'+randomUUID().replaceAll('-','')+'/model.gguf',folder=relative.split('/').slice(0,-1).join('/');ws.createDirectory(folder);const bytes=gguf();fs.writeFileSync(ws.resolve(relative,true),bytes);fs.writeFileSync(ws.resolve(folder+'/Modelfile',true),'FROM ./model.gguf\nPARAMETER num_ctx 2048\nPARAMETER temperature 0.3\n');return {relative,digest:hash(bytes),bytes};}
const conversation=(data,id)=>[...data.conversations,...data.projects.flatMap(p=>p.conversations)].find(chat=>chat.id===id);
function controlledEngine(modelId){
 const state={...initialInferenceStatus(),state:'ready',engine:'llama.cpp',settings:{context:2048,backend:'CPU'},activeModel:{id:modelId,relativePath:modelId},runtimeCandidates:[{installed:true,backend:'CPU',version:'fixture',verified:true,relativeExecutable:'fixture'}]};
 const requests=[];let mode='complete',hold=null,release=null,replyText=null;
 return {engineId:'llama.cpp',requests,status:()=>({...state}),scan:async()=>({...state}),load:async()=>({...state}),generate:async()=>({...state}),generateMessages:async messages=>{
   requests.push(structuredClone(messages));state.state='generating';state.generation='streaming';
   if(hold)await hold;
   state.state='ready';state.generation=mode;state.response=mode==='complete'?(replyText??'Controlled test response '+requests.length):'Controlled partial text';return {...state};
 },cancel:async()=>{mode='cancelled';release?.();return {...state};},unload:async()=>{state.state='stopped';return {...state};},clear:()=>({...state}),setMode:value=>mode=value,setReply:value=>replyText=value,hold:()=>{hold=new Promise(resolve=>release=resolve);}};
}
test('bounded context contains earlier completed turns and only explicitly attached structured data in selected project',t=>{
  const ws=workspace(t),store=new ProjectStore(ws);
  const first=store.createProject('Alpha',null).projects.find(p=>p.name==='Alpha');const chat=first.conversations[0];
  const other=store.createProject('Secret Beta',null).projects.find(p=>p.name==='Secret Beta');
  const allowed=path.join(ws.root,'allowed.txt'),privateFile=path.join(ws.root,'private.txt'),unparsed=path.join(ws.root,'document.pdf'),notAttached=path.join(ws.root,'not-attached.txt');
  fs.writeFileSync(allowed,'Item: ALPHA-FICTIONAL');fs.writeFileSync(privateFile,'Item: BETA-PRIVATE');fs.writeFileSync(unparsed,'PDF-UNPARSED-CONTENT');fs.writeFileSync(notAttached,'Item: DETACHED-TEXT');
  store.importFiles(first.id,chat.id,[allowed,unparsed,notAttached]);const detached=store.list().projects.find(p=>p.id===first.id).documents.find(d=>d.name==='not-attached.txt');store.removeAttachment(chat.id,detached.id);
  store.importFiles(other.id,other.conversations[0].id,[privateFile]);store.projectInstructions(first.id,'Fictional instructions');
  store.addMessage(chat.id,'Earlier question');store.saveResponse(chat.id,'Earlier answer');store.addMessage(chat.id,'Current question');
  const ctx=store.conversationContext(chat.id,'send',2048),wire=JSON.stringify(ctx.messages);
  assert.match(wire,/ALPHA-FICTIONAL/);assert.match(wire,/allowed.txt:1/);assert.match(wire,/Earlier answer/);assert.match(wire,/Current question/);
  for(const denied of ['Secret Beta','BETA-PRIVATE','PDF-UNPARSED-CONTENT','DETACHED-TEXT'])assert.ok(!wire.includes(denied),denied);
  assert.deepEqual(ctx.omitted,['document.pdf']);assert.equal(ctx.messages.at(-1).role,'user');
});
test('conversation deletion removes only the requested chat and keeps project files and an empty project entry',t=>{
  const ws=workspace(t),store=new ProjectStore(ws),standalone=store.createConversation(null).conversations[0];
  store.addMessage(standalone.id,'Standalone to remove');
  const project=store.createProject('Form project').projects[0],chat=project.conversations[0];
  const file=path.join(ws.root,'form.txt');fs.writeFileSync(file,'Name: Fictional name');
  store.importFiles(project.id,chat.id,[file]);store.addMessage(chat.id,'Project chat to remove');
  const after=store.deleteConversation(chat.id).projects[0];assert.equal(after.documents.length,1);assert.equal(after.conversations.length,1);assert.notEqual(after.conversations[0].id,chat.id);assert.equal(after.conversations[0].messages.length,0);
  assert.equal(fs.readFileSync(ws.resolve(after.documents[0].relativePath),'utf8'),'Name: Fictional name');
  assert.equal(store.deleteConversation(standalone.id).conversations.length,0);assert.throws(()=>store.deleteConversation(chat.id));
});
test('AI form review creates a separate scoped conversation, cites selected sources, and keeps scope on regeneration',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws,async()=>{throw new Error('Unexpected binary parse');});
  const project=store.createProject('Fictional review').projects[0],chat=project.conversations[0];
  const files=['completed.txt','reference.txt','unselected.txt'].map(name=>path.join(ws.root,name));
  fs.writeFileSync(files[0],'Name: Cedar\nAddress:');fs.writeFileSync(files[1],'Name:\nAddress: required');fs.writeFileSync(files[2],'SECRET_UNSELECTED');
  const seeded=store.importFiles(project.id,chat.id,files).projects[0];const [completed,reference,unselected]=seeded.documents;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=>model);
  const input={completedId:completed.id,referenceId:reference.id,checklistId:null,supportingIds:[],language:'en'};
  const result=await service.checkForm(chat.id,input),review=result.projects[0].conversations.find(item=>item.formCheck);
  assert.equal(review.title,'AI Form Checker');assert.deepEqual(review.attachmentIds,[completed.id,reference.id]);assert.equal(review.messages.at(-1).engine,'llama.cpp');assert.equal(review.messages.at(-1).sources.length,2);assert.match(review.messages.at(-1).sources[0].text,/Address:/);
  const wire=JSON.stringify(engine.requests[0]);assert.match(wire,/completed form/);assert.match(wire,/reference/);assert.doesNotMatch(wire,/SECRET_UNSELECTED/);
  const lowMemory=store.conversationContext(review.id,'regenerate',1024,await store.attachmentSources(review.id,'check form'));
  assert.ok(lowMemory.sources.some(source=>source.fileId===completed.id));assert.ok(lowMemory.sources.some(source=>source.fileId===reference.id));
  await service.retry(review.id,'regenerate');assert.doesNotMatch(JSON.stringify(engine.requests[1]),/SECRET_UNSELECTED/);
  assert.ok(seeded.conversations[0].attachmentIds.includes(unselected.id));
  await assert.rejects(service.checkForm(chat.id,{...input,supportingIds:[completed.id]}),/different file/);
  await assert.rejects(service.checkForm(chat.id,{...input,referenceId:'unknown'}),/Unknown project document/);
});
test('conversation send, retry, regeneration, context history and engine provenance use controlled engine output only',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=>model);
  let state=await service.send(id,'First turn');assert.equal(store.activity.snapshot().reaction,'complete');assert.equal(conversation(state,id).messages.length,2);assert.equal(conversation(state,id).messages.at(-1).engine,'llama.cpp');
  engine.setMode('failed');state=await service.send(id,'Second turn');assert.equal(store.activity.snapshot().reaction,'error');assert.equal(conversation(state,id).messages.length,3);assert.match(JSON.stringify(engine.requests[1]),/Controlled test response 1/);
  engine.setMode('complete');state=await service.retry(id,'retry');assert.equal(conversation(state,id).messages.length,4);assert.equal(conversation(state,id).messages.filter(m=>m.text==='Second turn').length,1);
  const old=conversation(state,id).messages.at(-1).id;
  state=await service.retry(id,'regenerate');const updated=conversation(state,id);
  assert.equal(updated.messages.at(-1).replaces,old);assert.equal(updated.messages.length,5);assert.ok(!JSON.stringify(engine.requests[3]).includes('Controlled test response 3'));
  assert.equal(updated.modelId,model);assert.equal(coordinator.status().conversationId,null);
});
test('selected-model mismatch saves user request without producing a reply and institutional access stays locked',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id,engine=controlledEngine('models/other.gguf');
  const coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=> 'models/requested.gguf');
  const state=await service.send(id,'Question');assert.equal(conversation(state,id).messages.length,1);assert.equal(engine.requests.length,0);
  await assert.rejects(service.retry(id,'retry'),/verified local model/);
  const institutional=workspace(t,'institutional');assert.throws(()=>new ProjectStore(institutional).conversationContext(id,'send',2048),/locked/);
});
test('concurrent requests and cancellation do not save controlled partial output or leak stream identity',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id,engine=controlledEngine('models/fixture.gguf');
  const coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=> 'models/fixture.gguf');
  engine.hold();const pending=service.send(id,'Long request');await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(coordinator.status().conversationId,id);await assert.rejects(service.send(id,'Duplicate request'),/already active/);
  await coordinator.cancel();const result=await pending;assert.equal(conversation(result,id).messages.length,1);assert.equal(coordinator.status().conversationId,null);
});
test('engine recommendations never select unavailable or blocked adapters',async t=>{
  const ws=workspace(t),engine=controlledEngine('models/fixture.gguf');await engine.unload();
  const coordinator=new InferenceCoordinator(ws,[engine]);assert.equal(coordinator.status().recommendedEngine,'llama.cpp');assert.equal(coordinator.status().engines.find(e=>e.id==='ollama').state,'blocked');
  await assert.rejects(coordinator.load('models/fixture.gguf','CPU',hardware(),'automatic',null,undefined,'ollama'),/No permitted/);
  const actual=new InferenceCoordinator(ws);assert.equal(actual.status().recommendedEngine,null);
});
async function ollamaFixture(t,model,unprotected=false){
  const key='a'.repeat(64),digest='sha256:'+model.digest;let blob=false,uploads=0,modelName='',loaded=false,parameters=null,requests=[],chatOptions=[];
  const server=createServer(async(req,res)=>{
    if(!unprotected&&req.headers.authorization!=='Bearer '+key){res.writeHead(401).end();return;}
    requests.push(req.url);
    if(req.url==='/api/blobs/'+digest&&req.method==='HEAD'){res.writeHead(blob?200:404).end();return;}
    if(req.url==='/api/blobs/'+digest&&req.method==='POST'){const chunks=[];for await(const chunk of req)chunks.push(chunk);assert.equal(hash(Buffer.concat(chunks)),model.digest);blob=true;uploads++;res.writeHead(201).end();return;}
    let body={};if(req.method==='POST'){const chunks=[];for await(const chunk of req)chunks.push(chunk);body=JSON.parse(Buffer.concat(chunks).toString());}
    res.setHeader('Content-Type','application/json');
    if(req.url==='/api/tags')return res.end(JSON.stringify({models:modelName?[{name:modelName}]:[]}));
    if(req.url==='/api/create'){assert.deepEqual(body.files,{'model.gguf':digest});assert.equal(body.from,undefined);modelName=body.model;parameters=body.parameters;return res.end(JSON.stringify({status:'success'}));}
    if(req.url==='/api/show')return res.end(JSON.stringify({template:'controlled template',parameters:'num_ctx '+parameters.num_ctx+'\ntemperature '+parameters.temperature}));
    if(req.url==='/api/ps')return res.end(JSON.stringify({models:loaded?[{name:modelName,size_vram:0}]:[]}));
    if(req.url==='/api/chat'){
      if(body.keep_alive===0){loaded=false;return res.end(JSON.stringify({done:true}));}
      chatOptions.push(body.options);
      if(!body.stream){loaded=true;return res.end(JSON.stringify({done:true}));}
      const events=Buffer.from(JSON.stringify({message:{content:'Controlled UTF-8 é'},done:false})+'\n'+JSON.stringify({done:true,eval_count:4,eval_duration:2000000000,prompt_eval_count:5,prompt_eval_duration:1000000000})+'\n');
      for(const byte of events)res.write(Uint8Array.of(byte));return res.end();
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});
  return {transport:new AuthenticatedOllamaTransport(server.address().port,key),get uploads(){return uploads;},requests,chatOptions};
}
test('controlled authenticated Ollama API imports verified Modelfile, deduplicates blob, loads, streams and unloads',async t=>{
  const ws=workspace(t),model=fixtureModel(ws),fixture=await ollamaFixture(t,model),signal=AbortSignal.timeout(10000);
  await fixture.transport.verifyAuthentication(signal);
  const plan=await importManagedOllamaModel(ws,model.relative,model.digest,fixture.transport,signal);
  assert.equal(fixture.uploads,1);await importManagedOllamaModel(ws,model.relative,model.digest,fixture.transport,signal);assert.equal(fixture.uploads,1);
  await ollamaLoad(fixture.transport,plan,signal);let text='',timing;
  const source=await ollamaChat(fixture.transport,plan,[{role:'user',content:'Controlled prompt'}],signal);
  await readOllamaStream(source,delta=>text+=delta,result=>timing=result);
  assert.equal(text,'Controlled UTF-8 é');assert.equal(timing.tokensPerSecond,2);await ollamaUnload(fixture.transport,plan,signal);
  assert.throws(()=>parseGeneratedModelfile('FROM https://unapproved/model\nPARAMETER num_ctx 2048\nPARAMETER temperature 0.3',plan.model),/managed local/);
});
test('Ollama engine adapter shares coordinator interface through a controlled approved supervisor only',async t=>{
  const ws=workspace(t),model=fixtureModel(ws),fixture=await ollamaFixture(t,model);let stopped=0;
  const supervisor={candidates:()=>[{installed:true,verified:true,backend:'CPU',version:'controlled',relativeExecutable:'fixture'}],start:async signal=>{await fixture.transport.verifyAuthentication(signal);return {transport:fixture.transport,pid:123};},stop:async()=>{stopped++;}};
  const engine=new OllamaEngine(ws,supervisor),coordinator=new InferenceCoordinator(ws,[engine]);
  await coordinator.scan();const ready=await coordinator.load(model.relative,'CPU',hardware(),'cpu-only',model.digest,{context:2048,temperature:0.3},'ollama');
  assert.equal(ready.state,'ready');const response=await coordinator.generateConversation('controlled-conversation',[{role:'user',content:'Controlled prompt'}]);
  assert.equal(response.generation,'complete');assert.match(response.response,/Controlled/);await coordinator.unload();assert.equal(stopped,1);
});
test('Ollama low-memory load and generation use the same reduced context, batch and threads while preserving the Modelfile',async t=>{
  const ws=workspace(t),model=fixtureModel(ws),fixture=await ollamaFixture(t,model);
  const sample=hardware();sample.memory={totalBytes:32*1024**3,freeBytes:Math.floor(3.4*1024**3)};
  const supervisor={candidates:()=>[{installed:true,verified:true,backend:'CPU',version:'controlled',relativeExecutable:'fixture'}],start:async signal=>{await fixture.transport.verifyAuthentication(signal);return {transport:fixture.transport,pid:123};},stop:async()=>{}};
  const engine=new OllamaEngine(ws,supervisor,()=>sample);await engine.scan();const ready=await engine.load(model.relative,'CPU',sample,'cpu-only',model.digest,{context:2048,temperature:0.3});
  assert.equal(ready.state,'ready');assert.equal(ready.settings.context,1024);assert.equal(ready.settings.profile,'low-memory');
  await engine.generate('Controlled request');assert.equal(fixture.chatOptions.length,2);
  for(const options of fixture.chatOptions){assert.equal(options.num_ctx,1024);assert.equal(options.num_batch,64);assert.ok(options.num_thread<=2);assert.equal(options.num_gpu,0);}
  assert.match(fs.readFileSync(ws.resolve(model.relative.replace('model.gguf','Modelfile')),'utf8'),/num_ctx 2048/);await engine.unload();
});
test('an ordinary unauthenticated Ollama endpoint cannot pass the security gate',async t=>{
  const ws=workspace(t),model=fixtureModel(ws),fixture=await ollamaFixture(t,model,true);
  await assert.rejects(fixture.transport.verifyAuthentication(AbortSignal.timeout(3000)),/does not enforce authentication/);
  await assert.rejects(fixture.transport.blobExists('sha256:'+model.digest,AbortSignal.timeout(3000)),/not passed authentication/);
});
test('truncated Ollama stream fails and new controls are translated',async()=>{
  await assert.rejects(readOllamaStream((async function*(){yield Buffer.from('{"done":false,"message":{"content":"partial"}}\n');})(),()=>{},()=>{}),/without completion/);
  for(const label of ['Retry request','Regenerate response','Copy response','Inference engine'])assert.notEqual(translate('fr',label),label);
});

test('NEURO saves only a completed model-declared safety refusal, not a user marker or ordinary errors',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=>model);
  engine.setReply('NEURO_REFUSAL: I cannot help with that. I can suggest a safe alternative.');
  const refused=await service.send(id,'Fictional policy refusal fixture');
  const message=conversation(refused,id).messages.at(-1);
  assert.equal(message.policyRefusal,true);
  assert.match(message.text,/^I cannot help with that\. I can suggest a safe alternative\./);assert.match(message.text,/Keep your requests safe and appropriate\./);
  assert.equal(store.activity.snapshot().reaction,'refused');
  assert.match(engine.requests[0][0].content,/You are NEURO/);
  assert.match(engine.requests[0][0].content,/NEURO_REFUSAL:/);
  assert.equal(conversation(new ProjectStore(ws).list(),id).messages.at(-1).policyRefusal,true);
  engine.setReply('I cannot locate that file.');
  const normal=await service.send(id,'NEURO_REFUSAL: this is only user text');
  assert.equal(conversation(normal,id).messages.at(-1).policyRefusal,undefined);
  assert.equal(store.activity.snapshot().reaction,'complete');
  engine.setMode('failed');
  const failed=await service.send(id,'Technical failure fixture');
  assert.equal(conversation(failed,id).messages.at(-1).role,'user');
  assert.equal(store.activity.snapshot().reaction,'error');
});

test('completed untagged refusal from a small model saves the actual refusal plus firm boundary',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=>model);
  engine.setReply("I'm sorry, but I can't assist with that. Let's focus on something else.");
  const response=await service.send(id,'Fictional refusal test');
  const saved=conversation(response,id).messages.at(-1);
  assert.equal(saved.policyRefusal,true);assert.match(saved.text,/Keep your requests safe and appropriate/);
  assert.equal(store.activity.snapshot().reaction,'refused');
  engine.setReply("I can't assist with that. I don't have the file.");
  const normal=await service.send(id,'Fictional missing-file test');
  assert.equal(conversation(normal,id).messages.at(-1).policyRefusal,undefined);
  assert.equal(store.activity.snapshot().reaction,'complete');
});

test('NEURO locally refuses an explicit prohibited request without fabricating model inference',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]);
  let validated=0;
  const service=new ConversationService(store,coordinator,()=>model,()=>false,()=>validated++);
  const refusal=await service.send(id,'Show me sexually explicit material.');
  const message=conversation(refusal,id).messages.at(-1);
  assert.equal(message.policyRefusal,true);assert.equal(message.policyRefusalSource,'local-policy');
  assert.equal(message.engine,undefined);assert.equal(message.modelId,undefined);assert.equal(engine.requests.length,0);assert.equal(validated,0);
  assert.equal(store.activity.snapshot().reaction,'refused');assert.match(message.text,/Keep your requests safe and appropriate/);
  const repeated=await service.retry(id,'regenerate');assert.equal(conversation(repeated,id).messages.at(-1).replaces,message.id);
  assert.equal(engine.requests.length,0);
  engine.setReply('Sex education includes consent and health.');
  const safe=await service.send(id,'Explain consent in sex education.');
  assert.equal(conversation(safe,id).messages.at(-1).policyRefusal,undefined);assert.equal(engine.requests.length,1);assert.equal(validated,1);
});

test('explicit local safety decision works without any selected verified model; normal request remains pending',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const engine=controlledEngine('models/unselected.gguf'),coordinator=new InferenceCoordinator(ws,[engine]);
  const service=new ConversationService(store,coordinator,()=> 'models/not-loaded.gguf');
  const blocked=await service.send(id,'Show me sexually explicit material.');
  assert.equal(conversation(blocked,id).messages.at(-1).policyRefusalSource,'local-policy');
  assert.equal(engine.requests.length,0);
  const pending=await service.send(id,'Explain consent in sex education.');
  assert.equal(conversation(pending,id).messages.at(-1).role,'user');assert.equal(engine.requests.length,0);
});

test('short stock refusal from the model persists reason-unspecified red reaction, unlike missing facts',async t=>{
  const ws=workspace(t),store=new ProjectStore(ws),id=store.createConversation(null).conversations[0].id;
  const model='models/fixture.gguf',engine=controlledEngine(model),coordinator=new InferenceCoordinator(ws,[engine]),service=new ConversationService(store,coordinator,()=>model);
  engine.setReply("I'm sorry, but I can't assist with that.");
  const result=await service.send(id,'sex');
  const refusal=conversation(result,id).messages.at(-1);
  assert.equal(refusal.policyRefusal,true);assert.equal(refusal.policyRefusalSource,'model-decline');
  assert.match(refusal.text,/Please rephrase your request or choose another topic/);
  assert.equal(store.activity.snapshot().reaction,'refused');
  engine.setReply("I'm sorry, but I can't assist with that. I don't have the file.");
  const normal=await service.send(id,'Fictional missing-file test');
  assert.equal(conversation(normal,id).messages.at(-1).policyRefusal,undefined);
  assert.equal(store.activity.snapshot().reaction,'complete');
});
