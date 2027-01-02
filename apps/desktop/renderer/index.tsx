import React, { useEffect, useRef, useState } from 'react';
import {isSessionUnavailable,isSessionClosed} from '../../../packages/contracts/local-session';
import { createRoot } from 'react-dom/client';
import { translate } from '../../../packages/contracts/localization';
import { DEPLOYMENT_PROFILES } from '../../../packages/contracts/deployment';
import type { Language } from '../../../packages/contracts/deployment';
import type { PocketAPI, Status, Theme } from '../../../packages/contracts/pocket';
import { PERFORMANCE_PROFILES } from '../../../packages/contracts/hardware';
import type { PerformanceProfile } from '../../../packages/contracts/hardware';
import { ModelManager } from './model-manager';
import {companionDefaults,companionAliveDefaults,type CompanionPreferences,type CompanionAlivePreferences} from '../../../packages/contracts/companion';
import {NeuroAudio} from './companion/sound';
import {CompanionSettings} from './companion/settings';
import { ConversationWorkspace } from './conversation-workspace';
import { PrivacyCleanup } from './privacy-cleanup';
import './style.css';
declare global { interface Window { pocket: PocketAPI } }

const steps = ['Welcome','Locate workspace','Validate storage','Privacy preferences','Initialise workspace','Open AI Chat'];

const profileLabels: Record<PerformanceProfile, string> = {
  automatic: 'Automatic', 'cpu-only': 'CPU only', balanced: 'Balanced',
  'maximum-gpu': 'Maximum GPU performance', 'low-memory': 'Low-memory mode'
};

