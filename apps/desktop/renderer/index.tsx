import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { navigation, translate } from '../../../packages/contracts/localization';
import { DEPLOYMENT_PROFILES } from '../../../packages/contracts/deployment';
import type { Language } from '../../../packages/contracts/deployment';
import type { PocketAPI, Section, Status, Theme } from '../../../packages/contracts/pocket';
import './style.css';
declare global { interface Window { pocket: PocketAPI } }

const glyphs: Record<Section,string> = { Home:'⌂','AI Chat':'◉',Assistants:'✦','Agent Studio':'◇',Documents:'▤','Model Hub':'▦',Knowledge:'⌘','Privacy Centre':'⛨',Settings:'⚙',Library:'▤',Procedures:'▦',Conciliation:'◇',Drafts:'✎',Journal:'▤',Administration:'⚙',Maintenance:'⌘' };
const steps = ['Welcome','Locate workspace','Validate storage','Privacy preferences','Initialise workspace','Open dashboard'];
function App() {
  const [status,setStatus] = useState<Status|null>(null);
  const [section,setSection] = useState<Section>('Home');
  const [step,setStep] = useState(0);
  const [theme,setTheme] = useState<Theme>('dark');
  const [language,setLanguage] = useState<Language>('en');
  const [diagnostics,setDiagnostics] = useState(false);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [closing,setClosing] = useState(false);
  const t = (text:string) => translate(language,text);
  const formatBytes = (bytes:number|null) => bytes === null ? t('Unavailable') : new Intl.NumberFormat(language,{maximumFractionDigits:1}).format(bytes/1073741824)+' GiB';
  async function refresh() { try { setStatus(await window.pocket.status()); } catch(e) { setError(String(e)); } }
  useEffect(() => {
    window.pocket.status().then(s => {
      setStatus(s); setTheme(s.preferences.theme); setDiagnostics(s.preferences.diagnostics);
      setLanguage(s.preferences.language ?? DEPLOYMENT_PROFILES[s.deploymentProfile].defaultLanguage);
    }).catch(e => setError(String(e)));
    const timer = setInterval(refresh,3000); return () => clearInterval(timer);
  },[]);
  useEffect(() => { document.documentElement.dataset.theme=theme; document.documentElement.lang=language; },[theme,language]);
  async function save(setup:boolean) {
    setBusy(true);setError('');
    try {
      const preferences={theme,diagnostics,language};
      const next=await (setup?window.pocket.initialize(preferences):window.pocket.preferences(preferences));
      setStatus(next);if(setup)setStep(5);
    } catch(e){setError(String(e));} finally{setBusy(false);}
  }
  async function eject() {
    try { const result=await window.pocket.prepareEject(); if(!result.ready)setError(result.error||t('Unable to prepare workspace'));else setClosing(true); }
    catch(e){setError(String(e));}
  }
  const settings=<>
    <div className="setting"><div><strong>{t('Appearance')}</strong><p>{t('Choose the workspace theme.')}</p></div><select aria-label={t('Theme')} value={theme} onChange={e=>setTheme(e.target.value as Theme)}><option value="dark">{t('Midnight')}</option><option value="light">{t('Daylight')}</option></select></div>
    <div className="setting"><div><strong>{t('Language')}</strong><p>{t('Choose the interface language.')}</p></div><select aria-label={t('Language')} value={language} onChange={e=>setLanguage(e.target.value as Language)}><option value="en">{t('English')}</option><option value="fr">{t('French')}</option></select></div>
    <div className="setting"><div><strong>{t('Local diagnostics')}</strong><p>{t('Write structured application events to your workspace.')}</p></div><input type="checkbox" aria-label={t('Enable local diagnostics')} checked={diagnostics} onChange={e=>setDiagnostics(e.target.checked)}/></div>
    <div className="setting"><div><strong>{t('Network policy')}</strong><p>{t('External requests are blocked by the application.')}</p></div><span className="badge">{t('Offline')}</span></div>
  </>;
  if(!status)return <main className="loading" role="status">{error||t('Checking portable workspace…')}</main>;
  const institutional=status.deploymentProfile==='institutional';
  const wizard=!status.preferences.setupComplete||step===5;
  const items=navigation(status.deploymentProfile,language);
  const sectionLabel=items.find(item=>item.id===section)?.label??items[0].label;
  return <div className="app">
    <aside><div className="brand"><div className="logo">∞</div><div><b>Looping AI</b><small>POCKET</small></div></div>
      <div className="sidebar-caption">{t(institutional?'Institutional Edition':'Personal Edition')}</div>
      <nav aria-label={t('Workspace navigation')}>{items.map(({id,label})=><button disabled={wizard} key={id} className={section===id?'active':''} aria-current={section===id?'page':undefined} onClick={()=>setSection(id)}><span className="icon" aria-hidden="true">{glyphs[id]}</span>{label}</button>)}</nav>
      <div className="side-bottom"><div className="connection"><i/>{t('Offline mode')}</div><button className="eject" disabled={closing} onClick={eject}>⏏ {t(institutional?'Close application':'Close and prepare to eject')}</button><small>{t('Version')} {status.version}</small></div>
    </aside>
    <main><header><div className="crumb">Pocket <span> / </span> {wizard?t('Setup'):sectionLabel}</div><span className="badge">{t(status.valid?'Workspace detected':'Workspace problem')}</span></header>
    {institutional&&<div className="alert" role="status">{t('Institutional configuration preview. Individual authentication and approved deployment are required before operational use.')}</div>}
    {error&&<div className="alert" role="alert">{error}</div>}{status.error&&<div className="alert" role="alert">{status.error}</div>}
    {closing&&<div className="alert" role="status">{t('Closing application. Wait until all Pocket processes exit before using the OS eject control.')}</div>}
    {wizard?<section className="wizard pane"><div className="eyebrow">{t('GET STARTED')}</div><h1>{t(steps[step])}</h1><div className="stepbar">{steps.map((label,i)=><div key={label} className={i===step?'current':i<step?'done':''}><span>{i+1}</span><small>{t(label)}</small></div>)}</div>
      {step===0&&<><h2>{t('Your intelligence. Your workspace.')}</h2><p>{t(institutional?'Institutional configuration preview. Individual authentication and approved deployment are required before operational use.':'Set up a portable, private desktop environment. This foundation runs locally and requires no account.')}</p></>}
      {step===1&&<><h2>{t('Workspace located')}</h2><p className="path">{status.root}</p><p>{t('Manifest ID')}: {status.workspaceId}</p></>}
      {step===2&&<><h2>{t('Storage inspection')}</h2><div className="setting"><span>{t('Available storage')}</span><strong>{formatBytes(status.storageBytes)}</strong></div><div className="setting"><span>{t('Workspace validation')}</span><strong>{t(status.valid?'Manifest and volume accessible':'Validation failed')}</strong></div><p>{t('Initialisation repeats write and free-space checks.')}</p></>}
      {step===3&&settings}
      {step===4&&<><h2>{t('Initialise your directories')}</h2><p>{t('Create the remaining workspace folders and save your preferences.')}</p></>}
      {step===5&&<><h2>{t('Your workspace is ready')}</h2><p>{t('Directory integrity')}: {t(status.initialized?'Verified':'Incomplete')}. {t('AI engine integration is planned for a later phase.')}</p></>}
      <div className="actions">{step>0&&step<5&&<button className="secondary" onClick={()=>setStep(step-1)}>{t('Back')}</button>}<button className="primary" disabled={busy||!status.valid} onClick={()=>step===4?save(true):step===5?setStep(0):setStep(step+1)}>{t(busy?'Initialising…':step===4?'Initialise workspace':step===5?'Open dashboard':'Continue')}</button></div>
    </section>:section==='Home'?<>
      <section className="hero"><div><div className="eyebrow">{t(institutional?'INSTITUTIONAL WORKSPACE':'YOUR PRIVATE WORKSPACE')}</div><h1>{t(institutional?'Controlled local workspace':'AI that travels with you.')}</h1><p>{t(institutional?'Foundation preview · authentication pending.':'The portable foundation is ready for your next session.')}</p></div><div className="orb" aria-hidden="true"><span>∞</span></div></section>
      <div className="cards"><div className="pane metric"><small>{t('AVAILABLE STORAGE')}</small><strong>{formatBytes(status.storageBytes)}</strong><p>{t('Current workspace volume')}</p></div><div className="pane metric"><small>{t('WORKSPACE INTEGRITY')}</small><strong>{t(status.valid&&status.initialized?'Verified':'Check required')}</strong><p>{t('Manifest and required directories')}</p></div><div className="pane metric"><small>{t('NETWORK MODE')}</small><strong>{t('Offline')}</strong><p>{t('Application external requests blocked')}</p></div></div>
      <div className="split"><section className="pane"><h2>{t('Portable environment')}</h2><dl><dt>{t('Application version')}</dt><dd>{status.version}</dd><dt>{t('Operating system')}</dt><dd>{status.os}</dd><dt>{t('CPU architecture')}</dt><dd>{status.architecture}</dd><dt>{t('Workspace location')}</dt><dd className="path">{status.root}</dd></dl></section><section className="pane"><h2>{t('Runtime availability')}</h2>{status.engines.map(e=><div className="engine" key={e.name}><b>{e.name}</b><small>{t(e.availability)}</small></div>)}</section></div>
      <section className="pane"><h2>{t('Application processes')} <span className="badge">{status.processes.length} {t('observed')}</span></h2><div className="processes">{status.processes.map(p=><span key={p.pid}>{p.type} · PID {p.pid}</span>)}</div></section>
    </>:section==='Settings'?<section className="pane"><h1>{sectionLabel}</h1>{settings}<button className="primary" disabled={busy} onClick={()=>save(false)}>{t('Save preferences')}</button>{status.recovery&&<p role="status">{t(status.recovery)}</p>}</section>
    :section==='Privacy Centre'?<section className="pane"><h1>{sectionLabel}</h1><div className="setting"><div><strong>{t('Network')}</strong><p>{t('Cloud inference, analytics and background updates are unavailable.')}</p></div><span className="badge">{t('Offline')}</span></div><dl><dt>{t('Profile location')}</dt><dd className="path">{status.policy.profile}</dd><dt>{t('Temporary files')}</dt><dd className="path">{status.policy.temporary}</dd><dt>{t('Renderer session')}</dt><dd>{t(status.policy.session)}</dd><dt>{t('Diagnostics')}</dt><dd>{t(status.preferences.diagnostics?'Enabled on workspace':'Disabled')}</dd></dl><p>{t('Operating system paging, quarantine, security logs and native caches may leave host artefacts. Encrypted storage is scheduled for Phase 02. Native filesystem monitoring is still required.')}</p>{institutional&&<p>{t('Authentication, approved permissions and the protected journal are pending. Operational access is locked.')}</p>}</section>
    :<section className="pane placeholder"><div className="eyebrow">{t('PLANNED FEATURE')}</div><h1>{sectionLabel}</h1><p>{t('This section is reserved for a later development phase. No AI or document processing is active.')}</p>{institutional&&<p>{t('Authentication, approved permissions and the protected journal are pending. Operational access is locked.')}</p>}<button className="secondary" onClick={()=>setSection('Home')}>{t('Return home')}</button></section>}
    <footer>{t('Local workspace')} · {t(status.valid?'Connected':'Unavailable')} <span>Looping AI Pocket</span></footer></main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
