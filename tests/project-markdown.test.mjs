import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {ConversationService} from '../packages/domain/conversation-service.ts';

async function fixture(t){
  fs.mkdirSync('test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('test-output/markdown-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();
  const vault=new PersonalVault(ws);await vault.unlock('Fictional-Markdown-Test-42','Fictional-Markdown-Test-42');
  return {ws,vault,store:new ProjectStore(ws)};
}
function upload(ws,store,project,chat,name,bytes){
  const dir='temp/browser-full/import/'+randomUUID();ws.createDirectory(dir);
  const relative=dir+'/'+name;ws.writeProtectedFile(relative,bytes,true);
  return store.importFiles(project.id,chat.id,[ws.resolve(relative)],true).projects.find(p=>p.id===project.id).documents.at(-1);
}

test('encrypted browser Markdown upload is attached and supplied to the normal local chat at 1024 tokens',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional Cedar').projects[0],chat=project.conversations[0];
  const bytes=Buffer.from('# Project briefing\n\nThe fictional Cedar facility code is QUARTZ-728.\n');
  const file=upload(ws,store,project,chat,'briefing.md',bytes);
  assert.ok(ws.isEncryptedFile(file.relativePath));
  assert.deepEqual(ws.readProtectedFile(file.relativePath,1024**2),bytes);
  assert.ok(store.list().projects[0].conversations[0].attachmentIds.includes(file.id));
  const state={state:'ready',activeModel:{id:'models/fixture.gguf'},settings:{context:1024},engine:'ollama'};
  let received;
  const local={status:()=>state,generateConversation:async(id,messages)=>{
    assert.equal(id,chat.id);received=messages;
    return {...state,generation:'complete',response:'The facility code is QUARTZ-728 [S1].'};
  }};
  const service=new ConversationService(store,local,()=>state.activeModel.id,()=>false);
  const result=await service.send(chat.id,'What is the fictional facility code?');
  assert.match(JSON.stringify(received),/QUARTZ-728/);
  const response=result.projects[0].conversations[0].messages.at(-1);
  assert.ok(response.sources.some(s=>s.fileName==='briefing.md'&&s.text.includes('QUARTZ-728')&&s.sha256===createHash('sha256').update(bytes).digest('hex')));
  assert.match(response.text,/QUARTZ-728/);
  const inspected=await store.inspectDocuments(chat.id);
  assert.ok(inspected.projects[0].conversations[0].messages.at(-1).sources.some(s=>s.locator.includes('Line 3')&&s.text.includes('QUARTZ-728')));
  vault.lock();
});

test('Markdown lookups include later relevant lines and remain scoped to explicit chat attachments',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional A').projects[0],chat=project.conversations[0];
  const content=Array.from({length:140},(_,i)=>`- Routine entry ${i+1}`).join('\n')+'\n\n## Delivery sequence\nThe delivery sequence is COPPER-931.\n';
  const file=upload(ws,store,project,chat,'log.markdown',Buffer.from(content));
  const other=store.createProject('Fictional B').projects.find(p=>p.name==='Fictional B');
  const otherFile=upload(ws,store,other,other.conversations[0],'private.md',Buffer.from('Delivery sequence is OTHER-PROJECT-SECRET.'));
  const sources=await store.attachmentSources(chat.id,'What is the delivery sequence?');
  assert.ok(sources.sources.some(s=>s.fileId===file.id&&s.text.includes('COPPER-931')));
  assert.ok(!JSON.stringify(sources).includes('OTHER-PROJECT-SECRET'));
  store.addMessage(chat.id,'What is the delivery sequence?');
  assert.match(JSON.stringify(store.conversationContext(chat.id,'send',1024,sources).messages),/COPPER-931/);
  const newChat=store.createConversation(project.id).projects.find(p=>p.id===project.id).conversations.at(-1);
  assert.equal((await store.attachmentSources(newChat.id,'delivery sequence')).sources.length,0);
  assert.throws(()=>store.attachExisting(newChat.id,otherFile.id));
  store.attachExisting(newChat.id,file.id);
  assert.ok((await store.attachmentSources(newChat.id,'delivery sequence')).sources.some(s=>s.text.includes('COPPER-931')));
  vault.lock();
});