function HardwarePanel({ status, language }: { status: Status; language: Language }) {
  const t = (text: string) => translate(language, text);
  const { hardware, backends, recommendation } = status;
  const bytes = (value: number | null) => value === null ? t('Unavailable') : new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(value / 1073741824) + ' GiB';
  const percentage = (value: number | null) => value === null ? t('Unavailable') : `${value.toLocaleString(language)}%`;
  const percent = hardware.cpu.utilizationPercent;
  return <section className="pane hardware-panel">
    <div className="hardware-heading"><div><h2>{t('Hardware and resources')}</h2><small>{t('Last sampled')} · {new Date(hardware.sampledAt).toLocaleTimeString(language)}</small></div><span className="badge">{t('Local measurements')}</span></div>
    <div className="resource-grid">
      <div className="resource">
        <small>{t('CPU utilization')}</small><strong>{percentage(percent)}</strong>
        {percent !== null && <meter aria-label={t('CPU utilization')} min={0} max={100} value={percent}/>}
        <span>{hardware.cpu.model ?? t('Unavailable')}</span>
        <span>{hardware.cpu.logicalCores ?? t('Unavailable')} {t('Logical cores')} · {hardware.cpu.availableParallelism ?? t('Unavailable')} {t('Available for scheduling')}</span>
      </div>
      <div className="resource">
        <small>{t('Free system RAM')}</small><strong>{bytes(hardware.memory.freeBytes)}</strong>
        <span>{t('Total system RAM')} · {bytes(hardware.memory.totalBytes)}</span>
        {hardware.memory.totalBytes !== null && hardware.memory.freeBytes !== null && hardware.memory.totalBytes > 0 && <meter aria-label={t('Free system RAM')} min={0} max={hardware.memory.totalBytes} value={hardware.memory.freeBytes}/>}
        <span>{t('Pocket process working sets')} · {bytes(hardware.applicationWorkingSetBytes)}</span>
      </div>
      <div className="resource"><small>{t('Available storage')}</small><strong>{bytes(status.storageBytes)}</strong><span>{t('Current workspace volume')}</span><span className="path">{status.root}</span></div>
    </div>
    <div className="graphics-panel">
      <h3>{t('GPU devices')} <span className="badge">{hardware.graphics.state === 'pending' ? t('Detecting…') : hardware.graphics.state === 'unavailable' ? t('Unavailable') : hardware.graphics.devices.length}</span></h3>
      <div className="gpu-grid">
        {hardware.graphics.devices.map((device, index) => <div key={`${device.vendorId}-${device.deviceId}-${index}`} className="resource">
          <b>{device.name ?? device.vendor}</b>
          <span>{t('Graphics entry')} {index + 1} · {device.vendorId.toString(16).padStart(4, '0')}:{device.deviceId.toString(16).padStart(4, '0')}</span>
          {device.active === true && <span>{t('Active graphics device')}</span>}
          <span>{t('Driver')} · {device.driverVersion ?? t('Unavailable')}</span>
          {device.vendorId !== 0x10de && <><span>{t('Dedicated VRAM')} · {bytes(device.dedicatedMemoryBytes)}</span><span>{t('GPU utilization')} · {t('Unavailable')}</span></>}
        </div>)}
      </div>
      {hardware.graphics.devices.some(device => device.vendorId === 0x10de) && <div className="driver-panel">
        <h3>{t('NVIDIA driver measurements')}</h3>
        {hardware.nvidia.state === 'measured' ? <>
          <small>{t('Last sampled')} · {hardware.nvidia.sampledAt && new Date(hardware.nvidia.sampledAt).toLocaleTimeString(language)}</small>
          <div className="gpu-grid">{hardware.nvidia.devices.map(device => <div className="resource" key={device.index}>
            <b>{device.name ?? 'NVIDIA'} · GPU {device.index}</b><span>10de:{device.deviceId.toString(16).padStart(4, '0')}</span>
            <span>{t('Dedicated VRAM')} · {bytes(device.dedicatedMemoryBytes)}</span><span>{t('Used VRAM')} · {bytes(device.usedMemoryBytes)}</span>
            <span>{t('GPU utilization')} · {percentage(device.utilizationPercent)}</span>
            {device.utilizationPercent !== null && <meter aria-label={`${t('GPU utilization')} GPU ${device.index}`} min={0} max={100} value={device.utilizationPercent}/>}
            <span>{t('Driver')} · {device.driverVersion ?? t('Unavailable')}</span>
          </div>)}</div>
        </> : <p>{t(hardware.nvidia.state === 'pending' ? 'Detecting…' : hardware.nvidia.state === 'disabled' ? 'Driver monitoring disabled' : 'Unavailable')}</p>}
      </div>}
    </div>
    <div className="compatibility-grid">
      {backends.map(backend => <div className="backend" key={backend.name}><div><b>{backend.name}</b><span className="badge">{t(backend.state === 'candidate' ? 'Candidate · unverified' : backend.state === 'unknown' ? 'Assessment unavailable' : 'Outside current target')}</span></div><small>{t(backend.detail)}</small></div>)}
    </div>
    <div className="recommendation"><h3>{t('Estimated starting configuration')}</h3>
      <dl><dt>{t('Performance profile')}</dt><dd>{t(profileLabels[recommendation.profile])}</dd>
        <dt>{t('Proposed mode')}</dt><dd>{t(profileLabels[recommendation.effectiveProfile])}</dd>
        <dt>{t('Preferred baseline')}</dt><dd>{recommendation.preferredBackend}</dd><dt>{t('CPU threads')}</dt><dd>{recommendation.threads ?? t('Unavailable')}</dd>
        <dt>{t('Context tokens')}</dt><dd>{recommendation.contextTokens.toLocaleString(language)}</dd><dt>{t('GPU offload proposal')}</dt><dd>{t(recommendation.gpuOffload === 'none' ? 'Disabled' : recommendation.gpuOffload === 'balanced' ? 'Balanced' : 'Maximum')}</dd>
        <dt>{t('GPU layers')}</dt><dd>{recommendation.gpuLayers === null ? t('Determine after model validation') : recommendation.gpuLayers}</dd>
        <dt>{t('Estimated memory budget')}</dt><dd>{bytes(recommendation.estimatedMemoryBudgetBytes)}</dd><dt>{t('Estimated dedicated GPU budget')}</dt><dd>{bytes(recommendation.estimatedGpuBudgetBytes)}</dd>
      </dl><p>{t('Estimates reserve system memory. Actual model allocation and engine initialization must be verified before inference.')}</p>
    </div>
  </section>;
}

function EnginePanel({ status, language }: { status: Status; language: Language }) {
  const t = (text: string) => translate(language, text);
  return <section className="pane"><h2>{t('Runtime availability')}</h2>{status.engines.map(engine => <div className="engine" key={engine.name}><b>{engine.name}</b><small>{t(engine.role)} · {t(engine.availability)}</small>{engine.relativeExecutable && <small className="path">{engine.relativeExecutable}</small>}</div>)}<p>{t('Engine files are detected locally. Inference adapters and runtime validation are pending.')}</p></section>;
}

