import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {deflateSync,crc32} from 'node:zlib';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {PersonalProfiles} from '../packages/domain/personal-profiles.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {generateWordDraft} from '../packages/domain/document-formats.ts';
import {generateExcelReport} from '../packages/domain/report-formats.ts';
import {createDocumentParser} from '../packages/domain/document-parser.ts';
import {buildDocumentWorker} from '../scripts/build-document-worker.mjs';
import {importManagedOllamaModel} from '../packages/domain/ollama-import.ts';
import {desktopPortableEnvironment} from '../packages/domain/portable-environment.ts';
import {HuggingFaceTransport} from '../packages/domain/hugging-face.ts';
import {GitHubReleaseTransport} from '../packages/domain/update-manager.ts';
import {ModelHub} from '../packages/domain/model-hub.ts';
import {UpdateManager} from '../packages/domain/update-manager.ts';

import {spawnOwnedProcess,stopOwnedProcess} from '../packages/domain/engine-process.ts';
import {evidenceSections} from '../packages/domain/report-review.ts';
import {once} from 'node:events';

function fixture(t){
  fs.mkdirSync('test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('test-output/review-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();return ws;
}
function imageCorrection(){
  // Raster "17", with no accompanying text layer.
  const rows=['0100111','1100001','0100010','0100100','1110100'];
  function chunk(type,bytes){
    const body=Buffer.concat([Buffer.from(type),bytes]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
    head.writeUInt32BE(bytes.length);tail.writeUInt32BE(crc32(body));return Buffer.concat([head,body,tail]);
  }
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(7);ihdr.writeUInt32BE(5,4);ihdr[8]=8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from(rows.flatMap(row=>[0,...[...row].map(bit=>bit==='1'?0:255)])))),chunk('IEND',Buffer.alloc(0))]);
}
async function invoice(mixed){
  const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText('Fictional shipment: 18 cartons.',{x:50,y:700,font,size:12});
  if(mixed){const correction=await pdf.embedPng(imageCorrection());pdf.addPage().drawImage(correction,{x:50,y:600,width:140,height:100});}
  return Buffer.from(await pdf.save());
}
const example='Synthetic-reports-password-891';
for(const mixed of [false,true])test(mixed?'B: image correction stays unverified across protected revisions and all exports':'A: three contradictory sources, review, encrypted reopen and approved DOCX, XLSX and PDF',async t=>{
  const ws=fixture(t),build=path.join(ws.root,'worker');await buildDocumentWorker(build);
  const parser=createDocumentParser(path.join(build,'document-worker.cjs'));t.after(()=>parser.shutdown());
  const vault=new PersonalVault(ws);await vault.unlock(example,example);const profiles=new PersonalProfiles(ws);profiles.prepare();profiles.select(profiles.list()[0].id);
  const store=new ProjectStore(ws,parser),project=store.createProject('Fictional Cedar').projects[0],chat=project.conversations[0];
  const inputs=[['delivery.pdf',await invoice(mixed)]];
  if(!mixed)inputs.push(['packing.docx',generateWordDraft('Cedar: 18 cartons.')],['register.xlsx',generateExcelReport([{name:'Draft',rows:[['Order','Cartons'],['Cedar',16]]}])]);
  const files=inputs.map(([name,data])=>{const file=path.join(ws.root,name);fs.writeFileSync(file,data);return file;});
  store.importFiles(project.id,chat.id,files);
  const draft=(await store.reviewReport(chat.id,{action:'new',fr:mixed})).projects[0].reviewDrafts[0];
  const match=mixed?[/Page 2: unverified/,/Page 1/,/18 cartons/,/Aucun total définitif/]:[/delivery\.pdf/,/Page 1/,/packing\.docx/,/Paragraph 1/,/register\.xlsx/,/Draft!B2/,/Discrepancy.*18.*16/,/Delivery deadline: missing/];
  for(const pattern of match)assert.match(draft.evidence,pattern);
  if(mixed)assert.doesNotMatch(draft.evidence,/17 cartons/);
  const body='# **Checked**\nFictional reviewer edit 675\nDo not approve an unsupported total.';
  const action={action:'save',id:draft.id,revision:1,body};
  await store.reviewReport(chat.id,action);
  await assert.rejects(store.reviewReport(chat.id,action),/changed/);
  const record=project.folder+'/Conversations/project.json';
  assert.ok(ws.isEncryptedFile(record));assert.equal(fs.readFileSync(ws.resolve(record)).includes(Buffer.from(body)),false);
  vault.lock();assert.throws(()=>store.list(),/Unlock/);await vault.unlock(example);profiles.prepare();profiles.select(profiles.preferredProfile());
  const reopened=new ProjectStore(ws,parser),saved=reopened.list().projects[0].reviewDrafts[0];assert.equal(saved.body,body);assert.equal(saved.evidence,draft.evidence);
  for(const format of ['docx','xlsx','pdf']){
    const approved={action:'approve',id:draft.id,revision:2,format,approved:true};
    await assert.rejects(reopened.reviewReport(chat.id,{...approved,approved:false}),/approval/);
    const savedFile=(await reopened.reviewReport(chat.id,approved)).projects[0].generatedDocuments.at(-1);
    assert.ok(ws.isEncryptedFile(savedFile.relativePath));
    const copy=(await reopened.reviewReport(chat.id,{action:'new',fr:mixed,fromFile:savedFile.id})).projects[0].reviewDrafts.at(-1);
    assert.equal(copy.body,body);assert.equal(copy.evidence,saved.evidence);assert.notEqual(copy.id,draft.id);
    assert.throws(()=>reopened.exportProjectFile(project.id,savedFile.id,false),/approval/);
    const output=reopened.exportProjectFile(project.id,savedFile.id,true);
    const file=path.isAbsolute(output)?output:ws.resolve(output);
    const extracted=await parser(fs.readFileSync(file),format);
    const text=extracted.excerpts.map(e=>e.text).join(' ').replace(/\s+/g,' ');
    assert.ok(text.includes('Fictional reviewer edit 675'),format);
    assert.ok(text.includes('# **Checked**'),format);
    for(const pattern of match)assert.match(text,pattern);
    assert.equal(parser.isBusy(),false);
  }
  await parser.shutdown();assert.equal(parser.isClosed(),true);vault.lock();
});
test('default Personal model and software managers cannot enable online access after reconnect',async t=>{
  const ws=fixture(t),hub=new ModelHub(ws,()=>{throw Error('unexpected hardware query');},()=> 'automatic');
  const updates=new UpdateManager(ws,'0.5.3',{platform:'win32-browser',arch:'x64',profile:'personal',dataSchema:1});
  assert.throws(()=>hub.authorizeOnline(),/offline/);assert.throws(()=>updates.authorizeOnline(),/offline/);
  await assert.rejects(hub.search('fictional'),/Authorize/);await assert.rejects(updates.check(),/authorization/);
});

