import test from 'node:test';
import assert from 'node:assert/strict';
import {companionAliveDefaults,companionDefaults,validCompanionAlive} from '../packages/contracts/companion.ts';
import {defaults,validate} from '../packages/domain/config.ts';
import {parseSettings} from '../packages/domain/application-policy.ts';
import {CompanionActivity} from '../packages/domain/companion-activity.ts';
import {PockyState,idleDelay,idleGesture,cadence} from '../apps/desktop/renderer/companion/behavior.ts';
import {clipName} from '../apps/desktop/renderer/companion/neuro-assets.ts';
import {cues,makeCueSamples,cueSampleRate,NeuroCueTracker,NeuroAudio} from '../apps/desktop/renderer/companion/sound.ts';
import {createHash} from 'node:crypto';

test('NEURO Alive is optional, silent by default, backwards-readable and strictly validated',()=>{
  assert.equal(companionAliveDefaults.sound,false);
  const legacy={...defaults(),companion:companionDefaults};
  assert.deepEqual(validate(legacy),legacy);
  const alive={...companionAliveDefaults,sound:true,volume:75,personality:'playful',interactive:false,muteWhileProcessing:true};
  const editable=parseSettings({theme:'dark',diagnostics:false,companionAlive:alive});
  assert.deepEqual(validate(JSON.parse(JSON.stringify({...legacy,...editable}))).companionAlive,alive);
  assert.deepEqual(validate({...legacy,...editable}).companion,companionDefaults);
  for(const patch of [{volume:101},{volume:-1},{volume:NaN},{sound:1},{interactive:'yes'},{personality:'unknown'},{url:'https://example.test'}]){
    assert.throws(()=>validCompanionAlive({...alive,...patch}));
    assert.throws(()=>parseSettings({...editable,companionAlive:{...alive,...patch}}));
  }
});

test('all twelve original sound cues have distinct, bounded, deterministic PCM and soft endpoints',()=>{
  const hashes=new Set();
  assert.equal(cues.length,12);
  for(const cue of cues){
    const samples=makeCueSamples(cue);
    assert.ok(samples.length>cueSampleRate*.05&&samples.length<cueSampleRate*.5,cue);
    assert.equal(samples[0],0);assert.equal(samples.at(-1),0);
    assert.ok(samples.every(v=>Number.isFinite(v)&&Math.abs(v)<=.35));
    assert.ok(samples.some(v=>Math.abs(v)>.05));
    assert.deepEqual(samples,makeCueSamples(cue));
    hashes.add(createHash('sha256').update(Buffer.from(samples.buffer)).digest('hex'));
  }
  assert.equal(hashes.size,cues.length);
});

test('actual activity revisions drive sounds without duplicate, stale or fabricated success clues',()=>{
  const track=new NeuroCueTracker(),channel=new CompanionActivity(()=>0);
  const status=(extra={})=>({state:'ready',activity:channel.snapshot(),...extra});
  assert.equal(track.update(status()),null);
  const finish=channel.begin('request'),old=status();
  assert.equal(track.update(old),'think');assert.equal(track.update(old),null);
  assert.equal(track.update(status({documentPhase:'reading'})),'read');
  assert.equal(track.update(status({documentPhase:'reading'})),null);
  assert.equal(track.update(status({documentPhase:'embedding'})),'think');
  assert.equal(track.update(status({documentPhase:'ranking'})),'search');
  assert.equal(track.update(status({documentPhase:'summarising'})),'think');
  assert.equal(track.update(status({state:'generating',generation:'streaming'})),'work');
  assert.equal(track.update(status()),null); // ready alone is not completion
  finish('complete');assert.equal(track.update(status()),'complete');
  assert.equal(track.update(old),null);assert.equal(track.busy(),false);
  assert.equal(track.update(status()),null);
  channel.begin('request')('refused');assert.equal(track.update(status()),'refused');
  assert.equal(track.update(status({policyRefusalId:'historical'})),null);
  const folder=channel.begin('folder');assert.equal(track.update(status()),'folder');folder('complete');assert.equal(track.update(status()),'complete');
  const end=channel.begin('request');track.update(status());assert.equal(track.update(status({generation:'failed'})),'error');end('error');assert.equal(track.update(status({generation:'failed'})),null);
});

test('interactive jump and idle gestures are decorative, yield to work and preserve red refusal',()=>{
  const state=new PockyState(0);
  assert.equal(state.gesture(3000),true);assert.equal(clipName(state.current(3001)),'wave');
  assert.equal(state.gesture(3200,true),true);assert.equal(state.current(3201),'hop');assert.equal(clipName(state.current(3201)),'success');
  state.update({documentPhase:'reading'},3300);assert.equal(state.gesture(3301,true),false);assert.equal(state.current(3302),'reading');
  state.update({state:'ready',policyRefusalId:'saved'},3500);assert.equal(state.gesture(3501),false);assert.equal(state.current(3502),'refusal');
  state.update({state:'ready'},4000);assert.equal(state.current(100000),'nap');state.interact(100001);assert.equal(state.current(100002),'wake');
  assert.equal(idleDelay(50,'quiet',.5),Infinity);assert.equal(idleDelay(0,'playful',.5),Infinity);
  assert.ok(idleDelay(50,'playful',.5)<idleDelay(50,'friendly',.5));assert.equal(idleGesture('playful',.4),'play');
  assert.equal(cadence({...companionDefaults,reduced:true},false,false,false,'hop'),0);
});

test('sound player never allocates audio until enabled and activated; mute, hidden, and disable stop it',async()=>{
  // A controlled Web Audio interface fixture, not a physical audio-device test.
  const previous={document:globalThis.document,AudioContext:globalThis.AudioContext};
  let allocations=0,starts=0,stops=0,closes=0,level=0;
  globalThis.document={hidden:false};
  globalThis.AudioContext=class{
    constructor(){allocations++;this.state='suspended';this.destination={};}
    async resume(){this.state='running';}async suspend(){this.state='suspended';}async close(){closes++;this.state='closed';}
    createBuffer(_c,n){return {getChannelData:()=>new Float32Array(n)};}
    createGain(){return {gain:{set value(n){level=n;}},connect(){},disconnect(){}};}
    createBufferSource(){return {connect(){},disconnect(){},start(){starts++;},stop(){stops++;}};}
  };
  const audio=new NeuroAudio();
  try{
    audio.configure(companionAliveDefaults,true);await audio.activate(true);assert.equal(allocations,0);
    const prefs={...companionAliveDefaults,sound:true,volume:25,muteWhileProcessing:true};
    audio.configure(prefs,true);assert.equal(audio.play('hello'),false);await audio.activate(true);
    assert.equal(allocations,1);assert.equal(starts,1);assert.equal(level,.25);
    await audio.activate(true);assert.equal(starts,1);
    audio.setProcessing(true);assert.equal(stops,1);assert.equal(audio.play('read'),false);
    audio.setProcessing(false);assert.equal(audio.play('complete',true),true);assert.equal(starts,2);
    globalThis.document.hidden=true;audio.hide();assert.equal(audio.play('hello'),false);assert.equal(stops,2);
    globalThis.document.hidden=false;await audio.activate();assert.equal(await audio.preview(),true);
    audio.configure(prefs,false);assert.equal(stops,3);assert.equal(closes,1);assert.equal(audio.play('refused'),false);
  }finally{audio.dispose();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
});
