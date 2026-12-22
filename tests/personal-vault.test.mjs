import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace,PERSONAL_ACCESS_RECORD} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';
import {generateExcelReport} from '../packages/domain/report-formats.ts';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {PDFDocument} from 'pdf-lib';

function fixture(t){fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/vault-controlled-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));const ws=new Workspace(root);ws.initialize();return ws;}
const password='Fictional-Vault-Password-42';

test('first password setup migrates existing chats, source documents, generated files and archived projects into authenticated encryption',async t=>{
  const ws=fixture(t),oldStore=new ProjectStore(ws),project=oldStore.createProject('Fictional Privacy').projects[0],chat=project.conversations[0];
  oldStore.addMessage(chat.id,'Fictional distinctive private phrase');
  const source=path.join(ws.root,'Fictional Word.docx'),sourceBytes=Buffer.from(generateWordDraft('Private fictional investment 42'));fs.writeFileSync(source,sourceBytes);
  const imported=oldStore.importFiles(project.id,chat.id,[source]).projects[0].documents[0];
  const context=oldStore.conversationContext(chat.id,'send',1024);oldStore.saveGeneratedResponse(chat.id,context.anchor,null,'Fictional answer 42','ollama','models/test.gguf');
  const generated=oldStore.saveWordDraft(chat.id,oldStore.list().projects[0].conversations[0].messages.at(-1).id).projects[0].generatedDocuments[0];
  const generatedBytes=fs.readFileSync(ws.resolve(generated.relativePath));
  const archived=oldStore.createProject('Old fictional project').projects.find(p=>p.name==='Old fictional project');oldStore.addMessage(archived.conversations[0].id,'Archived fictional private note');oldStore.deleteProject(archived.id);
  const main=oldStore.createConversation(null).conversations[0];oldStore.addMessage(main.id,'Fictional standalone secret');
  const vault=new PersonalVault(ws);assert.equal(vault.setupRequired(),true);await assert.rejects(()=>vault.unlock(password,'different password'),/match/);
  await vault.unlock(password,password);assert.equal(vault.setupRequired(),false);
  for(const relative of [project.folder+'/Conversations/project.json',imported.relativePath,generated.relativePath,'workspace/conversations.json']){assert.equal(ws.isEncryptedFile(relative),true);assert.doesNotMatch(fs.readFileSync(ws.resolve(relative)).toString('utf8'),/Fictional distinctive private phrase|Fictional standalone secret/);}
  assert.deepEqual(ws.readProtectedFile(imported.relativePath,32*1024**2),sourceBytes);assert.deepEqual(ws.readProtectedFile(generated.relativePath,32*1024**2),generatedBytes);
  assert.equal(oldStore.list().projects[0].conversations[0].messages[0].text,'Fictional distinctive private phrase');
  assert.doesNotMatch(fs.readFileSync(ws.resolve(PERSONAL_ACCESS_RECORD),'utf8'),new RegExp(password));
  assert.throws(()=>oldStore.exportProjectFile(project.id,generated.id,false),/approval/);const exported=oldStore.exportProjectFile(project.id,generated.id,true);assert.deepEqual(fs.readFileSync(ws.resolve(exported)),generatedBytes);
  vault.lock();assert.throws(()=>oldStore.list(),/Unlock/);assert.throws(()=>ws.readProtectedFile(imported.relativePath,32*1024**2),/Unlock/);
  const reopened=new Workspace(ws.root),wrong=new PersonalVault(reopened);await assert.rejects(()=>wrong.unlock('Fictional-Wrong-Password'),/Incorrect/);await assert.rejects(()=>wrong.unlock(password),/Wait/);
  const fresh=new PersonalVault(reopened);await fresh.unlock(password);assert.equal(new ProjectStore(reopened).list().conversations[0].messages[0].text,'Fictional standalone secret');
  const archives=fs.readdirSync(reopened.resolve('backups/deleted-projects'));const archive='backups/deleted-projects/'+archives[0];fs.renameSync(reopened.resolve(archive),reopened.resolve(archived.folder,true));assert.equal(new ProjectStore(reopened).list().projects.find(p=>p.id===archived.id).conversations[0].messages[0].text,'Archived fictional private note');
  fresh.lock();
});

