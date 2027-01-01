import test from 'node:test';
import assert from 'node:assert/strict';
import {planOverview,overviewSynthesis} from '../packages/domain/document-summary.ts';
test('bounded overview uses multiple passages per file, samples across full source order, and preserves exact evidence',()=>{
  const files=['AGENTS.md','CHANGELOG.md','DOCUMENTATION_INDEX.md','GAME_RULES.md','PROJECT_STATUS.md','README.md'];
  const sources=files.flatMap((fileName,i)=>Array.from({length:240},(_,j)=>({label:'',fileId:'doc'+i,fileName,locator:'Line '+(j+1),text:'Fictional '+fileName+' content '+j+' '+('game mechanic '.repeat(10)),sha256:'a'.repeat(64)})));
  const ranked=sources.filter(s=>s.locator==='Line 11');
  const passes=planOverview(sources,ranked,'read and summerise',2048);
  assert.ok(passes.length>=6&&passes.length<=12);
  const used=passes.flatMap(p=>p.sources);
  assert.ok(used.length>48&&used.length<sources.length);
  assert.equal(new Set(used.map(s=>s.label)).size,used.length);
  for(const name of files){
    assert.ok(used.some(s=>s.fileName===name&&s.locator==='Line 240'),name+' has a late-file sample');
    assert.ok(used.filter(s=>s.fileName===name).length>6);
  }
  for(const pass of passes){
    assert.equal(pass.sources.every(s=>s.fileName===pass.fileName),true);
    assert.ok(pass.messages.reduce((sum,m)=>sum+Buffer.byteLength(m.content),0)<=(2048-256)*2);
    assert.ok(pass.sources.every(s=>sources.some(original=>original.fileId===s.fileId&&original.locator===s.locator&&original.text===s.text)));
  }
  const synthesis=overviewSynthesis(passes.map(p=>({fileName:p.fileName,text:'Fictional facts [S1]. '.repeat(100)})),'Summarise the game',2048);
  assert.ok(synthesis.reduce((sum,m)=>sum+Buffer.byteLength(m.content),0)<=(2048-256)*2);
  assert.ok(files.every(name=>synthesis[1].content.includes(name)));
});
