import React,{useState} from 'react';
import type {CompanionPreferences,CompanionAlivePreferences} from '../../../../packages/contracts/companion.ts';
import {companionDefaults,COMPANION_MIN_SIZE,COMPANION_MAX_SIZE} from '../../../../packages/contracts/companion.ts';
import type {Language} from '../../../../packages/contracts/deployment.ts';
import face from '../branding/pocket-logo.png';
import {neuroClips} from './neuro-assets.ts';
import {companionDisplaySize} from './playground.ts';

export function CompanionSettings({value:p,change,alive,changeAlive,previewSound,language}:{value:CompanionPreferences;change:(v:CompanionPreferences)=>void;alive:CompanionAlivePreferences;changeAlive:(v:CompanionAlivePreferences)=>void;previewSound:()=>Promise<boolean>;language:Language}){
  const tr=(en:string,fr:string)=>language==='fr'?fr:en;
  const [previewResult,setPreviewResult]=useState('');
  const setAlive=(patch:Partial<CompanionAlivePreferences>)=>{setPreviewResult('');changeAlive({...alive,...patch});};
  function set(patch:Partial<CompanionPreferences>){change({...p,...patch});}
  function toggle(field:'enabled'|'reduced',label:string){
    return <label className="setting"><span>{label}</span><input type="checkbox" checked={p[field]} onChange={e=>set({[field]:e.target.checked})}/></label>;
  }
  function level(field:'size'|'intensity'|'frequency',label:string,min=0,max=100){
    return <label className="setting"><span>{label}</span><span className="pocky-setting">
      <input type="range" min={min} max={max} step={field==='size'?4:5} value={p[field]} onChange={e=>set({[field]:e.target.valueAsNumber})}/>
      <output>{field==='size'?companionDisplaySize(p[field]):p[field]}{field==='size'?' px':'%'}</output>
    </span></label>;
  }
  return <section className="pane pocky-settings">
    <div className="pocky-intro"><img src={face} alt="" width="68" height="51"/>
      <div><strong>NEURO</strong><p>{tr('Your local companion stays to the left of his latest reply. Click to wave or double-click to jump. The red visor indicates a refusal. A local safety block is labelled separately.','Votre compagnon local reste à gauche de sa dernière réponse. Cliquez pour saluer ou double-cliquez pour sauter. La visière rouge indique un refus. Un blocage de sécurité local est indiqué séparément.')}</p></div>
    </div>
    {!neuroClips&&<p role="status">{tr('The approved animation files are missing. Only the static NEURO emblem is available.','Les fichiers d’animation approuvés sont manquants. Seul l’emblème NEURO statique est disponible.')}</p>}
    {toggle('enabled',tr('Show NEURO','Afficher NEURO'))}
    <fieldset disabled={!p.enabled}>
      {level('size',tr('Avatar size','Taille de l’avatar'),COMPANION_MIN_SIZE,COMPANION_MAX_SIZE)}
      <label className="setting"><span>{tr('Idle floating','Flottement au repos')}</span>
        <select value={p.roam?'roam':'fixed'} onChange={e=>set({roam:e.target.value==='roam'})}>
          <option value="roam">{tr('Gentle floating beside reply','Flotter doucement près de la réponse')}</option>
          <option value="fixed">{tr('No decorative floating','Sans flottement décoratif')}</option>
        </select>
      </label>
      {level('intensity',tr('Animation intensity','Intensité des animations'))}
      {level('frequency',tr('Idle movement frequency','Fréquence des mouvements au repos'))}
      <label className="setting"><span>{tr('Performance mode','Mode de performance')}</span>
        <select value={p.performance} onChange={e=>set({performance:e.target.value as CompanionPreferences['performance']})}>
          <option value="auto">{tr('Automatic','Automatique')}</option>
          <option value="eco">{tr('Low power','Économie d’énergie')}</option>
          <option value="smooth">{tr('Smooth motion','Mouvements fluides')}</option>
        </select>
      </label>
      {toggle('reduced',tr('Reduce motion','Réduire les animations'))}
      <h3>{tr('Personality and sound','Personnalité et sons')}</h3>
      <label className="setting"><span>{tr('Personality','Personnalité')}</span><select value={alive.personality} onChange={e=>setAlive({personality:e.target.value as CompanionAlivePreferences['personality']})}>
        <option value="quiet">{tr('Quiet','Calme')}</option><option value="friendly">{tr('Friendly','Amical')}</option><option value="playful">{tr('Playful','Joueur')}</option>
      </select></label>
      <label className="setting"><span>{tr('Interactive gestures','Gestes interactifs')}</span><input type="checkbox" checked={alive.interactive} onChange={e=>setAlive({interactive:e.target.checked})}/></label>
      <label className="setting"><span>{tr('Sound effects','Effets sonores')}</span><input type="checkbox" checked={alive.sound} onChange={e=>setAlive({sound:e.target.checked})}/></label>
      <label className="setting"><span>{tr('Sound volume','Volume sonore')}</span><span className="pocky-setting"><input type="range" min={0} max={100} step={5} value={alive.volume} disabled={!alive.sound} onChange={e=>setAlive({volume:e.target.valueAsNumber})}/><output>{alive.volume}%</output></span></label>
      <label className="setting"><span>{tr('Mute while processing','Couper le son pendant le traitement')}</span><input type="checkbox" checked={alive.muteWhileProcessing} disabled={!alive.sound} onChange={e=>setAlive({muteWhileProcessing:e.target.checked})}/></label>
      <div className="setting"><button className="secondary" type="button" disabled={!alive.sound||alive.volume===0} onClick={()=>void previewSound().then(ok=>setPreviewResult(ok?tr('Sound cue started','Lecture du son démarrée'):tr('Sound unavailable or muted','Son indisponible ou coupé')))}>{tr('Test sound','Tester le son')}</button><small role="status">{previewResult}</small></div>
      <div className="setting"><span>{tr('NEURO yields to controls, even in fixed mode.','Même en position fixe, NEURO laisse les commandes accessibles.')}</span>
        <button type="button" className="secondary" onClick={()=>set({x:companionDefaults.x,y:companionDefaults.y})}>{tr('Reset position','Réinitialiser la position')}</button>
      </div>
    </fieldset>
    <small>{tr('Save preferences to keep these settings on this drive. System motion preferences take priority.','Enregistrez vos préférences pour les conserver sur cette clé. Les paramètres de mouvement du système sont prioritaires.')}</small>
  </section>;
}

