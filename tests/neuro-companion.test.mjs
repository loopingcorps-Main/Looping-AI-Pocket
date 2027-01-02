import test from 'node:test';
import assert from 'node:assert/strict';
import {PockyState,cadence} from '../apps/desktop/renderer/companion/behavior.ts';
import {clipName} from '../apps/desktop/renderer/companion/neuro-assets.ts';
import {companionDefaults} from '../packages/contracts/companion.ts';
import {CompanionActivity} from '../packages/domain/companion-activity.ts';
import {loadNeuroAssets} from '../scripts/neuro-assets.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {inspectGlb} from '../scripts/inspect-neuro-glb.mjs';
import {createHash} from 'node:crypto';

test('NEURO uses authoritative reading, embedding, ranking, summary and generation phases',()=>{
  const fsm=new PockyState(0),a=new CompanionActivity(()=>0);
  const done=a.begin('request');
  const expected={reading:'reading',embedding:'embedding',ranking:'searching',summarising:'summarising',generating:'working'};
  for(const [phase,clip] of Object.entries(expected)){
    fsm.update({state:'generating',generation:'streaming',activity:a.snapshot(),documentPhase:phase},5000);
    assert.equal(fsm.current(5001),phase);
    assert.equal(clipName(fsm.current(5001)),clip);
    assert.ok(fsm.busy());
    assert.ok(cadence(companionDefaults,true,false,false,phase)<=4);
  }
  done('complete');
  fsm.update({state:'ready',activity:a.snapshot()},6000);
  assert.equal(clipName(fsm.current(6001)),'success');
  const next=a.begin('request');next('cancelled');
  fsm.update({state:'ready',activity:a.snapshot()},8000);
  assert.equal(clipName(fsm.current(8001)),'cancelled');
  a.begin('request')('error');
  fsm.update({state:'error',activity:a.snapshot()},10000);
  assert.equal(clipName(fsm.current(10001)),'error');
});
test('NEURO never treats model-ready as a completed response; reduced mode freezes frame drawing',()=>{
  const fsm=new PockyState(0);
  fsm.update({state:'generating',generation:'streaming'},5000);
  fsm.update({state:'ready'},5100);
  assert.notEqual(clipName(fsm.current(5101)),'success');
  for(const pose of ['reading','embedding','ranking','summarising','generating','walk','success','nap','rest']){
    assert.equal(cadence({...companionDefaults,reduced:true},true,false,false,pose),0);
    assert.equal(cadence({...companionDefaults,enabled:false},true,false,false,pose),0);
    assert.equal(cadence(companionDefaults,true,true,false,pose),0);
    assert.equal(cadence(companionDefaults,true,false,true,pose),0);
  }
});
test('NEURO rejects partial local clip sets and never fetches assets',t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('test-output/neuro-clips-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  assert.equal(loadNeuroAssets(root),null);
  fs.writeFileSync(path.join(root,'clips.json'),JSON.stringify({version:1,clips:{idle:{frames:4,fps:6}}}));
  assert.throws(()=>loadNeuroAssets(root),/incomplete/);
});
test('NEURO interrupts obsolete read state on explicit failure or cancellation',()=>{
  const fsm=new PockyState(0),a=new CompanionActivity(()=>0);
  const done=a.begin('request');const old=a.snapshot();
  fsm.update({state:'generating',documentPhase:'reading',activity:old},3000);
  done('cancelled');fsm.update({state:'ready',generation:'cancelled',documentPhase:'reading',activity:a.snapshot()},3200);
  assert.equal(fsm.current(3201),'close');
  fsm.update({state:'ready',activity:old},5000);
  assert.equal(fsm.current(5001),'rest');
  fsm.update({state:'error',documentPhase:'embedding'},6000);
  assert.equal(fsm.current(6001),'confused');
});
test('NEURO production asset manifest matches complete local files',()=>{
  const manifest=JSON.parse(fs.readFileSync('art/neuro/asset-manifest.json','utf8').replace(/^\uFEFF/,''));
  const production=manifest.production;
  assert.ok(production,'production manifest required for this local candidate');
  const assets=loadNeuroAssets('art/neuro');
  assert.equal(Object.keys(assets).length,19);
  for(const entry of [...manifest.sourceReferences,...production.sprites]){
    const bytes=fs.readFileSync(path.join('art/neuro',entry.path));
    assert.equal(bytes.length,entry.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  }
  assert.equal(assets.reading.bakedProps,true);assert.equal(assets.success.oneShot,true);
  assert.equal(production.frameSize,240);assert.equal(production.totalFrames,218);assert.equal(assets.refusal.oneShot,true);assert.equal(assets.refusal.bakedProps,false);assert.ok(production.maximumDecodedRGBABytes<=48*1024*1024);
});

test('local editable and raw NEURO development assets match the manifest',{skip:!fs.existsSync('art/neuro/models/baby-neuro.blend')?'Editable source retained in private development workspace':false},()=>{
  const {production}=JSON.parse(fs.readFileSync('art/neuro/asset-manifest.json','utf8').replace(/^\uFEFF/,''));
  for(const entry of [production.model,production.editableSource,production.tripoAnimatedSource,...production.props,production.demo]){
    const bytes=fs.readFileSync(path.join('art/neuro',entry.path));
    assert.equal(bytes.length,entry.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  }
  const model=inspectGlb(fs.readFileSync(path.join('art/neuro',production.model.path)));
  assert.equal(model.skins[0].joints,78);assert.equal(model.animations.length,18);assert.equal(model.hasEmissive,true);
});

test('NEURO shows red only for the current saved refusal, including reduced motion',()=>{
  const fsm=new PockyState(0),a=new CompanionActivity(()=>0);
  a.begin('request')('refused');
  fsm.update({state:'ready',activity:a.snapshot()},3000);
  assert.notEqual(fsm.current(3001),'refusal');
  fsm.update({state:'ready',activity:a.snapshot(),policyRefusalId:'saved-refusal'},3002);
  assert.equal(clipName(fsm.current(3003)),'refusal');
  assert.equal(cadence({...companionDefaults,reduced:true},false,false,false,'refusal'),0);
  fsm.update({state:'generating',generation:'streaming',policyRefusalId:'saved-refusal'},4000);
  assert.equal(clipName(fsm.current(4001)),'working');
  fsm.update({state:'ready'},5000);
  assert.notEqual(fsm.current(5001),'refusal');
  fsm.update({state:'error'},6000);
  assert.equal(clipName(fsm.current(6001)),'error');
});
