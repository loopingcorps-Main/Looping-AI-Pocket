import React,{useLayoutEffect,useRef} from 'react';
import type {CompanionPreferences,CompanionAlivePreferences} from '../../../../packages/contracts/companion.ts';
import type {Language} from '../../../../packages/contracts/deployment.ts';
import {PockyState,type Signal} from './behavior.ts';
import {enterPlayground} from './scene.ts';
import face from '../branding/pocket-logo.png';
import {neuroClips} from './neuro-assets.ts';
import './pocky.css';

export function PockyLabel({enabled}:{enabled:boolean}){
  return <span className="pocky-label">{enabled&&<img alt="" width="32" height="24" src={face}/>}NEURO</span>;
}

export function NeuroWelcomeHelmet(){return <div className="neuro-welcome-helmet" aria-hidden="true"/>;}

export function NeuroFloatingCompanion(props:React.ComponentProps<typeof Pocky>){
  if(!props.config.enabled||props.suspended)return null;
  return <div className="neuro-stage neuro-follow"><Pocky {...props} followReply/></div>;
}

export function Pocky({config,alive,chirp,signal,language,onMove,suspended,anchored=false,followReply=false}:{
  suspended:boolean;config:CompanionPreferences;alive:CompanionAlivePreferences;chirp:()=>void;signal:Signal;language:Language;onMove:(x:number,y:number)=>void;anchored?:boolean;followReply?:boolean
}){
  const button=useRef<HTMLButtonElement>(null);
  const scene=useRef<ReturnType<typeof enterPlayground>|null>(null);
  const values=useRef({config,onMove,alive,chirp});
  const fsm=useRef<PockyState|null>(null);
  useLayoutEffect(()=>{values.current={config,onMove,alive,chirp};},[config,onMove,alive,chirp]);
  useLayoutEffect(()=>{
    if(suspended||!button.current||!config.enabled)return;
    fsm.current??=new PockyState(performance.now());
    const view=enterPlayground(button.current,fsm.current,()=>values.current.config,(x,y)=>values.current.onMove(x,y),()=>values.current.alive,()=>values.current.chirp());
    scene.current=view;
    return ()=>{view.destroy();scene.current=null};
  },[config.enabled,suspended]);
  useLayoutEffect(()=>scene.current?.onChange(),[config,alive]);
  useLayoutEffect(()=>scene.current?.update(signal),[signal.state,signal.generation,signal.loading,signal.busy,signal.error,
    signal.documentPhase,signal.policyRefusalId,signal.activity?.revision,signal.activity?.task,signal.activity?.reaction,config.enabled,suspended]);
  if(!config.enabled||suspended)return null;
  const label=language==='fr'?'NEURO · Cliquez pour saluer. Déplacez-moi par glissement ou avec les flèches.':'NEURO · Click to wave. Drag or use arrow keys to move.';
  const nativeDrag=anchored&&document.documentElement.dataset.nativeOverlay==='true';
  const accessibleLabel=followReply?(neuroClips?(language==='fr'?'NEURO - Cliquez pour saluer.':'NEURO - Click to wave.'):(language==='fr'?'Emblème NEURO - animations indisponibles.':'NEURO emblem - animation assets unavailable.')):!neuroClips?(language==='fr'?'Emblème NEURO — animations indisponibles. Déplacez-le par glissement ou avec les flèches.':'NEURO emblem — animation assets unavailable. Drag or use arrow keys to move.'):nativeDrag?(language==='fr'?'NEURO — Faites-moi glisser sur le bureau.':'NEURO — Drag me across your desktop.'):(anchored?(language==='fr'?'NEURO — Cliquez pour saluer.':'NEURO — Click to wave.'):label);
  const interactionLabel=followReply&&neuroClips?(alive.interactive?(language==='fr'?'NEURO — Cliquez pour saluer, double-cliquez ou Maj+Entrée pour sauter.':'NEURO — Click to wave, double-click or Shift+Enter to jump.'):(language==='fr'?'NEURO — Gestes interactifs désactivés.':'NEURO — Interactive gestures disabled.')):accessibleLabel;
  return <button type="button" className="pocky neuro-companion" data-asset={neuroClips?'present':'missing'} ref={button} data-pocky="" aria-label={interactionLabel} title={interactionLabel}>
    <span className="pocky-body" aria-hidden="true">
      <span className="pocky-rig"/>
      <svg className="neuro-props" viewBox="0 0 100 100" fill="none" stroke="#50e0ff" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
        <g className="neuro-page"><rect x="41" y="46" width="32" height="37" rx="3" fill="#0a4258" fillOpacity=".9"/><path d="M47 54h19M47 61h19M47 68h13M47 75h16"/></g>
        <g className="neuro-folder"><path d="M25 57h18l5 6h27l-4 22H26z" fill="#10445d"/><path d="M26 67h50l-5 18H26z" fill="#13617b" fillOpacity=".85"/></g>
        <g className="neuro-glass"><circle cx="70" cy="45" r="13" fill="#133e53" fillOpacity=".55"/><circle cx="70" cy="45" r="9" strokeOpacity=".65"/><path d="m62 56-12 15" strokeWidth="4" strokeLinecap="round"/></g>
        <g className="neuro-keyboard"><path d="m21 69 52-4 12 15-54 8z" fill="#104458" fillOpacity=".94"/><path d="m29 72 43-3m-39 9 42-5m-38 9 40-5m-41-7 8 12m2-13 8 12m2-13 8 12m2-13 8 12"/></g>
        <g className="neuro-data"><circle cx="18" cy="41" r="2" fill="#50e0ff"/><circle cx="83" cy="34" r="2.6" fill="#50e0ff"/><circle cx="74" cy="17" r="2" fill="#50e0ff"/><path d="M19 48l4 5-3 5m59-12 4 4-4 4" strokeOpacity=".8"/></g>
      </svg><span className="pocky-reaction"/><span className="neuro-idle-cube" aria-hidden="true"/>
    </span>
  </button>;
}

