import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {createPocketAPI} from '../packages/contracts/pocket-client.ts';

async function fixture(t){
  fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/storage-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();const vault=new PersonalVault(ws);await vault.unlock('Fictional-Storage-Test-42','Fictional-Storage-Test-42');
  const store=new ProjectStore(ws),project=store.createProject('Fictional Storage').projects[0];
  const get=()=>store.list().projects.find(p=>p.id===project.id);
  function add(name,bytes,chat=null,target=project){const dir='temp/browser-full/import/'+randomUUID();ws.createDirectory(dir);const rel=dir+'/'+name;ws.writeProtectedFile(rel,bytes,true);return store.importFiles(target.id,chat,[ws.resolve(rel)],true).projects.find(p=>p.id===target.id).documents.at(-1);}
  return {ws,vault,store,project,get,add};
}
test('project storage imports without attaching, previews raster images and saves a separate encrypted text version',async t=>{
  const {ws,vault,store,project,get,add}=await fixture(t);
  const original=Buffer.from('# Fictional briefing\nReference QUARTZ-71.');
  const doc=add('Brief.md',original);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=','base64');
  const photo=add('Diagram.png',png);
  assert.equal(get().conversations[0].attachmentIds.length,0);
  const preview=await store.storagePreview(project.id,doc.id);assert.equal(preview.kind,'text');assert.equal(preview.text,original.toString());assert.equal(preview.editable,true);
  assert.deepEqual(await store.storagePreview(project.id,photo.id),{kind:'image',dataUrl:'data:image/png;base64,'+png.toString('base64')});
  assert.throws(()=>store.storageAction(project.id,doc.id,{action:'edit',text:'New text',sha256:'0'.repeat(64)}),/changed/);
  const next=store.storageAction(project.id,doc.id,{action:'edit',text:'New version',sha256:preview.sha256});
  const edited=next.projects.find(p=>p.id===project.id).documents.at(-1);assert.notEqual(edited.id,doc.id);assert.match(edited.name,/edited 1/);assert.ok(ws.isEncryptedFile(edited.relativePath));
  assert.deepEqual(ws.readProtectedFile(doc.relativePath,1024),original);assert.equal(ws.readProtectedFile(edited.relativePath,1024).toString(),'New version');
  assert.equal(get().conversations[0].attachmentIds.length,0);
  const malformed=add('Broken.png',Buffer.from('<html>not an image</html>'));
  assert.equal((await store.storagePreview(project.id,malformed.id)).kind,'unavailable');
  const huge=Buffer.from(png);huge.writeUInt32BE(9000,16);const hugeFile=add('Too-large-canvas.png',huge);assert.equal((await store.storagePreview(project.id,hugeFile.id)).kind,'unavailable');
  const other=store.createProject('Other Project').projects.find(p=>p.name==='Other Project');
  await assert.rejects(store.storagePreview(other.id,doc.id));assert.throws(()=>store.storageAction(other.id,doc.id,{action:'trash',confirmed:true}));
  vault.lock();await assert.rejects(store.storagePreview(project.id,doc.id));assert.throws(()=>store.storageAction(project.id,doc.id,{action:'trash',confirmed:true}));
});
test('trash atomically detaches, restores, then permanently deletes only explicitly confirmed project files',async t=>{
  const {ws,vault,store,project,get,add}=await fixture(t),chat=project.conversations[0];
  const original=add('Notes.txt',Buffer.from('Fictional notes'),chat.id);
  const keep=add('Keep.txt',Buffer.from('Keep this'),chat.id);
  assert.throws(()=>store.storageAction(project.id,original.id,{action:'trash',confirmed:false}));
  assert.throws(()=>store.storageAction(project.id,original.id,{action:'purge',confirmed:true}));
  store.storageAction(project.id,original.id,{action:'trash',confirmed:true});
  assert.equal(get().documents.length,1);assert.deepEqual(get().conversations[0].attachmentIds,[keep.id]);assert.equal(get().trashedFiles[0].file.id,original.id);assert.ok(ws.isEncryptedFile(original.relativePath));
  await assert.rejects(store.storagePreview(project.id,original.id));assert.throws(()=>store.attachExisting(chat.id,original.id));
  const reopened=new ProjectStore(ws);reopened.storageAction(project.id,original.id,{action:'restore',confirmed:true});
  assert.ok(get().conversations[0].attachmentIds.includes(original.id));assert.equal(get().trashedFiles.length,0);
  store.storageAction(project.id,original.id,{action:'trash',confirmed:true});
  assert.throws(()=>store.storageAction(project.id,original.id,{action:'purge',confirmed:false}));
  store.storageAction(project.id,original.id,{action:'purge',confirmed:true});
  assert.equal(get().trashedFiles.length,0);assert.equal(fs.existsSync(ws.resolve(original.relativePath,true)),false);assert.ok(ws.isEncryptedFile(keep.relativePath));
  store.approveTemplate(project.id,keep.id,'general-template');assert.throws(()=>store.storageAction(project.id,keep.id,{action:'trash',confirmed:true}),/approved template/);
  vault.lock();
});
test('shared client uses explicit project and file IDs for storage actions and no conversation for project-level import',async()=>{
  const calls=[];const api=createPocketAPI(async(...args)=>{calls.push(args);return {};},()=>{throw Error('Unexpected file path');});
  await api.projects.importFiles('P',null);await api.projects.storagePreview('P','F');await api.projects.storageAction('P','F',{action:'trash',confirmed:true});
  assert.deepEqual(calls,[['pocket:projects-import','P',null],['pocket:storage-preview','P','F'],['pocket:storage-action','P','F',{action:'trash',confirmed:true}]]);
});
