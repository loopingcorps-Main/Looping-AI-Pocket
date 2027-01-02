import {companionAliveDefaults,type CompanionAlivePreferences} from '../../../../packages/contracts/companion.ts';
import type {Signal} from './behavior.ts';

// Original non-musical electronic sound effects. All recipes are bundled with
// the renderer; no samples, network, microphone, worker, or external service.
export const cues=['wake','hello','folder','read','search','think','work','complete','refused','error','cancelled','shutdown'] as const;
export type Cue=typeof cues[number];
type Sweep=readonly [seconds:number,startHz:number,endHz:number,noise:number];
const recipes:Record<Cue,readonly Sweep[]>={
  wake:[[.18,240,850,.04],[.11,700,1150,.02]],hello:[[.11,630,1270,.015],[.08,980,630,.01]],
  folder:[[.14,280,540,.22]],read:[[.13,950,460,.12]],search:[[.10,420,1100,.07],[.07,1100,540,.04]],
  think:[[.13,240,430,.12]],work:[[.08,430,310,.15]],complete:[[.14,590,1500,.02],[.10,1300,900,.02]],
  refused:[[.19,440,170,.13]],error:[[.14,310,210,.2],[.11,230,150,.19]],cancelled:[[.15,540,170,.06]],shutdown:[[.24,800,150,.04]]
};
export const cueSampleRate=16000;
export function makeCueSamples(cue:Cue):Float32Array{
  const pieces=recipes[cue],gap=240;
  const output=new Float32Array(pieces.reduce((n,p)=>n+Math.ceil(p[0]*cueSampleRate),0)+gap*(pieces.length-1));
  let offset=0,random=123456789;
  for(const [seconds,start,end,noise] of pieces){
    const length=Math.ceil(seconds*cueSampleRate);let phase=0;
    for(let i=0;i<length;i++){
      const p=i/Math.max(1,length-1),envelope=Math.min(1,p*12,(1-p)*7);
      phase+=2*Math.PI*(start+(end-start)*p)/cueSampleRate;
      random=(Math.imul(1664525,random)+1013904223)>>>0;
      const grit=random/4294967296*2-1;
      output[offset+i]=envelope===0?0:envelope*.27*(Math.sin(phase+.24*Math.sin(phase*.51))*.85+noise*grit);
    }
    offset+=length+gap;
  }
  return output;
}

const phaseCue:Record<string,Cue>={reading:'read',embedding:'think',ranking:'search',summarising:'think',generating:'work'};
const taskCue:Record<string,Cue>={request:'think',folder:'folder',search:'search',pdf:'read',word:'read',sheet:'read',report:'work',create:'work'};
export function processing(signal:Signal){return !!(signal.documentPhase||signal.activity?.task||signal.loading||signal.busy||['starting','verifying','generating','stopping'].includes(signal.state??''));}
/** Accept only new committed task markers or genuine phase edges. Initial and
 * stale snapshots, reopening chat, and idle animation never make task sounds. */
export class NeuroCueTracker{
  private prior:Signal|null=null;
  private revision=-1;
  busy(){return this.prior?processing(this.prior):false;}
  update(input:Signal):Cue|null{
    const last=this.prior;
    if(input.activity&&input.activity.revision<this.revision)return null;
    const newer=!!input.activity&&input.activity.revision>this.revision;
    if(newer)this.revision=input.activity!.revision;
    this.prior=input;
    if(!last)return null;
    if(newer&&!input.activity!.task&&input.activity!.reaction){
      const cue=input.activity!.reaction;
      // A failed/cancelled inference state may arrive just before its committed
      // marker. Do not play the same warning twice for that operation.
      if(cue==='error'&&(last.state==='error'||last.generation==='failed')||cue==='cancelled'&&last.generation==='cancelled')return null;
      return cue;
    }
    if(input.state==='error'&&last.state!=='error')return 'error';
    if(input.generation==='failed'&&last.generation!=='failed')return 'error';
    if(input.generation==='cancelled'&&last.generation!=='cancelled')return 'cancelled';
    if(input.documentPhase&&input.documentPhase!==last.documentPhase)return phaseCue[input.documentPhase]??null;
    if(input.state==='generating'&&input.generation==='streaming'&&(last.state!=='generating'||last.generation!=='streaming'))return 'work';
    if(newer&&input.activity?.task&&input.activity.task!==last.activity?.task)return taskCue[input.activity.task]??null;
    return null;
  }
}

/** Single, short playback voice. Never queue cues or request audio input. */
export class NeuroAudio {
  private settings=companionAliveDefaults;
  private allowed=false;
  private busy=false;
  private context:AudioContext|null=null;
  private source:AudioBufferSourceNode|null=null;
  private gain:GainNode|null=null;
  private last=0;
  private awakened=false;
  private disposed=false;
  configure(settings:CompanionAlivePreferences,allowed:boolean){
    this.settings=settings;this.allowed=allowed;
    if(!allowed||!settings.sound||!settings.volume){this.stop();this.awakened=false;const ctx=this.context;this.context=null;void ctx?.close().catch(()=>{});}
    else if(this.gain)this.gain.gain.value=settings.volume/100;
    if(this.busy&&settings.muteWhileProcessing)this.stop();
  }
  setProcessing(busy:boolean){this.busy=busy;if(busy&&this.settings.muteWhileProcessing)this.stop();}
  private canPlay(){return !this.disposed&&this.allowed&&this.settings.sound&&this.settings.volume>0&&!document.hidden&&!(this.busy&&this.settings.muteWhileProcessing);}
  async activate(welcome=false){
    if(!this.canPlay())return;
    try{
      this.context??=new AudioContext();
      if(this.context.state!=='running')await this.context.resume();
      if(welcome&&!this.awakened&&this.canPlay()){this.awakened=true;this.play('wake',true);}
    }catch{/* No audio device or autoplay permission: silent fallback. */}
  }
  play(cue:Cue,priority=false):boolean{
    if(!this.canPlay()||!this.context||this.context.state!=='running')return false;
    const now=performance.now();
    if(!priority&&this.source&&now-this.last<220)return false;
    try{
      this.stop();const ctx=this.context,samples=makeCueSamples(cue),buffer=ctx.createBuffer(1,samples.length,cueSampleRate);
      buffer.getChannelData(0).set(samples);const source=ctx.createBufferSource(),gain=ctx.createGain();
      source.buffer=buffer;gain.gain.value=this.settings.volume/100;source.connect(gain);gain.connect(ctx.destination);
      this.source=source;this.gain=gain;this.last=now;
      source.onended=()=>{source.disconnect();gain.disconnect();if(this.source===source){this.source=null;this.gain=null;}};source.start();return true;
    }catch{this.stop();return false;}
  }
  async preview(){await this.activate();return this.play('hello',true);}
  hide(){this.stop();void this.context?.suspend().catch(()=>{});}
  stop(){const source=this.source,gain=this.gain;this.source=null;this.gain=null;if(source){try{source.stop();}catch{}source.disconnect();}gain?.disconnect();}
  dispose(){this.disposed=true;this.stop();void this.context?.close().catch(()=>{});this.context=null;}
}
