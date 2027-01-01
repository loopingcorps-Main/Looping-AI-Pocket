import test from 'node:test';
import assert from 'node:assert/strict';
import {requireOnlineApproval} from '../packages/contracts/online-consent.ts';
import {confirmOnline} from '../apps/desktop/renderer/online-consent.ts';

test('enabling online access requires two independent affirmative decisions; cancellation never returns consent',async()=>{
  const choices=(answers)=>async()=>answers.shift()??false;
  for(const scope of ['updates','models']){
    const action=scope+'-enable';
    assert.equal(await confirmOnline('en',scope,action,'Enable?',true,choices([false])),null);
    assert.equal(await confirmOnline('en',scope,action,'Enable?',true,choices([true,false])),null);
    const approved=await confirmOnline('en',scope,action,'Enable?',true,choices([true,true]));
    assert.deepEqual(approved,{action,confirmed:true});
    requireOnlineApproval(approved,action);
    assert.throws(()=>requireOnlineApproval(approved,scope==='updates'?'models-enable':'updates-enable'),/Explicit approval/);
  }
});
test('each online operation requires its own affirmative and action-bound confirmation',async()=>{
  const action='models-download:abc';
  assert.equal(await confirmOnline('en','models',action,'Download?',false,async()=>false),null);
  const approved=await confirmOnline('fr','models',action,'Download?',false,async()=>true);
  requireOnlineApproval(approved,action);
  for(const candidate of [null,{},true,{action,confirmed:false},approved]){
    assert.throws(()=>requireOnlineApproval(candidate,'models-download:def'),/Explicit approval/);
  }
});
