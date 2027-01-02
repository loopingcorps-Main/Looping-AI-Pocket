import test from 'node:test';
import assert from 'node:assert/strict';
import {companionDefaults,tasks} from '../packages/contracts/companion.ts';
import {defaults,validate} from '../packages/domain/config.ts';
import {parseSettings} from '../packages/domain/application-policy.ts';
import {CompanionActivity} from '../packages/domain/companion-activity.ts';
import {PockyState,cadence,equipment} from '../apps/desktop/renderer/companion/behavior.ts';
import {fit,plan,safe,segment,perches,companionStage,companionDisplaySize,stageCentre,latestCompanionPosition} from '../apps/desktop/renderer/companion/playground.ts';

test('Pocky settings round trip offline with legacy defaults and strict input bounds',()=>{
  const original=defaults();
  assert.deepEqual(validate(original),original);
  const companion={...companionDefaults,performance:'eco',roam:false,x:.23,reduced:true};
  const next=parseSettings({theme:'dark',diagnostics:false,companion});
  const saved=validate(JSON.parse(JSON.stringify({...original,...next})));
  assert.deepEqual(saved.companion,companion);
  for(const patch of [{size:200},{enabled:0},{frequency:101},{performance:'fast'},{x:NaN},{url:'extra'},{y:-1}]){
    assert.throws(()=>parseSettings({...next,companion:{...companion,...patch}}));
    assert.throws(()=>validate({...saved,companion:{...companion,...patch}}));
  }
});
test('Live nested operations, errors and cancellation expose only bounded markers',async()=>{
  let t=0;
  const channel=new CompanionActivity(()=>t);
  const outer=channel.begin('request');
  await channel.run('search',async()=>{
    assert.equal(channel.snapshot().task,'search');
    for(const task of tasks){
      const done=channel.begin(task);
      const state=new PockyState(0);
      state.update({activity:channel.snapshot()},4000);
      state.chooseIdle('sit',4100);
      assert.equal(state.current(4200),task);
      assert.ok(equipment[task]);
      done('complete');
      assert.equal(channel.snapshot().task,'search');
    }
  });
  assert.equal(channel.snapshot().task,'request');
  outer('cancelled');outer('complete');
  assert.equal(channel.snapshot().reaction,'cancelled');
  t=2000;assert.equal(channel.snapshot().reaction,null);
  const signal=AbortSignal.abort();
  await assert.rejects(channel.run('word',async()=>signal.throwIfAborted(),null,signal));
  assert.equal(channel.snapshot().reaction,'cancelled');
  assert.throws(()=>channel.sync('folder',()=>{throw Error('private input')}));
  assert.equal(channel.snapshot().reaction,'error');
  assert.doesNotMatch(JSON.stringify(channel.snapshot()),/private/);
});
test('Foreground activity interrupts idle and only committed work celebrates',()=>{
  const state=new PockyState(0);
  const a=new CompanionActivity(()=>0);
  assert.equal(state.current(0),'wake');
  state.interact(4000,true);assert.equal(state.current(4100),'observe');
  state.update({loading:true},4200);assert.equal(state.current(4201),'load');
  state.update({state:'ready'},4400);assert.equal(state.current(4500),'ready');
  state.update({state:'generating',generation:'streaming'},4600);
  assert.equal(state.current(4601),'reply');
  state.update({state:'ready'},4700);assert.equal(state.current(4701),'rest');
  a.begin('sheet')('complete');
  const saved={activity:a.snapshot()};
  state.update(saved,5000);assert.equal(state.current(5050),'sheet');
  assert.equal(state.current(5800),'success');
  state.update(saved,7350);assert.equal(state.current(7351),'rest');
  a.begin('request')('cancelled');state.update({activity:a.snapshot()},7400);
  assert.equal(state.current(7401),'close');
  state.update({error:true},8300);assert.equal(state.current(8310),'confused');
  state.update({state:'invalid'},8500);assert.equal(state.current(99000),'nap');
});
test('Reduced motion, background and heavy inference throttle drawing',()=>{
  const hz=(p,b=false,h=false,r=false)=>cadence({...companionDefaults,...p},b,h,r,'walk');
  assert.equal(hz({reduced:true}),0);assert.equal(hz({},false,true),0);
  assert.equal(hz({},false,false,true),0);assert.equal(hz({intensity:0}),0);
  assert.equal(hz({performance:'eco'},true),0);
  assert.ok(hz({},true)<hz({}));assert.ok(hz({performance:'eco'})<hz({performance:'smooth'}));
});
test('Collision routing protects the full body around controls and hides when full',()=>{
  const f={w:650,h:400,size:80,avoid:[{x:230,y:80,w:130,h:180}],ledges:[{x:10,y:340,w:160,h:40}]};
  const a={x:40,y:140},b={x:480,y:140};
  assert.ok(!segment(a,b,f));
  const path=plan(a,b,f);
  assert.deepEqual(path.at(-1),b);
  let from=a;
  for(const next of path){assert.ok(segment(from,next,f));from=next;}
  assert.ok(perches(f).length);
  for(const p of [{x:Infinity,y:-1},{x:250,y:140},{x:9999,y:4000}])assert.ok(safe(fit(p,f),f));
  assert.equal(fit(a,{...f,avoid:[{x:0,y:0,w:650,h:400}]}),null);
});

