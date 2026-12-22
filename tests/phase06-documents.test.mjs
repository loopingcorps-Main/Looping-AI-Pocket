import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';
import {pdfFixture as pdf,officeArchive as archive,workbookFixture as workbook} from './fixtures/phase06-documents.mjs';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';

let root,parse;
before(async()=>{
  fs.mkdirSync('test-output',{recursive:true});root=fs.mkdtempSync(path.resolve('test-output/phase06-controlled-'));
  const worker=path.join(root,'document-worker.cjs');
  await buildDocumentWorker(root);
  parse=createDocumentParser(worker);
});
after(()=>{if(root)fs.rmSync(root,{recursive:true,force:true});});

function workspace(profile='personal'){
  const folder=fs.mkdtempSync(path.join(root,'workspace-'));
  fs.writeFileSync(path.join(folder,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const ws=new Workspace(folder);ws.initialize();return ws;
}
test('actual PDF text layer extraction and page locator',async()=>{
  const result=await parse(pdf(),'pdf');assert.match(result.excerpts[0].text,/Cedar invoice total 42/);assert.equal(result.excerpts[0].locator,'Page 1');
  await assert.rejects(parse(Buffer.from('invalid PDF'),'pdf'));
});
test('actual DOCX round-trip and XLSX extraction with cell references and cached formula values',async()=>{
  const word=await parse(Buffer.from(generateWordDraft('Fictional <Cedar> & tomatoes\nAmount 42')),'docx');
  assert.equal(word.excerpts[0].text,'Fictional <Cedar> & tomatoes');assert.equal(word.excerpts[1].locator,'Paragraph 2');
  const sheet=await parse(workbook(),'xlsx');assert.deepEqual(sheet.excerpts.map(item=>[item.locator,item.text]),[['Budget!A1','Cedar'],['Budget!B1','42'],['Budget!C1','Cached formula value: 99'],['Budget!D1','Tomatoes']]);
});
test('malicious XML DTD, path traversal, embedded executable content and expansion limit are rejected',async()=>{
  for(const parts of [
    {'word/document.xml':'<!DOCTYPE x [<!ENTITY external SYSTEM "file:///C:/private.txt">]><x>&external;</x>'},
    {'../private.txt':'bad','word/document.xml':'<x/>'},
    {'word/vbaProject.bin':'macro','word/document.xml':'<x/>'},
    {'word/document.xml':'<x>'+('a'.repeat(9*1024*1024))+'</x>'}
  ])await assert.rejects(parse(archive(parts),'docx'));
});
test('document worker rejects concurrent parsing and terminates on shutdown',async()=>{
  const worker=createDocumentParser(path.join(root,'document-worker.cjs'));
  const pending=worker(pdf(),'pdf');
  const cancellation=assert.rejects(pending,/cancelled during shutdown/);
  await assert.rejects(worker(pdf(),'pdf'),/Another document/);
  await worker.shutdown();await cancellation;
  await assert.rejects(worker(pdf(),'pdf'),/closing/);
});
test('project attachment isolation, source hash, real context and generated Word report',async()=>{
  const ws=workspace(),store=new ProjectStore(ws,parse);
  const project=store.createProject('Cedar',null).projects[0],chat=project.conversations[0];
  const second=store.createProject('Separate',null).projects.find(p=>p.name==='Separate');
  const inputs=[['invoice.pdf',pdf()],['notes.docx',Buffer.from(generateWordDraft('Cedar grew tomatoes'))],['budget.xlsx',workbook()]];
  const paths=inputs.map(([name,bytes])=>{const file=path.join(root,name);fs.writeFileSync(file,bytes);return file;});
  store.importFiles(project.id,chat.id,paths);
  const secret=path.join(root,'secret.docx');fs.writeFileSync(secret,generateWordDraft('PRIVATE OTHER PROJECT'));store.importFiles(second.id,second.conversations[0].id,[secret]);
  const inspected=await store.inspectDocuments(chat.id);const message=inspected.projects.find(p=>p.id===project.id).conversations[0].messages.at(-1);
  assert.ok(message.sources.some(s=>s.fileName==='invoice.pdf'&&s.sha256===createHash('sha256').update(pdf()).digest('hex')));
  assert.ok(message.sources.some(s=>s.locator==='Budget!B1'));
  assert.ok(!JSON.stringify(message).includes('PRIVATE OTHER PROJECT'));
  store.addMessage(chat.id,'What is the Cedar invoice total?');
  const extracted=await store.attachmentSources(chat.id,'Cedar invoice total');
  const context=store.conversationContext(chat.id,'send',4096,extracted);
  assert.match(JSON.stringify(context.messages),/Cedar invoice total 42/);assert.ok(context.sources.length);assert.ok(!JSON.stringify(context).includes('PRIVATE OTHER PROJECT'));
  const exact=await store.attachmentSources(chat.id,'Budget B1 value');
  assert.ok(exact.sources.some(source=>source.locator==='Budget!B1'&&source.text==='42'));
  assert.ok(!exact.sources.some(source=>source.locator==='Budget!C1'));
  const saved=store.saveWordDraft(chat.id,message.id).projects.find(p=>p.id===project.id).generatedDocuments[0];
  assert.ok(saved.relativePath.startsWith(project.folder+'/Generated/'));assert.match(saved.name,/\.docx$/);
  const preview=await store.previewGenerated(project.id,saved.id);assert.match(preview,/Cedar invoice total 42/);assert.match(preview,/SHA-256/);
  const cited=context.sources.find(source=>source.fileName==='invoice.pdf');
  const answer=store.saveGeneratedResponse(chat.id,context.anchor,null,`The total is 42 [${cited.label}]. Unknown reference [S999].`,'ollama','models/fixture.gguf',context.sources,context.documentWarnings).projects.find(p=>p.id===project.id).conversations[0].messages.at(-1);
  const draft=store.saveWordDraft(chat.id,answer.id).projects.find(p=>p.id===project.id).generatedDocuments.at(-1);
  const draftText=await store.previewGenerated(project.id,draft.id);
  assert.match(draftText,/Unresolved model references.*S999/);assert.match(draftText,/Cedar invoice total 42/);
  assert.throws(()=>store.saveWordDraft(second.conversations[0].id,message.id));
  await assert.rejects(new ProjectStore(workspace('institutional'),parse).inspectDocuments(chat.id),/Institutional/);
  const managed=store.list().projects.find(p=>p.id===project.id).documents.find(file=>file.name==='invoice.pdf');
  const managedPath=ws.resolve(managed.relativePath);fs.unlinkSync(managedPath);fs.linkSync(paths[0],managedPath);
  await assert.rejects(store.inspectDocuments(chat.id),/outside the authorized workspace|changed or is unavailable/);
});