test('encrypted report generation, import staging, correct plaintext export and authenticated tamper rejection',async t=>{
  const ws=fixture(t);const vault=new PersonalVault(ws);await vault.unlock(password,password);const worker=path.join(ws.root,'worker');await buildDocumentWorker(worker);const parser=createDocumentParser(path.join(worker,'document-worker.cjs'));t.after(()=>parser.shutdown());const store=new ProjectStore(ws,parser);
  const p=store.createProject('Encrypted investment').projects[0],chat=p.conversations[0];const original=Buffer.from(generateExcelReport([{name:'Investments',rows:[['Year','Amount'],[2022,42],[2023,99]]}]));const stagingDir='temp/browser-full/import/'+randomUUID();ws.createDirectory(stagingDir);const staging=stagingDir+'/fictional.xlsx';ws.writeProtectedFile(staging,original,true);assert.equal(ws.isEncryptedFile(staging),true);
  const imported=store.importFiles(p.id,chat.id,[ws.resolve(staging)],true).projects[0].documents[0];assert.equal(ws.isEncryptedFile(imported.relativePath),true);assert.equal((await store.inspectSpreadsheet(p.id,imported.id)).sheets[0].name,'Investments');
  store.addMessage(chat.id,'Create a fictional source report');const context=store.conversationContext(chat.id,'send',1024);store.saveGeneratedResponse(chat.id,context.anchor,null,'Fictional investment review','ollama','models/test.gguf');const msg=store.list().projects[0].conversations[0].messages.at(-1);
  await store.createReport(chat.id,{format:'xlsx',title:'2022 report',messageId:msg.id,sourceFileId:imported.id,sheet:'Investments',year:2022,dateColumn:0,amountColumn:1});
  await store.createReport(chat.id,{format:'pdf',title:'PDF report',messageId:msg.id,sourceFileId:null,sheet:null,year:null,dateColumn:null,amountColumn:null});const files=store.list().projects[0].generatedDocuments;
  for(const file of files)assert.equal(ws.isEncryptedFile(file.relativePath),true);
  const pdf=files.find(f=>f.name.endsWith('.pdf')),pdfBytes=ws.readProtectedFile(pdf.relativePath,32*1024**2);assert.equal((await PDFDocument.load(pdfBytes)).getPageCount(),1);assert.match(await store.previewGenerated(p.id,pdf.id),/Fictional investment review/);
  const ciphertext=fs.readFileSync(ws.resolve(pdf.relativePath));ciphertext[ciphertext.length-1]^=1;fs.writeFileSync(ws.resolve(pdf.relativePath),ciphertext);assert.throws(()=>ws.readProtectedFile(pdf.relativePath,32*1024**2),/authentication failed/);vault.lock();
});

test('interrupted migration is resumed with the same password and swapped encrypted files are rejected',async t=>{
  const ws=fixture(t);const store=new ProjectStore(ws);const a=store.createProject('Fictional A').projects[0],b=store.createProject('Fictional B').projects.find(item=>item.name==='Fictional B');const original=ws.migrateProtectedFile.bind(ws);let count=0;ws.migrateProtectedFile=(...args)=>{if(++count===2)throw new Error('Synthetic interruption');original(...args);};
  let vault=new PersonalVault(ws);await assert.rejects(()=>vault.unlock(password,password),/Synthetic interruption/);assert.equal(JSON.parse(fs.readFileSync(ws.resolve(PERSONAL_ACCESS_RECORD),'utf8')).state,'migrating');
  const reopened=new Workspace(ws.root);vault=new PersonalVault(reopened);await vault.unlock(password);assert.equal(JSON.parse(fs.readFileSync(reopened.resolve(PERSONAL_ACCESS_RECORD),'utf8')).state,'ready');
  const first=a.folder+'/Conversations/project.json',second=b.folder+'/Conversations/project.json';fs.copyFileSync(reopened.resolve(first),reopened.resolve(second));assert.throws(()=>new ProjectStore(reopened).list(),/authentication failed/);vault.lock();
});
