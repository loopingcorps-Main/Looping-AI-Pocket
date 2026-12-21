import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Workspace, resolveRelative } from '../packages/domain/workspace.ts';
import { defaults, saveConfig, loadConfig, logEvent } from '../packages/domain/config.ts';
import { authorizeRequest, localAsset, parseSettings } from '../packages/domain/application-policy.ts';

const base = path.resolve('test-output');
fs.mkdirSync(base, { recursive: true });
function fixture(t) {
  const root = fs.mkdtempSync(path.join(base, 'phase01a-'));
  const id = randomUUID();
  fs.writeFileSync(path.join(root, 'pocket.manifest.json'), JSON.stringify({formatVersion:1,workspaceId:id}));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  return {root,id};
}
function child(root, action) {
  return spawnSync(process.execPath, ['--experimental-strip-types', path.resolve('tests/helpers/workspace-child.mjs'), root, action],
    { encoding:'utf8', timeout:15000, cwd:root });
}
test('workspace initialized and read by distinct processes after relocation', t => {
  const {root,id}=fixture(t);
  const first=child(root,'initialize'); assert.equal(first.status,0,first.stderr);
  const moved=root+' déplacé';
  fs.renameSync(root,moved); t.after(()=>fs.rmSync(moved,{recursive:true,force:true}));
  const second=child(moved,'read'); assert.equal(second.status,0,second.stderr);
  const state=JSON.parse(second.stdout.trim()); assert.equal(state.id,id); assert.equal(state.integrity,true);
  assert.equal(state.preferences.theme,'light'); assert.equal(state.preferences.network,'offline');
  const logs=fs.readFileSync(path.join(moved,'logs/diagnostics.jsonl'),'utf8');
  assert.equal(JSON.parse(logs.trim()).event,'integration_initialized');
});
test('child recovers corruption from actual saved backup', t => {
  const {root}=fixture(t); assert.equal(child(root,'initialize').status,0);
  fs.writeFileSync(path.join(root,'config/preferences.json'),'{corrupt');
  const result=child(root,'read'); assert.equal(result.status,0,result.stderr);
  assert.match(JSON.parse(result.stdout).recovery,/backup/);
});
test('separate process cannot write via traversal', t => {
  const {root}=fixture(t);
  assert.equal(child(root,'initialize').status,0);
  const result=child(root,'invalid');
  assert.notEqual(result.status,0); assert.match(result.stderr,/Unsafe workspace-relative path/);
  assert.equal(fs.existsSync(path.join(root,'outside.json')),false);
});
test('Windows device and control-character paths rejected', t => {
  const {root}=fixture(t);
  for(const relative of ['models/CONOUT$.txt','models/COM¹.txt','models/a\nb','models/LPT²'])
    assert.throws(()=>resolveRelative(root,relative),/Unsafe/);
});
test('hard-linked file refused before append', t => {
  const {root}=fixture(t);const workspace=new Workspace(root);workspace.initialize();
  const external=path.join(base,'outside-'+randomUUID()+'.txt');
  fs.writeFileSync(external,'untouched');t.after(()=>fs.unlinkSync(external));
  try {fs.linkSync(external,path.join(root,'logs/diagnostics.jsonl'));}
  catch(error){if(['EPERM','EACCES','ENOTSUP'].includes(error.code)){t.skip('Host refused hard-link fixture');return;}throw error;}
  assert.throws(()=>logEvent(workspace,true,'test_event'),/Link/);
  assert.equal(fs.readFileSync(external,'utf8'),'untouched');
});
test('failed preference replacement retains old preferences and removes staging file', t => {
  const {root}=fixture(t);const workspace=new Workspace(root);workspace.initialize();
  saveConfig(workspace,{...defaults(),setupComplete:true,theme:'dark'});
  const original=fs.renameSync;
  t.mock.method(fs,'renameSync',(source,target)=>{
    if(target===path.join(root,'config/preferences.json')) throw Object.assign(new Error('Disk full during replacement'),{code:'ENOSPC'});
    return original(source,target);
  });
  assert.throws(()=>saveConfig(workspace,{...defaults(),setupComplete:true,theme:'light'}),/Disk full/);
  assert.equal(loadConfig(workspace).preferences.theme,'dark');
  assert.deepEqual(fs.readdirSync(path.join(root,'config')),['preferences.json']);
});
test('IPC policy restricts sender, top-level frame, origin and closing state',()=>{
  const sender={},frame={};
  assert.doesNotThrow(()=>authorizeRequest(sender,sender,frame,frame,'pocket://app/index.html',false));
  for(const [actualSender,actualFrame,url,closing] of [[{},frame,'pocket://app/index.html',false],[sender,{},'pocket://app/index.html',false],[sender,frame,'https://example.org',false],[sender,frame,undefined,false],[sender,frame,'pocket://app/index.html',true]])
    assert.throws(()=>authorizeRequest(sender,actualSender,frame,actualFrame,url,closing),/Unauthorized/);
});
test('application request policy permits only declared offline assets',()=>{
  for(const asset of ['/index.html','/renderer.js','/renderer.css']) assert.equal(localAsset('pocket://app'+asset),asset);
  for(const url of ['https://example.org','http://127.0.0.1:8080','file:///C:/Windows/win.ini','pocket://evil/index.html','pocket://app:12/index.html','pocket://user@app/index.html','pocket://app/windows.ini','pocket://app/renderer.js?remote=1','pocket://app/%2e%2e/secret.txt'])
    assert.equal(localAsset(url),null,url);
});
test('settings IPC rejects unknown fields and network override',()=>{
  assert.deepEqual(parseSettings({theme:'light',diagnostics:false}),{theme:'light',diagnostics:false});
  for(const value of [null,[],{theme:'dark',diagnostics:false,network:'online'},{theme:'dark',diagnostics:'yes'},{theme:'blue',diagnostics:true},{theme:'dark',diagnostics:true,root:'C:/'}])
    assert.throws(()=>parseSettings(value),/Invalid settings/);
});
