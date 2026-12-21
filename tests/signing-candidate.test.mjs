import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPackage } from '@electron/asar';
import { createHash } from 'node:crypto';
import { readBaseline, verifyArchive } from '../scripts/signing-candidate.mjs';

const base = path.resolve('test-output');
fs.mkdirSync(base,{recursive:true});
const appPrefix = 'applications/windows-x64/';
const appFiles = ['deployment.json','index.html','main.cjs','package.json','preload.cjs','renderer.css','renderer.js'];
const hash = text => createHash('sha256').update(text).digest('hex');
function fixture(t) {
  const root=fs.mkdtempSync(path.join(base,'signing-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('signing source rejects changed package bytes and ignores no checksums', t=>{
  const root=fixture(t);
  const names=[appPrefix+'electron.exe',appPrefix+'Looping AI Pocket.exe',appPrefix+'d3dcompiler_47.dll',...appFiles.map(n=>appPrefix+'resources/app/'+n)];
  for(const name of names){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture');}
  const manifest=path.join(root,'SHA256SUMS.txt');
  const records=names.map(name=>hash('fixture')+'  '+name);
  fs.writeFileSync(manifest,records.join('\n')+'\n');
  assert.equal(readBaseline(root).size,names.length);
  fs.writeFileSync(path.join(root,names[0]),'tampered');
  assert.throws(()=>readBaseline(root),/checksum mismatch/);
});
test('signing baseline rejects traversal and private workspace entries',t=>{
  const root=fixture(t);
  const manifest=path.join(root,'SHA256SUMS.txt');
  for(const name of ['applications/windows-x64/../../private.pdf','workspace/private.pdf']){
    fs.writeFileSync(manifest,hash('fixture')+'  '+name+'\n');
    assert.throws(()=>readBaseline(root),/Unsafe|Unexpected/);
  }
});
test('ASAR verifier detects altered payload and fallback directory',async t=>{
  const root=fixture(t);
  const source=path.join(root,'fixture-app');fs.mkdirSync(source);
  for(const file of appFiles)fs.writeFileSync(path.join(source,file),'fixture');
  const resources=path.join(root,appPrefix,'resources');fs.mkdirSync(resources,{recursive:true});
  await createPackage(source,path.join(resources,'app.asar'));
  fs.writeFileSync(path.join(root,appPrefix,'electron.exe'),'fixture PE is not parsed until payload matches');
  const digests=Object.fromEntries(appFiles.map(file=>[file,hash('fixture')]));
  await assert.rejects(()=>verifyArchive(root,{...digests,'main.cjs':hash('different')}),/Archive content mismatch/);
  fs.mkdirSync(path.join(resources,'app'));
  await assert.rejects(()=>verifyArchive(root,digests),/loose or fallback/);
});
