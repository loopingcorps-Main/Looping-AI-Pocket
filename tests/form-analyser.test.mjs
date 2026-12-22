import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {compareForms,explicitFormFields,presentFormCheck} from '../packages/domain/form-review.ts';
import {translate} from '../packages/contracts/localization.ts';

const src=(name,text)=>({name,text});
const reference=src('reference.txt','[Applicant]\nName:\nAddress:\nReference number:\n');
const completed=src('completed.txt','[Applicant]\nName: Mars Gardener\nAddress:\nReference number: 123\n');
const supporting=src('support.txt','[Applicant]\nName: Mars Gardener\nReference number: 124\n');
const checklist=src('checklist.txt','Required document: support.txt\nRequired document: evidence.pdf\n');
test('explicit form evidence distinguishes a blank address from a populated reference and flags contradictory AI claims',()=>{
  const excerpts=[{label:'S1',fileId:'completed',text:'Paragraph 1: Applicant name: Cedar.\nParagraph 2: Address: [blank].\nParagraph 3: Reference number: 42.'},{label:'S2',fileId:'reference',text:'Paragraph 1: Applicant name: required.\nParagraph 2: Address: required.\nParagraph 3: Reference number: required.'}];
  const fields=explicitFormFields(excerpts,'completed');assert.deepEqual(fields.map(field=>[field.name,field.blank]),[['Applicant name',false],['Address',true],['Reference number',false]]);
  const result=presentFormCheck('Address missing.\nReference number is missing. [S1]',fields,'en');
  assert.match(result.text,/Reference number: 42\. \[S1\]/);assert.match(result.text,/Address: blank field \[S1\]/);assert.match(result.text,/AI statement requiring review: Reference number is missing/);assert.match(result.warnings.join(' '),/Reference number/);
  const correct=presentFormCheck('The address is missing. The reference number is present with value 42.',fields,'en');
  assert.deepEqual(correct.warnings,[]);assert.doesNotMatch(correct.text,/AI statement requiring review/);
});
function fixture(t,profile='personal'){
  const parent=fs.mkdtempSync(path.resolve('test-output/form-controlled-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,'pocket');fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const workspace=new Workspace(root);workspace.initialize();
  return {parent,root,store:new ProjectStore(workspace)};
}
function seed(store,parent){
  const project=store.createProject('Fictional form review').projects[0],chat=project.conversations[0];
  const inputs=[reference,completed,supporting,checklist];
  for(const input of inputs)fs.writeFileSync(path.join(parent,input.name),input.text);
  const next=store.importFiles(project.id,chat.id,inputs.map(input=>path.join(parent,input.name))).projects[0];
  const [ref,form,support,list]=next.documents;
  const selection={referenceId:ref.id,completedId:form.id,checklistId:list.id,supportingIds:[support.id]};
  return {project:next,chat,selection,ref,form,support,list};
}
test('structured TXT comparison derives real field, section, inconsistency and checklist counts',()=>{
  const result=compareForms(reference,completed,checklist,[supporting],[]);
  assert.equal(result.completedFields,2);assert.equal(result.missingFields,1);assert.equal(result.incompleteSections,1);
  assert.equal(result.potentialInconsistencies,1);assert.equal(result.missingSupportingDocuments,1);
  assert.deepEqual(result.findings.find(f=>f.kind==='missing').sources,['reference.txt:3','completed.txt:3']);
  assert.deepEqual(result.findings.find(f=>f.kind==='inconsistency').sources,['completed.txt:4','support.txt:3']);
  assert.deepEqual(result.findings.find(f=>f.kind==='missing-support').sources,['checklist.txt:2']);
});
test('CSV accepts two-column field,value with quoted comma and refuses unsupported malformed data',()=>{
  const result=compareForms(src('blank.csv','field,value\nName,\nAddress,'),src('filled.csv','field,value\nName,"Mars, Today"\nAddress,'),null,[],[]);
  assert.equal(result.completedFields,1);assert.equal(result.missingFields,1);assert.equal(result.checklistName,null);
  assert.throws(()=>compareForms(src('blank.csv','foo,bar\nName,'),completed,null,[],[]),/header/);
  assert.throws(()=>compareForms(src('blank.txt','Name:\nName:'),completed,null,[],[]),/Duplicate/);
  assert.throws(()=>compareForms(src('blank.pdf','Name:'),completed,null,[],[]),/TXT and CSV/);
});
test('filename-only supporting document is declared separately and satisfies explicit checklist without reading content',()=>{
  const result=compareForms(reference,completed,checklist,[supporting],['evidence.pdf']);
  assert.equal(result.missingSupportingDocuments,0);assert.deepEqual(result.unparsedSupportingFiles,['evidence.pdf']);
});
test('form analyser requires approved integrity-pinned references and persists actual result and editable draft',t=>{
  const {parent,root,store}=fixture(t);const {project,chat,selection,ref,form,list}=seed(store,parent);
  assert.throws(()=>store.analyseForm(chat.id,selection),/approval/);
  store.approveTemplate(project.id,ref.id,'reference-form');assert.throws(()=>store.analyseForm(chat.id,selection),/approval/);
  store.approveTemplate(project.id,list.id,'checklist');
  const analyzed=store.analyseForm(chat.id,selection).projects[0];
  const message=analyzed.conversations[0].messages[0];
  assert.equal(message.role,'tool');assert.equal(message.formReview.completedFields,2);
  assert.equal(message.formReview.missingFields,1);assert.equal(message.formReview.missingSupportingDocuments,1);
  const digest=createHash('sha256').update(reference.text).digest('hex');assert.equal(analyzed.approvedTemplates[0].sha256,digest);
  const saved=store.saveFormReview(chat.id,message.id,'Fictional editable review with human approval pending.').projects[0];
  assert.equal(saved.generatedDocuments.length,1);assert.match(store.previewGenerated(project.id,saved.generatedDocuments[0].id),/human approval pending/);
  const savedAgain=store.saveFormReview(chat.id,message.id,'Second draft').projects[0];assert.equal(savedAgain.generatedDocuments.length,2);
  assert.notEqual(savedAgain.generatedDocuments[0].relativePath,savedAgain.generatedDocuments[1].relativePath);
  assert.equal(fs.readFileSync(path.join(root,form.relativePath),'utf8'),completed.text);
  assert.equal(fs.readFileSync(path.join(parent,reference.name),'utf8'),reference.text);
  const reopened=new ProjectStore(new Workspace(root)).list().projects[0];assert.equal(reopened.conversations[0].messages[0].formReview.potentialInconsistencies,1);
  const copy=store.createProject('New folder',chat.id).projects.find(item=>item.name==='New folder');
  assert.equal(copy.conversations[0].messages.length,0);
});
test('changed approved template, cross-project review, unknown output and malformed selection fail closed',t=>{
  const {parent,root,store}=fixture(t);const {project,chat,selection,ref,list}=seed(store,parent);
  store.approveTemplate(project.id,ref.id,'reference-form');store.approveTemplate(project.id,list.id,'checklist');
  assert.throws(()=>store.analyseForm(chat.id,{...selection,completedId:ref.id}),/different file/);
  const unrelated=store.createProject('Other').projects.find(item=>item.name==='Other');
  assert.throws(()=>store.analyseForm(unrelated.conversations[0].id,selection),/Unknown project document/);
  assert.throws(()=>store.previewGenerated(project.id,'unknown'),/Unknown generated/);
  assert.throws(()=>store.saveFormReview(chat.id,'unknown','text'),/Unknown form review/);
  fs.writeFileSync(path.join(root,ref.relativePath),reference.text.replace('Name','Role'));
  assert.throws(()=>store.analyseForm(chat.id,selection),/approval/);
});
test('institutional templates and form execution remain locked at trusted boundary',t=>{
  const {store}=fixture(t,'institutional');
  assert.throws(()=>store.approveTemplate('project','file','reference-form'),/locked/);
  assert.throws(()=>store.analyseForm('chat',{}),/locked/);
  assert.throws(()=>store.saveFormReview('chat','review','text'),/locked/);
  assert.throws(()=>store.previewGenerated('project','file'),/locked/);
});
test('single assistant and form workflow strings localized',()=>{
  for(const label of ['Existing projects','New project folder','Open folder','Form Analyser','Compare forms','Approved templates','Missing fields','Potential inconsistencies','Save review to project'])assert.notEqual(translate('fr',label),label);
});