test('interrupted encrypted write preserves committed data and missing storage fails closed',async t=>{
  const ws=fixture(t),vault=new PersonalVault(ws);await vault.unlock(example,example);
  const file='workspace/fictional.json';
  ws.writeProtectedFile(file,Buffer.from('original'));
  const target=ws.resolve(file),original=fs.renameSync;
  const fail=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===target)throw Object.assign(new Error('Interrupted rename'),{code:'EIO'});
    return original(from,to);
  });
  try{assert.throws(()=>ws.writeProtectedFile(file,Buffer.from('lost')),/Interrupted rename/);}finally{fail.mock.restore();}
  assert.deepEqual(fs.readdirSync(path.dirname(target)).filter(name=>name.startsWith('fictional.')),['fictional.json']);
  const marker=ws.resolve('pocket.manifest.json');
  fs.renameSync(marker,marker+'.held');
  try{assert.throws(()=>ws.writeProtectedFile(file,Buffer.from('replacement')));}finally{fs.renameSync(marker+'.held',marker);}
  assert.equal(ws.readProtectedFile(file,128).toString(),'original');
  ws.writeProtectedFile(file,Buffer.from('recovered'));assert.equal(ws.readProtectedFile(file,128).toString(),'recovered');vault.lock();
});
test('owned live child signals readiness and drains before returning',{timeout:15000},async t=>{
  const ws=fixture(t);let closed=0;
  const record=spawnOwnedProcess(process.execPath,['-e',"setInterval(()=>{},10000);process.stdout.write('ready')"],ws.root,{SystemRoot:process.env.SystemRoot,TMP:ws.root,TEMP:ws.root,HOME:ws.root},()=>closed++);
  try{
    const [message]=await Promise.race([once(record.child.stdout,'data'),record.closed.then(()=>{throw Error('Premature exit');})]);
    assert.equal(message.toString(),'ready');assert.equal(record.done,false);
  }finally{await stopOwnedProcess(record);}
  assert.equal(record.done,true);assert.equal(closed,1);assert.equal(record.child.stdout.destroyed,true);
});

