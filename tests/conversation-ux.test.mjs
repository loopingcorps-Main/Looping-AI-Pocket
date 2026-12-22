import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {translate} from '../packages/contracts/localization.ts';

function fixture(t,profile='personal'){
  const parent=fs.mkdtempSync(path.resolve('test-output/ux-controlled-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,'pocket');fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const workspace=new Workspace(root);workspace.initialize();return {parent,root,workspace,store:new ProjectStore(workspace)};
}
test('new conversation and project persist through restart and relocation',t=>{
  const {store,root,parent}=fixture(t);
  const chat=store.createConversation(null).conversations[0];
  store.addMessage(chat.id,'Fictional Mars garden');
  const project=store.createProject('Mars',chat.id).projects[0],linked=project.conversations[0];
  assert.equal(linked.messages[0].text,'Fictional Mars garden');assert.equal(linked.projectId,project.id);
  for(const sub of ['Documents','Generated','Conversations'])assert.ok(fs.statSync(path.join(root,project.folder,sub)).isDirectory());
  store.select(linked.id,'Document analyst',null);store.projectInstructions(project.id,'Fictional documents only');
  const moved=path.join(parent,'relocated');fs.renameSync(root,moved);const reopened=new ProjectStore(new Workspace(moved)).list();
  assert.equal(reopened.projects[0].assistant,'Document analyst');assert.equal(reopened.projects[0].instructions,'Fictional documents only');assert.equal(reopened.projects[0].conversations[0].messages[0].text,'Fictional Mars garden');
});
test('duplicate names safe, invalid and unauthorized paths denied',t=>{
  const {store,root,parent}=fixture(t);const first=store.createProject('Mars').projects[0];
  const next=store.createProject('mars');assert.equal(next.projects.length,2);assert.ok(next.projects.some(p=>p.name==='mars (2)'));
  for(const invalid of ['../escape','a/b','a\\b','CON',' .','name.',''])assert.throws(()=>store.createProject(invalid));
  assert.equal(store.openFolder(path.join(root,first.folder,'Documents')),first.id);
  assert.throws(()=>store.openFolder(parent),/managed project/);
  assert.throws(()=>store.createConversation('unknown'),/Unknown project/);
});
test('multiple imports preserve original content and duplicate names; detach does not delete',t=>{
  const {store,root,parent}=fixture(t);const project=store.createProject('Fictional').projects[0],chat=project.conversations[0];
  const source=path.join(parent,'story.txt'),csv=path.join(parent,'plants.csv');fs.writeFileSync(source,'Synthetic story');fs.writeFileSync(csv,'plant,count\ntomato,2');
  const result=store.importFiles(project.id,chat.id,[source,csv]).projects[0];assert.equal(result.documents.length,2);
  const repeat=store.importFiles(project.id,chat.id,[source]).projects[0];assert.equal(repeat.documents[2].name,'story (2).txt');assert.equal(fs.readFileSync(source,'utf8'),'Synthetic story');
  const attached=repeat.documents[0];const after=store.removeAttachment(chat.id,attached.id).projects[0];assert.equal(after.documents.length,3);assert.ok(!after.conversations[0].attachmentIds.includes(attached.id));assert.equal(fs.readFileSync(path.join(root,attached.relativePath),'utf8'),'Synthetic story');
  const reattached=store.attachExisting(chat.id,attached.id).projects[0];assert.ok(reattached.conversations[0].attachmentIds.includes(attached.id));assert.equal(reattached.documents.length,3);
  const bad=path.join(parent,'invalid.exe');fs.writeFileSync(bad,'fictional');assert.throws(()=>store.importFiles(project.id,chat.id,[source,bad]),/Unsupported/);assert.equal(store.list().projects[0].documents.length,3);
  assert.throws(()=>store.importFiles('unrelated',chat.id,[source]),/does not belong/);
});
test('import rejects hard-linked files and unsupported size before copying',t=>{
  const {store,parent}=fixture(t);const project=store.createProject('Links').projects[0];
  const source=path.join(parent,'original.txt'),other=path.join(parent,'linked.txt');fs.writeFileSync(source,'fixture');fs.linkSync(source,other);
  assert.throws(()=>store.importFiles(project.id,project.conversations[0].id,[other]),/regular file/);
  const large=path.join(parent,'large.txt');const fd=fs.openSync(large,'w');fs.ftruncateSync(fd,33*1024**2);fs.closeSync(fd);
  assert.throws(()=>store.importFiles(project.id,project.conversations[0].id,[large]),/32 MiB/);assert.equal(store.list().projects[0].documents.length,0);
});
test('assistant drafts persist; invalid tools/model/project scope rejected',t=>{
  const {store}=fixture(t);const project=store.createProject('Fictional').projects[0];
  const input={name:'Mars specialist',instructions:'Fictional data',modelId:null,tools:['Read documents'],knowledgeProjectIds:[project.id]};
  const draft=store.assistantDraft(input).assistants[0];store.select(project.conversations[0].id,draft.id,null);
  assert.equal(store.list().projects[0].assistant,draft.id);
  assert.throws(()=>store.assistantDraft({...input,tools:['Execute arbitrary code']}),/Invalid proposed tools/);
  assert.throws(()=>store.assistantDraft({...input,knowledgeProjectIds:['unknown']}),/Invalid proposed knowledge/);
  assert.throws(()=>store.select(project.conversations[0].id,'General assistant','models/../escape.gguf'));
});
test('institutional project and assistant paths are locked at trusted backend',t=>{
  const {store,root}=fixture(t,'institutional');
  assert.throws(()=>store.list(),/locked/);assert.throws(()=>store.createProject('Private'),/locked/);assert.throws(()=>store.createConversation(null),/locked/);assert.throws(()=>store.assistantDraft({}),/locked/);assert.ok(!fs.existsSync(path.join(root,'projects')));
});
test('new conversation controls are localized in French',()=>{
  for(const label of ['Settings','AI Chat','New chat','Create project','Project files','Send request','Open existing folder','Create assistant','Privacy and Security','Add files','Advanced'])assert.notEqual(translate('fr',label),label);
});