test('Markdown invalid UTF-8 and empty documents are reported instead of masquerading as readable sources',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional invalid').projects[0],chat=project.conversations[0];
  upload(ws,store,project,chat,'invalid.md',Buffer.from([0xff,0xfe,0,0]));
  upload(ws,store,project,chat,'empty.markdown',Buffer.from('\n  \r\n'));
  const extracted=await store.attachmentSources(chat.id,'read the documents');
  assert.equal(extracted.sources.length,0);
  assert.ok(extracted.warnings.some(w=>w.startsWith('invalid.md:')));
  assert.ok(extracted.warnings.some(w=>w.startsWith('empty.markdown:')&&w.includes('no extracted text')));
  vault.lock();
});

test('ordinary project chat searches its existing files without attachments, scopes slash references per message, and keeps retry isolated',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional project automatically scoped').projects[0],original=project.conversations[0];
  const a=upload(ws,store,project,original,'README.md',Buffer.from('Overview: fictional population code CEDAR-123.'));
  const b=upload(ws,store,project,original,'Game Rules.md',Buffer.from('Fictional rule: OAK-456.'));
  const c=upload(ws,store,project,original,'Notes.txt',Buffer.from('Fictional note: BIRCH-789.'));
  const other=store.createProject('Other fictional project').projects.find(p=>p.id!==project.id);
  upload(ws,store,other,other.conversations[0],'Secret.md',Buffer.from('OTHER-PROJECT-SECRET'));
  const chat=store.createConversation(project.id).projects.find(p=>p.id===project.id).conversations.at(-1);
  assert.deepEqual(chat.attachmentIds,[]);
  const state={state:'ready',activeModel:{id:'models/fixture.gguf'},settings:{context:4096},engine:'ollama'};
  const received=[];
  const service=new ConversationService(store,{status:()=>state,generateConversation:async(id,messages)=>{received.push(JSON.stringify(messages));return {...state,generation:'complete',response:'Controlled response [S1].'};}},()=>state.activeModel.id,()=>false);
  const lookup=result=>result.projects.find(p=>p.id===project.id).conversations.find(item=>item.id===chat.id);
  const all=lookup(await service.send(chat.id,'What do these files describe?',undefined,'project'));
  assert.deepEqual(all.messages[0].projectFileIds,[a.id,b.id,c.id]);
  assert.deepEqual(new Set(all.messages.at(-1).sources.map(s=>s.fileId)),new Set([a.id,b.id,c.id]));
  assert.match(received.at(-1),/CEDAR-123/);assert.match(received.at(-1),/OAK-456/);assert.match(received.at(-1),/BIRCH-789/);assert.doesNotMatch(received.at(-1),/OTHER-PROJECT-SECRET/);
  assert.deepEqual(all.attachmentIds,[]);
  const focused=lookup(await service.send(chat.id,'Read /"Game Rules.md"',undefined,'project'));
  assert.deepEqual(focused.messages.at(-2).projectFileIds,[b.id]);
  assert.deepEqual(new Set(focused.messages.at(-1).sources.map(s=>s.fileId)),new Set([b.id]));
  assert.match(received.at(-1),/OAK-456/);assert.doesNotMatch(received.at(-1),/CEDAR-123|BIRCH-789|OTHER-PROJECT-SECRET/);
  const retry=lookup(await service.retry(chat.id,'regenerate'));
  assert.deepEqual(new Set(retry.messages.at(-1).sources.map(s=>s.fileId)),new Set([b.id]));
  await assert.rejects(service.send(chat.id,'Read /"Secret.md"',undefined,'project'),/not found/);
  const chatOnly=lookup(await service.send(chat.id,'Hello without reading files',undefined,'none'));
  assert.deepEqual(chatOnly.messages.at(-2).projectFileIds,[]);
  assert.equal(chatOnly.messages.at(-1).sources,undefined);
  assert.deepEqual(lookup(store.list()).attachmentIds,[]);
  vault.lock();
});

