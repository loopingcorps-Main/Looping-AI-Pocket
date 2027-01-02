import type {Pose} from './behavior.ts';
export type NeuroClipName='idle'|'walking'|'reading'|'searching'|'thinking'|'working'|'success'|'error'|'sleeping'|'folder'|'cancelled'|'embedding'|'summarising'|'idle_look'|'wake_up'|'listening'|'turn'|'wave'|'refusal';
export type NeuroClip={frames:number;fps:number;src:string;bakedProps?:boolean;oneShot?:boolean};
declare const __NEURO_CLIPS__:Partial<Record<NeuroClipName,NeuroClip>>|null;
// Injected at build time, never fetched from a remote address or loaded as code.
export const neuroClips=typeof __NEURO_CLIPS__==='undefined'?null:__NEURO_CLIPS__;
export function clipName(pose:Pose):NeuroClipName{
  switch(pose){
    case 'walk':return 'walking';
    case 'pdf':case 'word':case 'sheet':case 'reading':return 'reading';
    case 'search':case 'ranking':return 'searching';
    case 'embedding':return 'embedding';
    case 'summarising':return 'summarising';
    case 'request':case 'load':return 'thinking';
    case 'reply':case 'generating':case 'report':case 'create':return 'working';
    case 'success':case 'hop':return 'success';
    case 'confused':return 'error';
    case 'refusal':return 'refusal';
    case 'nap':return 'sleeping';
    case 'folder':return 'folder';
    case 'close':return 'cancelled';
    case 'look':return 'idle_look';
    case 'wake':case 'stretch':return 'wake_up';
    case 'play':return 'idle_look';
    case 'hello':return 'wave';
    case 'observe':return 'listening';
    case 'sit':return 'sleeping';
    default:return 'idle';
  }
}
export function getClip(pose:Pose){
  const name=clipName(pose);
  const fallback:Partial<Record<NeuroClipName,NeuroClipName>>={folder:'reading',cancelled:'idle',embedding:'thinking',summarising:'thinking',idle_look:'idle',wake_up:'idle',wave:'idle',listening:'idle',turn:'walking'};
  return neuroClips?.[name]??neuroClips?.[fallback[name]??name];
}
