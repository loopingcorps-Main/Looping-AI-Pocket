import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {deriveDocumentLinks} from '../packages/domain/project-links.ts';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {pdfFixture,workbookFixture} from './fixtures/phase06-documents.mjs';
import {generateWordDraft} from '../packages/domain/document-formats.ts';

test('filename link requires a literal filename boundary; shared reference must occur in multiple documents',()=>{
  const known=[{id:'a',name:'Notes.md'},{id:'b',name:'Invoice.pdf'},{id:'c',name:'Other.txt'}];
  const make=(i,text)=>({...known[i],sha256:'a'.repeat(64),excerpts:[{locator:'Line 1',text}]});
  let result=deriveDocumentLinks([make(0,'NotInvoice.pdf Invoice.pdf.bak SHA-256 CASE-2027-001'),make(2,'SHA-256 CASE-2027-001')],known);
  assert.equal(result.links.length,1);assert.equal(result.links[0].value,'CASE-2027-001');assert.equal(result.links[0].evidence.length,2);
  result=deriveDocumentLinks([make(0,'See Invoice.pdf.')],known);assert.equal(result.links.length,1);assert.equal(result.links[0].kind,'filename');assert.equal(result.links[0].to,'b');
});
test('common reference code found in too many documents does not generate a misleading clique',()=>{
  const files=Array.from({length:9},(_,i)=>({id:String(i),name:'File'+i+'.txt',sha256:'a'.repeat(64),excerpts:[{text:'CASE-999',locator:'Line 1'}]}));
  assert.deepEqual(deriveDocumentLinks(files,files),{links:[],limited:true});
});
test('encrypted project map reads real Markdown, PDF, Word and Excel offline without changing attachments',async t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('test-output/map-controlled-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();const vault=new PersonalVault(ws);await vault.unlock('Fictional-Map-Test-42','Fictional-Map-Test-42');
  const worker=path.join(root,'document-worker.cjs');await buildDocumentWorker(root);const parse=createDocumentParser(worker);
  const store=new ProjectStore(ws,parse);
  const project=store.createProject('Fictional Map').projects[0],chat=project.conversations[0];
  function upload(p,name,bytes){const dir='temp/browser-full/import/'+randomUUID();ws.createDirectory(dir);const rel=dir+'/'+name;ws.writeProtectedFile(rel,bytes,true);return store.importFiles(p.id,p.conversations[0].id,[ws.resolve(rel)],true).projects.find(q=>q.id===p.id).documents.at(-1);}
  const notes=Buffer.from('# Notes\nPlease see Invoice.pdf, Budget.xlsx and Diagram.png. Reference CASE-2027-001.\n');
  const a=upload(project,'Notes.md',notes);
  const pdf=upload(project,'Invoice.pdf',pdfFixture());
  const word=upload(project,'Letter.docx',Buffer.from(generateWordDraft('Reference CASE-2027-001. See Notes.md.')));
  const sheet=upload(project,'Budget.xlsx',workbookFixture());
  const image=upload(project,'Diagram.png',Buffer.from([137,80,78,71,13,10,26,10]));
  upload(project,'Unreadable.md',Buffer.from([255,0,255]));
  const other=store.createProject('Other Project').projects.find(p=>p.name==='Other Project');const foreign=upload(other,'Other.txt',Buffer.from('CASE-2027-001 FOREIGN-SECRET-123'));
  const attachments=store.list().projects.find(p=>p.id===project.id).conversations.find(c=>c.id===chat.id).attachmentIds;
  const map=await store.analyseDocumentLinks(project.id);
  assert.equal(map.projectId,project.id);assert.equal(map.fileIds.length,6);
  assert.ok([a,pdf,word,sheet].every(f=>map.analysedFileIds.includes(f.id)));
  assert.ok(!map.analysedFileIds.includes(image.id));
  assert.ok(!JSON.stringify(map).includes(foreign.id));assert.ok(!JSON.stringify(map).includes('FOREIGN-SECRET-123'));
  assert.ok(map.links.some(l=>l.kind==='filename'&&l.from===a.id&&l.to===pdf.id&&l.evidence[0].sha256===createHash('sha256').update(notes).digest('hex')&&l.evidence[0].locator==='Line 2'));
  assert.ok(map.links.some(l=>l.kind==='filename'&&l.to===image.id));
  assert.ok(map.links.some(l=>l.kind==='identifier'&&l.value==='CASE-2027-001'&&l.evidence.some(e=>e.fileId===word.id&&e.locator==='Paragraph 1')));
  assert.ok(map.limited);assert.ok(map.warnings.some(w=>w.startsWith('Unreadable.md:')));
  assert.deepEqual(store.list().projects.find(p=>p.id===project.id).conversations.find(c=>c.id===chat.id).attachmentIds,attachments);
  assert.ok(!store.isDocumentLinkScanBusy());await parse.shutdown();vault.lock();
  await assert.rejects(store.analyseDocumentLinks(project.id));
});
