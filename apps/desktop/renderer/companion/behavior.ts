import type {InferenceStatus} from '../../../../packages/contracts/inference.ts';
import {tasks} from '../../../../packages/contracts/companion.ts';
import type {ActivitySnapshot,CompanionPreferences,Task} from '../../../../packages/contracts/companion.ts';

export type Pose=Task|'hello'|'ready'|'close'|'success'|'confused'|'look'|'sit'|'nap'|'stretch'|'walk'|'observe'|'rest'|'drag'|'load'|'reply';
export type Prop='computer'|'glass'|'page'|'folder'|'calculator'|'notepad'|'toolbox'|'attention'|'celebrate'|'thumb'|'sleep'|'none';
export const equipment:Partial<Record<Pose,Prop>>={
  load:'computer',request:'computer',reply:'computer',search:'glass',pdf:'page',word:'notepad',sheet:'calculator',
  folder:'folder',report:'page',create:'toolbox',success:'celebrate',ready:'thumb',nap:'sleep',confused:'attention'
};
export type Signal={
  state?:InferenceStatus['state'];generation?:InferenceStatus['generation'];activity?:ActivitySnapshot;
  busy?:boolean;loading?:boolean;error?:boolean;
};
const isTask=(value:unknown):value is Task=>tasks.includes(value as Task);
const validStates=['stopped','ready','generating','starting','verifying','stopping','error'];
export class PockyState {
  private sequence=0;
  private prior:Signal={};
  private completed:Task|null=null;
  private transient:Pose='hello';
  private until:number;
  private signal:Signal={};
  private idle:Pose='rest';
  private last=0;
  private typingUntil=0;
  private idleUntil=0;
  constructor(now:number){
    this.until=now+3740;
    this.last=now;
  }
  interact(now:number,typing=false){
    this.last=now;
    this.idle='rest';
    this.idleUntil=0;
    this.typingUntil=typing?now+2000:0;
  }
  private react(pose:Pose,now:number,duration=1340){
    this.completed=null;
    this.transient=pose;this.until=now+duration;
  }
  update(input:Signal,now:number){
    const last=this.signal;
    if(input.state&&!validStates.includes(input.state))input={};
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
    }else if(changed&&a?.reaction==='complete'){
      this.react('success',now);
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
    return s.busy||s.loading||isTask(s.activity?.task)||['generating','starting','verifying','stopping'].includes(s.state??'');
  }
  private wasBusy(){return this.occupied(this.prior);}
  busy(){return !!this.occupied(this.signal);}
  chooseIdle(pose:Pose,now:number){
    if(this.busy()||!['look','stretch','sit','rest','hello'].includes(pose))return;
    this.idle=pose;
    this.idleUntil=now+(pose==='hello'?3740:pose==='sit'?9000:3200);
  }
  current(now:number):Pose{
    const s=this.signal;
    if(s.state==='stopping')return 'close';
    if(s.state==='generating'&&s.generation==='streaming')return 'reply';
    if(s.loading||s.state==='verifying'||s.state==='starting')return 'load';
    if(isTask(s.activity?.task))return s.activity!.task!;
    if(s.state==='generating'||s.busy)return 'request';
    if(s.error||s.state==='error')return 'confused';
    if(this.typingUntil>now)return 'observe';
    if(this.until>now){
      // Briefly display the actual finished tool even for jobs shorter than a status poll.
      if(this.completed&&this.until-now>850)return this.completed;
      return this.transient;
    }
    if(now-this.last>=90000)return 'nap';
    return now<this.idleUntil?this.idle:'rest';
  }
}
export function cadence(pref:CompanionPreferences,engineBusy:boolean,hidden:boolean,hostReduced:boolean,pose:Pose){
  if(hidden||!pref.enabled||pref.reduced||hostReduced||pref.intensity===0)return 0;
  if(engineBusy)return pref.performance==='eco'?0:4;
  if(pose==='nap'||pose==='rest'||pose==='observe'||pose==='confused')return 0;
  if(pref.performance==='eco')return 6;
  return pref.performance==='smooth'?20:12;
}