test('labeled quantities and dated delivery are checked independently across documents',()=>{
  const docs=['18 cartons','18 cartons','Cartons','16','Delivery deadline: 2027-05-01'].map((text,index)=>({label:'S'+index,fileId:String(Math.min(2,index)),fileName:'fictional'+index,locator:['Page 1','Paragraph 1','Draft!B1','Draft!B2','Draft!C2'][index],text,sha256:'a'.repeat(64)}));
  const result=evidenceSections(docs,[],false);
  assert.match(result.evidence,/18 .*16 /);assert.doesNotMatch(result.evidence,/missing or unverified/);
});

test('portable process paths and offline production clients fail closed with a connected host',async t=>{
  const ws=fixture(t);
  const env=desktopPortableEnvironment(ws,{NODE_COMPILE_CACHE:'host',SSLKEYLOGFILE:'host',TEMP:'host',CHROME_LOG_FILE:'host',NODE_V8_COVERAGE:'host',CHROME_USER_DATA_DIR:'host'});
  for(const key of ['TEMP','TMP','TMPDIR','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_DATA_HOME','XDG_STATE_HOME','CUDA_CACHE_PATH'])assert.ok(env[key].startsWith(ws.root+path.sep));
  for(const key of ['NODE_COMPILE_CACHE','SSLKEYLOGFILE','CHROME_LOG_FILE','NODE_V8_COVERAGE','CHROME_USER_DATA_DIR'])assert.equal(env[key],undefined);
  const attempt=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network request');});
  const controller=new AbortController();
  await assert.rejects(new HuggingFaceTransport().search('synthetic',controller.signal),/Offline/);
  await assert.rejects(new GitHubReleaseTransport().releases(controller.signal),/Offline/);
  assert.equal(attempt.mock.callCount(),0);
});

test('bounded PDF coverage names unreadable and out-of-budget pages individually',async t=>{
  const ws=fixture(t),build=path.join(ws.root,'worker');await buildDocumentWorker(build);
  const parser=createDocumentParser(path.join(build,'document-worker.cjs'));t.after(()=>parser.shutdown());
  const pdf=await PDFDocument.create();pdf.addPage().drawText('Synthetic first page.');
  for(let i=2;i<=122;i++)pdf.addPage();
  const report=await parser(Buffer.from(await pdf.save()),'pdf');
  assert.ok(report.truncated);
  for(let i=2;i<=122;i++)assert.ok(report.warnings.some(w=>w.startsWith('Page '+i+': ')),'missing page '+i);
  assert.equal(report.warnings.some(w=>w.startsWith('Page 1: ')),false);
});
test('offline review requires an unlocked Personal vault and a project conversation',async t=>{
  const ws=fixture(t),store=new ProjectStore(ws);
  const project=store.createProject('Fictional Fir').projects[0];
  await assert.rejects(store.reviewReport(project.conversations[0].id,{action:'new',fr:false}),/Unlock/);
  assert.equal(store.list().projects[0].reviewDrafts,undefined);
});

test('missing and malformed managed GGUF stop before any local registration request',async t=>{
  const ws=fixture(t),dir='models/hub-'+'4'.repeat(32),file=dir+'/model.gguf';
  const offline=new Proxy({},{get(){assert.fail('unexpected registration');}});
  const load=()=>importManagedOllamaModel(ws,file,'e'.repeat(64),offline,new AbortController().signal);
  await assert.rejects(load(),/missing from USB/);
  ws.createDirectory(dir);fs.writeFileSync(ws.resolve(file,true),Buffer.alloc(512));
  await assert.rejects(load(),/GGUF/i);
  assert.equal(fs.statSync(ws.resolve(file)).size,512);
});
