import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {PersonalProfiles} from '../packages/domain/personal-profiles.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {compareExtractedVersions,plainVersionText} from '../packages/domain/document-comparison.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';
import {generateExcelReport} from '../packages/domain/report-formats.ts';
import {PDFDocument} from 'pdf-lib';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';
import {createPocketAPI} from '../packages/contracts/pocket-client.ts';
import {translate} from '../packages/contracts/localization.ts';

const PASSWORD='Fictional-Memory-Password-42';
function fixture(t){
  const base=path.resolve('test-output');fs.mkdirSync(base,{recursive:true});
  const directory=fs.mkdtempSync(path.join(base,'memory-diff-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const root=path.join(directory,'usb');fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();return {directory,ws};
}
const lines=text=>plainVersionText(Buffer.from(text));
test('deterministic text comparison marks replacements, insertions, removals and unchanged lines',()=>{
  const result=compareExtractedVersions(lines('same\nold\nanchor\nremoved\nlast'),lines('same\nnew\nanchor\nlast\nadded'));
  assert.deepEqual(result.counts,{added:1,removed:1,changed:1,unchanged:3});
  assert.deepEqual(result.changes.map(c=>[c.kind,c.before?.text,c.after?.text]),[['changed','old','new'],['removed','removed',undefined],['added',undefined,'added']]);
  assert.equal(compareExtractedVersions(lines('a\r\nb'),lines('a\nb')).changes.length,0);
  assert.equal(compareExtractedVersions(lines(''),lines('a')).counts.added,1);
  assert.throws(()=>lines('a\n'.repeat(700)),/line count/);
  assert.throws(()=>plainVersionText(Uint8Array.of(0xff)),/encoded data/);
});
test('spreadsheet cell identity detects relocation, replacement and addition',()=>{
  const result=compareExtractedVersions([{locator:'Sheet!A1',text:'42'},{locator:'Sheet!C1',text:'old'}],[{locator:'Sheet!B1',text:'42'},{locator:'Sheet!C1',text:'new'}],true);
  assert.deepEqual(result.counts,{added:1,removed:1,changed:1,unchanged:0});
  assert.throws(()=>compareExtractedVersions([{locator:'A1',text:'1'},{locator:'A1',text:'2'}],[],true),/Duplicate/);
});
test('project memory is explicitly saved, encrypted and scoped across chat, project, profile and restart',async t=>{
  const {ws}=fixture(t);const unprotected=new ProjectStore(ws),legacy=unprotected.createProject('Case').projects[0];
  assert.throws(()=>unprotected.projectSettings(legacy.id,'',null,'do not save plaintext'),/password-protected/);
  const vault=new PersonalVault(ws);await vault.unlock(PASSWORD,PASSWORD);const profiles=new PersonalProfiles(ws);profiles.prepare();const first=profiles.list()[0].id,second=profiles.create('Other profile').find(p=>p.name==='Other profile').id;profiles.select(first);
  let store=new ProjectStore(ws);const p=store.list().projects[0];const secret='Approved fictional appointment code BLUE-47';
  store.projectSettings(p.id,'Answer concisely.',null,secret);
  assert.equal(ws.isEncryptedFile(p.folder+'/Conversations/project.json'),true);assert.doesNotMatch(fs.readFileSync(ws.resolve(p.folder+'/Conversations/project.json')).toString(),/BLUE-47/);
  store.projectSettings(p.id,'Use British English.',null);assert.equal(store.list().projects[0].memory,secret);
  assert.throws(()=>store.projectSettings(p.id,'',null,'x'.repeat(2001)),/memory/);
  const newChat=store.createConversation(p.id).projects[0].conversations.at(-1);store.addMessage(newChat.id,'What did I save?');
  assert.match(store.conversationContext(newChat.id,'send',2048).messages[0].content,/BLUE-47/);
  const other=store.createProject('Unrelated').projects.find(p=>p.name==='Unrelated').conversations[0];store.addMessage(other.id,'What did I save?');assert.doesNotMatch(store.conversationContext(other.id,'send',2048).messages[0].content,/BLUE-47/);
  const direct=store.createConversation(null).conversations[0];store.addMessage(direct.id,'What did I save?');assert.doesNotMatch(store.conversationContext(direct.id,'send',2048).messages[0].content,/BLUE-47/);
  const source=path.join(ws.root,'fictional.txt');fs.writeFileSync(source,'Document evidence');store.importFiles(p.id,newChat.id,[source]);assert.doesNotMatch(store.conversationContext(newChat.id,'send',2048).messages[0].content,/BLUE-47/);
  vault.lock();assert.throws(()=>store.list(),/Unlock/);
  let reopened=new Workspace(ws.root),fresh=new PersonalVault(reopened);await fresh.unlock(PASSWORD);let manager=new PersonalProfiles(reopened);manager.prepare();manager.select(second);store=new ProjectStore(reopened);assert.deepEqual(store.list().projects,[]);assert.throws(()=>store.projectSettings(p.id,'',null,secret),/Unknown project/);fresh.lock();
  reopened=new Workspace(ws.root);fresh=new PersonalVault(reopened);await fresh.unlock(PASSWORD);manager=new PersonalProfiles(reopened);manager.prepare();manager.select(first);store=new ProjectStore(reopened);assert.equal(store.list().projects.find(item=>item.id===p.id).memory,secret);store.projectSettings(p.id,'',null,'');assert.equal(store.list().projects.find(item=>item.id===p.id).memory,'');fresh.lock();
});
test('compares actual encrypted text, Word, PDF and Excel files without changing originals',async t=>{
  const {directory,ws}=fixture(t),vault=new PersonalVault(ws);await vault.unlock(PASSWORD,PASSWORD);
  const worker=path.join(directory,'worker');await buildDocumentWorker(worker);const parser=createDocumentParser(path.join(worker,'document-worker.cjs'));t.after(()=>parser.shutdown());
  const store=new ProjectStore(ws,parser),p=store.createProject('Version test').projects[0],chat=p.conversations[0];
  const original=path.join(directory,'version-one.txt'),revised=path.join(directory,'version-two.txt'),docx1=path.join(directory,'one.docx'),docx2=path.join(directory,'two.docx');
  fs.writeFileSync(original,'Keep\nAmount: 42');fs.writeFileSync(revised,'Keep\nAmount: 54\nNew ending');fs.writeFileSync(docx1,generateWordDraft('Amount: 42'));fs.writeFileSync(docx2,generateWordDraft('Amount: 54'));
  const pdf1=path.join(directory,'one.pdf'),pdf2=path.join(directory,'two.pdf'),xlsx1=path.join(directory,'one.xlsx'),xlsx2=path.join(directory,'two.xlsx');
  for(const [filename,amount] of [[pdf1,42],[pdf2,54]]){const pdf=await PDFDocument.create();pdf.addPage().drawText('Amount: '+amount,{x:60,y:700});fs.writeFileSync(filename,await pdf.save());}
  for(const [filename,amount] of [[xlsx1,42],[xlsx2,54]])fs.writeFileSync(filename,generateExcelReport([{name:'Budget',rows:[['Item','Amount'],['Cedar',amount]]}]));
  const files=store.importFiles(p.id,chat.id,[original,revised,docx1,docx2,pdf1,pdf2,xlsx1,xlsx2]).projects[0].documents;
  const bytesBefore=files.map(f=>fs.readFileSync(ws.resolve(f.relativePath)));
  const result=await store.compareVersions(p.id,files[0].id,files[1].id);
  assert.equal(result.identicalBytes,false);assert.equal(result.limited,false);assert.equal(result.counts.changed,1);assert.equal(result.counts.added,1);assert.match(JSON.stringify(result.changes),/Amount: 54/);
  const word=await store.compareVersions(p.id,files[2].id,files[3].id);assert.ok(word.counts.changed>0);assert.equal(word.limited,true);assert.match(JSON.stringify(word.changes),/Amount: 54/);
  const pdf=await store.compareVersions(p.id,files[4].id,files[5].id);assert.ok(pdf.counts.changed>0);assert.equal(pdf.limited,true);assert.match(JSON.stringify(pdf.changes),/Amount: 54/);
  const excel=await store.compareVersions(p.id,files[6].id,files[7].id);assert.equal(excel.counts.changed,1);assert.equal(excel.changes[0].after.locator,'Budget!B2');assert.equal(excel.changes[0].after.text,'54');
  const duplicate=store.importFiles(p.id,chat.id,[original]).projects[0].documents.at(-1);assert.equal((await store.compareVersions(p.id,files[0].id,duplicate.id)).identicalBytes,true);
  const other=store.createProject('Other').projects.find(p=>p.name==='Other');await assert.rejects(()=>store.compareVersions(other.id,files[0].id,files[1].id),/Unknown project document/);await assert.rejects(()=>store.compareVersions(p.id,files[0].id,files[2].id),/format family/);await assert.rejects(()=>store.compareVersions(p.id,files[0].id,files[0].id),/different/);
  for(let i=0;i<files.length;i++)assert.deepEqual(fs.readFileSync(ws.resolve(files[i].relativePath)),bytesBefore[i]);
  vault.lock();await assert.rejects(()=>store.compareVersions(p.id,files[0].id,files[1].id),/Unlock/);
});
test('bridge preserves legacy settings call and exposes only scoped comparison and optional memory',async()=>{
  const calls=[];const api=createPocketAPI(async(...args)=>{calls.push(args);return null;},()=>{throw Error('unused');});
  await api.projects.projectSettings('project','instructions',null);await api.projects.projectSettings('project','instructions',null,'note');await api.projects.compareVersions('project','before','after');
  assert.deepEqual(calls,[['pocket:project-settings','project','instructions',null],['pocket:project-settings','project','instructions',null,'note'],['pocket:versions-compare','project','before','after']]);
  for(const label of ['Project memory','Remember in project','Compare document versions','Swap versions','Added','Removed','Changed','Unchanged'])assert.notEqual(translate('fr',label),label);
});
