// Only enumerated activity markers and normalized display settings cross the existing bridge.
export const tasks=['request','search','pdf','word','sheet','folder','report','create'] as const;
export type Task=typeof tasks[number];
export type Reaction='complete'|'cancelled'|'error';
export type ActivitySnapshot={
  task: Task|null;
  revision: number;
  reaction: Reaction|null;
  finished: Task|null;
};
export interface CompanionPreferences {
  enabled:boolean;
  size:number;
  intensity:number;
  frequency:number;
  performance:'auto'|'eco'|'smooth';
  roam:boolean;
  reduced:boolean;
  x:number;
  y:number;
}
export const companionDefaults:CompanionPreferences={
  enabled:true,size:96,intensity:65,frequency:35,performance:'auto',roam:true,reduced:false,x:.76,y:.56
};
export function validCompanion(input:unknown):CompanionPreferences{
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid companion settings');
  const v=input as CompanionPreferences;
  const bounded=(n:number,min:number,max:number)=>Number.isFinite(n)&&n>=min&&n<=max;
  if(Object.keys(v).length!==Object.keys(companionDefaults).length||
    Object.keys(companionDefaults).some(k=>!Object.hasOwn(v,k))||
    ![v.enabled,v.roam,v.reduced].every(b=>typeof b==='boolean')||
    !['auto','eco','smooth'].includes(v.performance)||!bounded(v.size,52,152)||
    !bounded(v.intensity,0,100)||!bounded(v.frequency,0,100)||!bounded(v.x,0,1)||!bounded(v.y,0,1))
    throw Error('Invalid companion settings / Réglages du compagnon invalides');
  return {...v};
}