function App() {
  const [status,setStatus] = useState<Status|null>(null);
  const [step,setStep] = useState(0);
  const [theme,setTheme] = useState<Theme>('dark');
  const [language,setLanguage] = useState<Language>('en');
  const [companion,setCompanion]=useState<CompanionPreferences>(companionDefaults);
  const [companionAlive,setCompanionAlive]=useState<CompanionAlivePreferences>(companionAliveDefaults);
  const audioRef=useRef<NeuroAudio|null>(null);
  audioRef.current??=new NeuroAudio();
  const audio=audioRef.current;
  const [diagnostics,setDiagnostics] = useState(false);
  const [performanceProfile,setPerformanceProfile] = useState<PerformanceProfile>('automatic');
  const [nvidiaMonitoring,setNvidiaMonitoring] = useState(true);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  type ShutdownPhase='running'|'closing'|'closed'|'disconnected'|'uncertain';
  const [phase,setPhase]=useState<ShutdownPhase>('running');
  const phaseRef=useRef<ShutdownPhase>('running');
  const refreshing=useRef(false);
  const closing=phase!=='running';
  function transition(next:ShutdownPhase){phaseRef.current=next;setPhase(next);}
  function statusError(error:unknown){
    if(phaseRef.current!=='running')return;
    if(isSessionClosed(error))transition('closed');
    else if(isSessionUnavailable(error))transition('disconnected');
    else setError(String(error));
  }
  const t = (text:string) => translate(language,text);
  const formatBytes = (bytes:number|null) => bytes === null ? t('Unavailable') : new Intl.NumberFormat(language,{maximumFractionDigits:1}).format(bytes/1073741824)+' GiB';
  async function refresh(){
    if(phaseRef.current!=='running'||refreshing.current)return;
    refreshing.current=true;
    try{const next=await window.pocket.status();if(phaseRef.current==='running')setStatus(next);}
    catch(error){statusError(error);}finally{refreshing.current=false;}
  }
  useEffect(()=>{
    let live=true;
    window.pocket.status().then(s=>{
      if(!live||phaseRef.current!=='running')return;

      setStatus(s);setCompanion(s.preferences.companion??companionDefaults);setCompanionAlive(s.preferences.companionAlive??companionAliveDefaults);setTheme(s.preferences.theme);setDiagnostics(s.preferences.diagnostics);
      setPerformanceProfile(s.preferences.performanceProfile??'automatic');setNvidiaMonitoring(s.preferences.nvidiaMonitoring!==false);
      setLanguage(s.preferences.language??DEPLOYMENT_PROFILES[s.deploymentProfile].defaultLanguage);
    }).catch(error=>{if(live)statusError(error);});
    return ()=>{live=false;};
  },[]);
  const hasStatus=status!==null;
  const audioAllowed=!!(status?.deploymentProfile==='personal'&&status.protectedStorage&&companion.enabled&&status.preferences.setupComplete);
  useEffect(()=>{
    audio.configure(companionAlive,audioAllowed);
  },[audio,companionAlive,audioAllowed]);
  useEffect(()=>{
    const activate=()=>{void audio.activate(true);};
    const visibility=()=>{if(document.hidden)audio.hide();};
    document.addEventListener('pointerdown',activate,{passive:true});document.addEventListener('keydown',activate);document.addEventListener('visibilitychange',visibility);
    return ()=>{document.removeEventListener('pointerdown',activate);document.removeEventListener('keydown',activate);document.removeEventListener('visibilitychange',visibility);audio.dispose();};
  },[audio]);
  useEffect(()=>{if(!hasStatus||phase!=='running')return;const timer=setInterval(()=>void refresh(),3000);return ()=>clearInterval(timer);},[hasStatus,phase]);
  useEffect(() => { document.documentElement.dataset.theme=theme; document.documentElement.lang=language; document.title=language==='fr'?'Pocket NEURO – Édition personnelle':'Pocket NEURO – Personal Edition'; },[theme,language]);
  async function save(setup:boolean) {
    setBusy(true);setError('');
    try {
      const preferences={theme,diagnostics,language,performanceProfile,nvidiaMonitoring,...(status?.deploymentProfile==='personal'?{companion,companionAlive}:{})};
      const next=await (setup?window.pocket.initialize(preferences):window.pocket.preferences(preferences));
      setStatus(next);if(setup)setStep(5);
    } catch(e){setError(String(e));} finally{setBusy(false);}
  }
  async function eject(){
    if(phaseRef.current!=='running')return;
    audio.play('shutdown',true);
    setError('');transition('closing');
    try{
      const result=await window.pocket.prepareEject();
      if(!result||typeof result.ready!=='boolean'){transition('uncertain');return;}
      if(result.ready){transition('closed');return;}
      setError(result.error||t('Unable to prepare workspace'));
      transition(result.closing?'uncertain':'running');
    }catch(error){setError(isSessionUnavailable(error)?'':String(error));transition('uncertain');}
  }
  const generalSettings=<>
    <div className="setting"><div><strong>{t('Appearance')}</strong><p>{t('Choose the workspace theme.')}</p></div><select aria-label={t('Theme')} value={theme} onChange={e=>setTheme(e.target.value as Theme)}><option value="dark">{t('Midnight')}</option><option value="light">{t('Daylight')}</option></select></div>
    <div className="setting"><div><strong>{t('Language')}</strong><p>{t('Choose the interface language.')}</p></div><select aria-label={t('Language')} value={language} onChange={e=>setLanguage(e.target.value as Language)}><option value="en">{t('English')}</option><option value="fr">{t('French')}</option></select></div>
  </>;
  const privacySettings=<><div className="setting"><div><strong>{t('Local diagnostics')}</strong><p>{t('Write structured application events to your workspace.')}</p></div><input type="checkbox" aria-label={t('Enable local diagnostics')} checked={diagnostics} onChange={e=>setDiagnostics(e.target.checked)}/></div>
  </>;
  const advancedSettings=<><div className="setting"><div><strong>{t('Performance profile')}</strong><p>{t('Choose proposed AI settings. Engine compatibility still requires validation.')}</p></div><select aria-label={t('Performance profile')} value={performanceProfile} onChange={e=>setPerformanceProfile(e.target.value as PerformanceProfile)}>{PERFORMANCE_PROFILES.map(profile=><option value={profile} key={profile}>{t(profileLabels[profile])}</option>)}</select></div>
    {status?.deploymentProfile==='personal'&&<div className="setting"><div><strong>{t('NVIDIA driver monitoring')}</strong><p>{t('Read GPU measurements from the installed driver when available.')}</p></div><input type="checkbox" aria-label={t('NVIDIA driver monitoring')} checked={nvidiaMonitoring} onChange={e=>setNvidiaMonitoring(e.target.checked)}/></div>}
  </>;
  const networkSettings=<><div className="setting"><div><strong>{t('Network policy')}</strong><p>{status?.deploymentProfile==='institutional'?t('External requests are blocked by the application.'):language==='fr'?'Hors ligne par défaut. Seuls les téléchargements GGUF et les mises à jour GitHub peuvent être autorisés dans leurs panneaux respectifs. Le chat et les projets restent hors ligne.':'Offline by default. Only GGUF downloads and GitHub updates can be authorised in their respective panels. Chat and projects remain offline.'}</p></div><span className="badge">{language==='fr'?'Accès limité':'Restricted access'}</span></div>
  </>;
  const settings=<>{generalSettings}{privacySettings}{advancedSettings}{networkSettings}</>;
  if(phase!=='running')return <main className="shutdown-view" role="status" aria-live="polite"><section className="pane shutdown-card"><div className="logo" aria-hidden="true"/><h1>{t(phase==='closing'?'Closing Pocket…':phase==='closed'?'Pocket is closed':phase==='disconnected'?'Local Pocket session disconnected':'Shutdown could not be confirmed')}</h1><p>{t(phase==='closing'?'Saving your workspace and stopping local AI services. Please wait.':phase==='closed'?'Local services have stopped. Close this window, wait for the launcher to finish, then safely eject your USB.':'Close this window and check that the launcher has finished before ejecting your USB. Reopen Pocket from the USB to continue.')}</p>{phase==='uncertain'&&error&&<p role="alert" className="alert">{error}</p>}</section></main>;
  if(!status)return <main className="loading" role="status">{error||t('Checking portable workspace…')}</main>;
  const institutional=status.deploymentProfile==='institutional';
  const wizard=!status.preferences.setupComplete||step===5;
  if(!wizard)return <ConversationWorkspace companion={companion} companionAlive={companionAlive} neuroAudio={audio} onCompanionMove={(x,y)=>setCompanion(v=>({...v,x,y}))} status={status} language={language} closing={closing} appError={error||status.error||undefined} save={()=>void save(false)} eject={()=>void eject()} settings={{
    General:<><section className="pane">{generalSettings}<div className="setting"><strong>{t('Startup behaviour')}</strong><span>{t('Open AI Chat')}</span></div></section>{!institutional&&<CompanionSettings value={companion} change={setCompanion} alive={companionAlive} changeAlive={setCompanionAlive} previewSound={()=>audio.preview()} language={language}/>}</>,
    'AI Models':<ModelManager status={status} language={language}/>,
    'Privacy and Security':<section className="pane">{privacySettings}{networkSettings}{status.personalProfile&&<p>{t('Active profile')}: <strong>{status.personalProfile.name}</strong> · {t('Close and relaunch Pocket to add, rename, delete or switch profiles.')}</p>}<dl><dt>{t('Profile location')}</dt><dd className="path">{status.policy.profile}</dd><dt>{t('Temporary files')}</dt><dd className="path">{status.policy.temporary}</dd><dt>{t('Renderer session')}</dt><dd>{t(status.policy.session)}</dd><dt>{t('Data storage')}</dt><dd className="path">{status.root}</dd></dl><p>{t(status.protectedStorage?'Password-protected USB storage. Conversations, project files and reports are encrypted. Exported copies are readable by other software.':'Project records are currently unencrypted. Use fictional data only.')}</p><PrivacyCleanup language={language} locked={institutional} browserTest={status.runtimeMode==='browser-test'}/></section>,
    Advanced:<><section className="pane">{advancedSettings}</section><HardwarePanel status={status} language={language}/><EnginePanel status={status} language={language}/><section className="pane"><h2>{t('Application processes')}</h2><div className="processes">{status.processes.map(p=><span key={p.pid}>{p.type} · PID {p.pid}</span>)}</div></section></>
  }}/>;
  return <div className="app">
    <aside><div className="brand"><div className="logo" aria-hidden="true"/><div><b>Pocket NEURO</b><small>LOOPING CORPS</small></div></div>
      <div className="sidebar-caption">{t(institutional?'Institutional Edition':'Personal Edition')}</div>
      <nav><span className="sidebar-caption">{t('Setup')}</span></nav>
      <div className="side-bottom"><div className="connection"><i/>{t('Offline mode')}</div><button className="eject" disabled={closing} onClick={eject}>⏏ {t(institutional?'Close application':'Close and prepare to eject')}</button><small>{t('Version')} {status.version}</small></div>
    </aside>
    <main><header><div className="crumb">Pocket <span> / </span> {t('Setup')}</div><span className="badge">{t(status.valid?'Workspace detected':'Workspace problem')}</span></header>
    {institutional&&<div className="alert" role="status">{t('Institutional configuration preview. Individual authentication and approved deployment are required before operational use.')}</div>}
    {error&&<div className="alert" role="alert">{error}</div>}{status.error&&<div className="alert" role="alert">{status.error}</div>}
    {closing&&<div className="alert" role="status">{t('Closing application. Wait until all Pocket processes exit before using the OS eject control.')}</div>}
    <section className="wizard pane"><div className="eyebrow">{t('GET STARTED')}</div><h1>{t(steps[step])}</h1><div className="stepbar">{steps.map((label,i)=><div key={label} className={i===step?'current':i<step?'done':''}><span>{i+1}</span><small>{t(label)}</small></div>)}</div>
      {step===0&&<><h2>{t('Your intelligence. Your workspace.')}</h2><p>{t(institutional?'Institutional configuration preview. Individual authentication and approved deployment are required before operational use.':'Set up a portable, private desktop environment. This foundation runs locally and requires no account.')}</p></>}
      {step===1&&<><h2>{t('Workspace located')}</h2><p className="path">{status.root}</p><p>{t('Manifest ID')}: {status.workspaceId}</p></>}
      {step===2&&<><h2>{t('Storage inspection')}</h2><div className="setting"><span>{t('Available storage')}</span><strong>{formatBytes(status.storageBytes)}</strong></div><div className="setting"><span>{t('Workspace validation')}</span><strong>{t(status.valid?'Manifest and volume accessible':'Validation failed')}</strong></div><div className="setting"><span>{t('Total system RAM')}</span><strong>{formatBytes(status.hardware.memory.totalBytes)}</strong></div><div className="setting"><span>{t('CPU architecture')}</span><strong>{status.architecture}</strong></div><p>{t('Initialisation repeats write and free-space checks.')}</p></>}
      {step===3&&settings}
      {step===4&&<><h2>{t('Initialise your directories')}</h2><p>{t('Create the remaining workspace folders and save your preferences.')}</p></>}
      {step===5&&<><h2>{t('Your workspace is ready')}</h2><p>{t('Directory integrity')}: {t(status.initialized?'Verified':'Incomplete')}. {t('Document analysis and native inference are awaiting validation.')}</p></>}
      <div className="actions">{step>0&&step<5&&<button className="secondary" onClick={()=>setStep(step-1)}>{t('Back')}</button>}<button className="primary" disabled={busy||!status.valid} onClick={()=>step===4?save(true):step===5?setStep(0):setStep(step+1)}>{t(busy?'Initialising…':step===4?'Initialise workspace':step===5?'Open AI Chat':'Continue')}</button></div>
    </section>
    <footer>{t('Local workspace')} · {t(status.valid?'Connected':'Unavailable')} <span>Pocket NEURO</span></footer></main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
