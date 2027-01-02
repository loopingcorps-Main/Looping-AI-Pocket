import type {InferenceStatus} from '../../../../packages/contracts/inference.ts';
import {tasks} from '../../../../packages/contracts/companion.ts';
import type {ActivitySnapshot,CompanionPreferences,CompanionAlivePreferences,Task} from '../../../../packages/contracts/companion.ts';

export type Pose=Task|'reading'|'embedding'|'ranking'|'summarising'|'generating'|'hello'|'hop'|'play'|'wake'|'ready'|'close'|'success'|'confused'|'look'|'sit'|'nap'|'stretch'|'walk'|'observe'|'refusal'|'rest'|'drag'|'load'|'reply';
export type Prop='computer'|'glass'|'page'|'folder'|'calculator'|'notepad'|'toolbox'|'attention'|'celebrate'|'thumb'|'sleep'|'data'|'none';
export const equipment:Partial<Record<Pose,Prop>>={
  reading:'page',embedding:'data',ranking:'glass',summarising:'data',generating:'computer',
  load:'computer',request:'data',reply:'computer',search:'glass',pdf:'page',word:'notepad',sheet:'calculator',
  folder:'folder',report:'page',create:'toolbox',success:'celebrate',ready:'thumb',nap:'sleep',confused:'attention'
};
export type Signal={
  state?:InferenceStatus['state'];generation?:InferenceStatus['generation'];activity?:ActivitySnapshot;
  policyRefusalId?:string;busy?:boolean;loading?:boolean;error?:boolean;documentPhase?:NonNullable<InferenceStatus['documentProgress']>['phase'];
};
const isTask=(value:unknown):value is Task=>tasks.includes(value as Task);
const validStates=['stopped','ready','generating','starting','verifying','stopping','error'];
export class PockyState {
  private sequence=0;
  private prior:Signal={};
  private completed:Task|null=null;
  private transient:Pose='wake';
  private until:number;
  private signal:Signal={};
  private idle:Pose='rest';
  private last=0;
  private typingUntil=0;
  private idleUntil=0;
  constructor(now:number){
    this.until=now+2000;
    this.last=now;
  }
  interact(now:number,typing=false){
    const asleep=now-this.last>=90000;
    this.last=now;
    this.idle='rest';
    this.idleUntil=0;
    this.typingUntil=typing?now+2000:0;
    if(asleep&&!this.busy()&&!this.signal.policyRefusalId&&this.until<=now)this.react('wake',now,2000);
  }
  private react(pose:Pose,now:number,duration=1340){
    this.completed=null;
    this.transient=pose;this.until=now+duration;
  }
  update(input:Signal,now:number){
    const last=this.signal;
    if(input.state&&!validStates.includes(input.state))input={};
    // Monotonic task markers can arrive out of order after asynchronous status
    // reads. Never let an older marker resurrect a completed operation.
    if(input.activity&&Number.isSafeInteger(input.activity.revision)&&input.activity.revision<this.sequence){
      input={...input,activity:last.activity};
    }
    const a=input.activity;
    this.prior=last;
    this.signal=input;
    const changed=!!a&&Number.isSafeInteger(a.revision)&&a.revision>this.sequence;
    if(changed)this.sequence=a!.revision;
    if(input.state==='error'||input.error){
      if(!last.error&&last.state!=='error')this.react('confused',now,2300);
    }else if(changed&&a?.reaction==='error'||input.generation==='failed'&&last.generation!=='failed'){
      this.react('confused',now,2000);
    }else if(changed&&a?.reaction==='cancelled'||input.generation==='cancelled'&&last.generation!=='cancelled'){
      this.react('close',now,950);
    }else if(changed&&a?.reaction==='refused'){
      this.until=now;this.completed=null;
    }else if(changed&&a?.reaction==='complete'){
      this.react('success',now,2300);
      if(isTask(a.finished)&&a.finished!=='request')this.completed=a.finished;
    }else if(input.state==='ready'&&(last.loading||['starting','verifying'].includes(last.state??''))){
      this.react('ready',now);
    }else if(input.state==='stopping'||this.busy()){
      this.until=now;
    }else if(this.wasBusy()&&!this.busy()){
      // A transition to ready alone does not certify that a reply was saved.
      this.until=now;
    }
    if(this.busy()||this.wasBusy()||changed)this.interact(now);
  }
  private occupied(s:Signal){
    return s.documentPhase||s.busy||s.loading||isTask(s.activity?.task)||['generating','starting','verifying','stopping'].includes(s.state??'');
  }
  private wasBusy(){return this.occupied(this.prior);}
  busy(){return !!this.occupied(this.signal);}
  chooseIdle(pose:Pose,now:number){
    if(this.busy()||this.signal.policyRefusalId||this.signal.error||this.signal.state==='error'||!['look','stretch','sit','rest','hello','hop','play'].includes(pose))return;
    this.idle=pose;
    this.idleUntil=now+(pose==='hello'?3740:pose==='hop'?2500:pose==='sit'?9000:3200);
  }
  /** Decorative gesture, not a completion signal. Refusal and real work win. */
  gesture(now:number,hop=false):boolean{
    if(this.busy()||this.signal.policyRefusalId||this.signal.error||this.signal.state==='error'||this.until>now&&['success','confused','close'].includes(this.transient))return false;
    this.interact(now);this.until=now;this.chooseIdle(hop?'hop':'hello',now);return true;
  }
  current(now:number):Pose{
    const s=this.signal;
    if(s.state==='stopping')return 'close';
    if(s.error||s.state==='error')return 'confused';
    if(this.until>now&&(this.transient==='close'||this.transient==='confused'))return this.transient;
    // Authoritative document stages take precedence over generic inference streaming.
    if(s.documentPhase)return s.documentPhase;
    if(s.state==='generating'&&s.generation==='streaming')return 'reply';
    if(s.loading||s.state==='verifying'||s.state==='starting')return 'load';
    if(isTask(s.activity?.task))return s.activity!.task!;
    if(s.state==='generating'||s.busy)return 'request';
    if(s.policyRefusalId)return 'refusal';
    if(this.typingUntil>now)return 'observe';
    if(this.until>now){
      // Briefly display the actual finished tool even for jobs shorter than a status poll.
      if(this.completed&&this.until-now>2000)return this.completed;
      return this.transient;
    }
    if(now-this.last>=90000)return 'nap';
    return now<this.idleUntil?this.idle:'rest';
  }
}
export function idleDelay(frequency:number,personality:CompanionAlivePreferences['personality'],variation:number){
  if(frequency===0||personality==='quiet')return Infinity;
  return (4600+(100-frequency)*260+Math.max(0,Math.min(1,variation))*4800)*(personality==='playful'?.55:1);
}
export function idleGesture(personality:CompanionAlivePreferences['personality'],variation:number):Pose{
  const poses:Pose[]=personality==='playful'?['look','stretch','play','hello','hop','sit']:['look','stretch','sit','hello'];
  return poses[Math.min(poses.length-1,Math.max(0,Math.floor(variation*poses.length)))];
}
export function cadence(pref:CompanionPreferences,engineBusy:boolean,hidden:boolean,hostReduced:boolean,pose:Pose){
  if(hidden||!pref.enabled||pref.reduced||hostReduced||pref.intensity===0)return 0;
  if(engineBusy)return pref.performance==='eco'?0:4;
  if(pose==='observe')return 0;
  if(pose==='nap')return pref.performance==='eco'?0:2;
  if(pose==='rest')return pref.performance==='eco'?2:4;
  if(pref.performance==='eco')return 6;
  return pref.performance==='smooth'?20:12;
}