test('A successful short document inspection retains its verified parser marker through the outer search',async()=>{
  const c=new CompanionActivity(()=>0);
  await c.run('search',()=>c.run('word',async()=>true),()=> 'complete');
  assert.equal(c.snapshot().finished,'word');
  await c.run('search',async()=>true);
  assert.equal(c.snapshot().finished,'search');
});

test('NEURO stage centres larger avatars inside the reserved region, even on compact displays',()=>{
  assert.equal(companionDisplaySize(companionDefaults.size),240);
  assert.equal(companionDisplaySize(96),192);
  const wide=companionStage(800,240,companionDisplaySize(companionDefaults.size));
  assert.equal(wide.size,232);assert.deepEqual(stageCentre(wide),{x:284,y:4});
  const compact=companionStage(190,118,320);assert.equal(compact.size,110);
  assert.ok(safe(stageCentre(compact),compact));assert.equal(stageCentre(companionStage(30,30,320)),null);
  assert.doesNotThrow(()=>validate({...defaults(),companion:{...companionDefaults,size:152}}));
});

test('NEURO is strictly left of his visible latest reply, never elsewhere',()=>{
  const rail={x:0,y:0,w:240,h:600};
  const reply={x:260,y:170,w:450,h:140};
  const f={w:1000,h:600,size:180,avoid:[{x:254,y:164,w:462,h:152}],ledges:[]};
  const next=latestCompanionPosition(f,reply,rail);
  assert.deepEqual(next,{x:68,y:150});assert.ok(safe(next,f));
  assert.ok(next.x+f.size<reply.x);
  const blocked={...f,avoid:[...f.avoid,{x:0,y:100,w:260,h:330}]};
  // Free space remains on the right, but it is never used.
  assert.equal(latestCompanionPosition(blocked,reply,rail),null);
  const streamed={x:270,y:-135,w:705,h:950};
  const reading={...f,avoid:[{x:264,y:0,w:717,h:600}]};
  const streamedPose=latestCompanionPosition(reading,streamed,rail);
  assert.ok(safe(streamedPose,reading));assert.ok(streamedPose.x+f.size<streamed.x);
  assert.equal(latestCompanionPosition(reading,{x:270,y:1200,w:705,h:100},rail),null);
  assert.equal(latestCompanionPosition(reading,{x:270,y:-200,w:705,h:100},rail),null);
  assert.equal(latestCompanionPosition(reading,null,rail),null);
  const narrowRail={x:0,y:0,w:69,h:220};
  const narrow={w:270,h:220,size:57,avoid:[{x:75,y:140,w:195,h:80}],ledges:[]};
  const narrowReply={x:81,y:150,w:180,h:70};
  const narrowPose=latestCompanionPosition(narrow,narrowReply,narrowRail);
  assert.ok(safe(narrowPose,narrow));assert.ok(narrowPose.x+narrow.size<narrowReply.x);
  assert.equal(latestCompanionPosition({...narrow,avoid:[{x:0,y:0,w:270,h:220}]},narrowReply,narrowRail),null);
});