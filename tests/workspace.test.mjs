import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace, discoverWorkspace, resolveRelative, MIN_FREE_BYTES, REQUIRED_DIRECTORIES} from '../packages/domain/workspace.ts';
import {defaults, loadConfig, saveConfig, validate} from '../packages/domain/config.ts';
const base=path.resolve('test-output');
fs.mkdirSync(base,{recursive:true});
function fixture(t) {
  const root=fs.mkdtempSync(path.join(base,'Pocket é space '));
  const id=randomUUID();
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:id}));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return {root,id};
}
test('workspace discovery from nested application, Unicode and spaces',t=>{
  const {root,id}=fixture(t); const nested=path.join(root,'applications','windows x64');fs.mkdirSync(nested,{recursive:true});
  assert.equal(discoverWorkspace(nested),root);assert.equal(new Workspace(root).id,id);
});
test('relative and traversal policy',t=>{
  const {root}=fixture(t); assert.equal(resolveRelative(root,'models/example.gguf'),path.join(root,'models','example.gguf'));
  for(const relative of ['../x','models/../x','/tmp','C:/file','foo\\bar','models/CON','a//b','a.','a:stream']) assert.throws(()=>resolveRelative(root,relative));
});
test('relocation preserves manifest and relative settings',t=>{
  const {root,id}=fixture(t);const a=new Workspace(root);a.initialize();saveConfig(a,{...defaults(),setupComplete:true,theme:'light'});
  const moved=root+' relocated';fs.renameSync(root,moved);t.after(()=>fs.rmSync(moved,{recursive:true,force:true}));
  assert.throws(()=>a.assertPresent()); const b=new Workspace(moved);assert.equal(b.id,id);assert.equal(loadConfig(b).preferences.theme,'light');
});
test('initialization and integrity',t=>{
  const {root}=fixture(t);const w=new Workspace(root);assert.equal(w.integrity(),false);w.initialize();assert.equal(w.integrity(),true);
  for(const folder of REQUIRED_DIRECTORIES) assert.ok(fs.statSync(path.join(root,folder)).isDirectory());
});
test('insufficient space rejects before writing',t=>{
  const {root}=fixture(t);const w=new Workspace(root);assert.throws(()=>w.validateStorage(MIN_FREE_BYTES,()=>0),/Insufficient/);
  assert.deepEqual(fs.readdirSync(root),['pocket.manifest.json']);
});
test('path obstruction prevents directory initialization',t=>{
  const {root}=fixture(t);fs.writeFileSync(path.join(root,'runtime'),'file');assert.throws(()=>new Workspace(root).initialize(),/Expected directory/);
});
test('corrupted primary configuration recovers previous valid backup',t=>{
  const {root}=fixture(t);const w=new Workspace(root);w.initialize();saveConfig(w,{...defaults(),setupComplete:true,theme:'light'});
  fs.writeFileSync(path.join(root,'config/preferences.json'),'{broken');const recovered=loadConfig(w);assert.equal(recovered.preferences.theme,'light');assert.match(recovered.recovery,/backup/);
});
test('future configuration schema cannot be silently overwritten',t=>{
  const {root}=fixture(t);const w=new Workspace(root);w.initialize();fs.writeFileSync(path.join(root,'config/preferences.json'),JSON.stringify({schemaVersion:9}));
  assert.throws(()=>loadConfig(w),/Unsupported/);assert.throws(()=>saveConfig(w,defaults()),/Unsupported/);
});
test('replacement marker fails and writes stop',t=>{
  const {root}=fixture(t);const w=new Workspace(root);w.initialize();fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID()}));
  assert.throws(()=>w.atomicWrite('config/test.json','x'),/replaced/);assert.equal(fs.existsSync(path.join(root,'config/test.json')),false);
});
test('offline defaults and validation',()=>{
  assert.equal(defaults().network,'offline');assert.throws(()=>validate({...defaults(),network:'online'}));
});
test('invalid manifest rejected',t=>{
  const {root}=fixture(t);fs.writeFileSync(path.join(root,'pocket.manifest.json'),'{}');assert.throws(()=>discoverWorkspace(root),/manifest/);
});
test('link or junction escape rejected',t=>{
  const {root}=fixture(t);const external=fs.mkdtempSync(path.join(base,'outside-'));t.after(()=>fs.rmSync(external,{recursive:true,force:true}));
  try { fs.symlinkSync(external,path.join(root,'models'),process.platform==='win32'?'junction':'dir'); }
  catch(error) { if(error.code==='EPERM'||error.code==='EACCES'){t.skip('Host refused junction/symlink creation');return;}throw error; }
  assert.throws(()=>new Workspace(root).initialize(),/Link/);assert.deepEqual(fs.readdirSync(external),[]);
});
test('read-only permission check (POSIX only)',{skip:process.platform==='win32'||process.getuid?.()===0},t=>{
  const {root}=fixture(t);const w=new Workspace(root);fs.chmodSync(root,0o555);
  try{assert.throws(()=>w.validateStorage());}finally{fs.chmodSync(root,0o755);}
});
test('write permission failure propagates without fallback',t=>{
  const {root}=fixture(t);const w=new Workspace(root);
  const original=fs.openSync;
  t.mock.method(fs,'openSync',(file,...args)=>{
    if(String(file).includes('.pocket-probe-')) throw Object.assign(new Error('Read-only filesystem'),{code:'EROFS'});
    return original(file,...args);
  });
  assert.throws(()=>w.validateStorage(),/Read-only/);
  assert.deepEqual(fs.readdirSync(root),['pocket.manifest.json']);
});