test('Markdown limits and control characters are explicit, with accurate mixed-newline locators',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional limits').projects[0],chat=project.conversations[0];
  const mixed=upload(ws,store,project,chat,'Mixed.MD',Buffer.from('# Notes\r\n\rItem code BRONZE-999\n'));
  upload(ws,store,project,chat,'binary.md',Buffer.from('Not really text\0'));
  upload(ws,store,project,chat,'large.md',Buffer.alloc(1024**2+1,65));
  upload(ws,store,project,chat,'lines.md',Buffer.from('Routine\n'.repeat(4001)+'UNEXAMINED-MARKER'));
  const extracted=await store.attachmentSources(chat.id,'Item code BRONZE-999');
  assert.ok(extracted.sources.some(s=>s.fileId===mixed.id&&s.locator==='Line 3'&&s.text.includes('BRONZE-999')));
  assert.ok(extracted.warnings.some(w=>w.startsWith('binary.md:')&&w.includes('control characters')));
  assert.ok(extracted.warnings.some(w=>w.startsWith('large.md:')&&w.includes('analysis size')));
  assert.ok(extracted.warnings.some(w=>w.startsWith('lines.md:')&&w.includes('extraction was limited')));
  assert.ok(!JSON.stringify(extracted.sources).includes('UNEXAMINED-MARKER'));
  vault.lock();
});
test('six Markdown documents are represented in a broad summary at a 2048-token model context with honest coverage',async t=>{
  const {ws,vault,store}=await fixture(t);
  const project=store.createProject('Fictional game').projects[0],chat=project.conversations[0];
  const names=['AGENTS.md','CHANGELOG.md','DOCUMENTATION_INDEX.md','GAME_RULES.md','PROJECT_STATUS.md','README.md'];
  for(const [i,name] of names.entries())upload(ws,store,project,chat,name,Buffer.from('Overview: fictional game chapter '+(i+1)+' describes a unique activity '+('detail '.repeat(28))+'\n'+('Routine information about fictional game systems.\n'.repeat(90))));
  const state={state:'ready',activeModel:{id:'models/fixture.gguf'},settings:{context:2048},engine:'ollama'};
  let service,progress,received;const passes=[];
  const local={status:()=>state,generateConversation:async(id,messages,maxTokens)=>{
    progress=service.progress();received=messages;if(progress.phase==="summarising"){assert.equal(maxTokens,192);passes.push({progress,messages});}else assert.equal(maxTokens,512);
    return {...state,generation:'complete',response:'A fictional game has different activities [S1].'};
  }};
  service=new ConversationService(store,local,()=>state.activeModel.id);
  const result=await service.send(chat.id,'read and summerise');
  const answer=result.projects[0].conversations[0].messages.at(-1);
  assert.equal(progress.phase,'generating');assert.equal(progress.checkedFiles,6);assert.equal(progress.readableFiles,6);
  assert.equal(progress.embedding,'not-available');assert.equal(progress.queryEmbedded,false);
  assert.equal(answer.documentRead.filesUsed,6);assert.ok(passes.length>=6);assert.equal(answer.documentRead.summaryPassesCompleted,passes.length);assert.ok(answer.documentRead.excerptsUsed>24);assert.match(answer.text,/Document-by-document findings/);assert.equal(new Set(answer.sources.map(s=>s.fileName)).size,6);
  assert.ok(names.every(name=>JSON.stringify(received).includes(name)));
  assert.ok(answer.documentRead.chunks>answer.documentRead.excerptsUsed);
  assert.equal(service.progress(),null);
  assert.deepEqual(store.list().projects[0].conversations[0].messages.at(-1).documentRead,answer.documentRead);
  vault.lock();
});
