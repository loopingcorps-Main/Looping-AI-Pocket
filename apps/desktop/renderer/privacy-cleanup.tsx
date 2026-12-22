import React,{useEffect,useState} from 'react';
import {CLEANUP_CATEGORIES,type CleanupCategory,type CleanupPreview,type CleanupStatus} from '../../../packages/contracts/privacy-cleanup';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';

const descriptions:Record<CleanupCategory,string>={
  'engine-cache':'Generated local engine and GPU compilation caches. Recreated as needed.',
  'engine-temp':'Disposable inference working files. Requires the local engine to be unloaded.',
  'technical-logs':'Personal application diagnostics and the local Ollama technical log.',
  'crash-reports':'Completed Pocket crash dump files inside the portable workspace.',
  'renderer-session':'Clear cached data and storage in the in-memory Pocket session.'
};
const recommended:CleanupCategory[]=['engine-cache','engine-temp','renderer-session'];

export function PrivacyCleanup({language,locked,browserTest=false}:{language:Language;locked:boolean;browserTest?:boolean}){
  const t=(value:string)=>translate(language,value),api=window.pocket.privacyCleanup;
  const [selected,setSelected]=useState<CleanupCategory[]>(browserTest?recommended.filter(item=>item!=='renderer-session'):recommended);
  const [preview,setPreview]=useState<CleanupPreview|null>(null);
  const [result,setResult]=useState<CleanupStatus|null>(null);
  const [working,setWorking]=useState(false);
  const [engineState,setEngineState]=useState<string|null>(null);
  const [error,setError]=useState('');
  const format=(value:number|null)=>value===null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value/1024**2)+' MiB';
  useEffect(()=>{
    if(locked)return;
    let live=true;
    const refresh=()=>{void api.status().then(value=>{if(live)setResult(value);}).catch(()=>{});void window.pocket.inference.status().then(value=>{if(live)setEngineState(value.state);}).catch(()=>{});};
    void refresh();const timer=setInterval(()=>void refresh(),500);
    return()=>{live=false;clearInterval(timer);};
  },[locked]);
  function toggle(category:CleanupCategory){setPreview(null);setSelected(previous=>previous.includes(category)?previous.filter(item=>item!==category):[...previous,category]);}
  async function inspect(){
    setWorking(true);setError('');setPreview(null);
    try{setPreview(await api.preview(selected));}catch(cause){setError(String(cause));}finally{setWorking(false);}
  }
  async function execute(){
    if(!preview)return;setWorking(true);setError('');
    try{const status=await api.execute(preview.id);setResult(status);if(status.state!=='idle')setPreview(null);}catch(cause){setError(String(cause));}finally{setWorking(false);}
  }
  async function unload(){setWorking(true);setError('');try{const state=await window.pocket.inference.unload();setEngineState(state.state);setPreview(null);}catch(cause){setError(String(cause));}finally{setWorking(false);}}
  const running=result?.state==='running';
  return <section className="privacy-cleanup" aria-label={t('Privacy Cleanup Manager')}>
    <h2>{t('Privacy Cleanup Manager')}</h2>
    <p>{t('Inspect disposable Pocket data, then choose what to remove. Projects, documents, models, conversations, settings and recovery data are preserved.')}</p>
    <p className="capability-note">{t('Pocket only cleans selected application-owned data. Operating system traces may remain, and deleting files does not guarantee secure erasure.')}</p>
    {locked?<p>{t('Institutional privacy cleanup is locked')}</p>:<>
      <div className="cleanup-options">{CLEANUP_CATEGORIES.filter(category=>!browserTest||category!=='renderer-session').map(category=><label key={category} className="cleanup-choice"><input type="checkbox" checked={selected.includes(category)} onChange={()=>toggle(category)} disabled={working||running}/><span><b>{t(category)}</b><small>{t(descriptions[category])}</small></span></label>)}</div>
      {browserTest&&<p className="capability-note">{language==='fr'?'Le profil du navigateur actif est conservé sur la clé USB.':'The active browser profile is retained on the USB.'}</p>}
      <p className="capability-note">{t('Unload the local model and finish active tasks before cleaning. Browser profile files and active crash databases remain protected.')}</p>
      {(engineState==='ready'||engineState==='error')&&<button className="secondary" disabled={working||running} onClick={()=>void unload()}>{t('Unload model')}</button>}
      <button className="secondary" disabled={!selected.length||working||running} onClick={()=>void inspect()}>{t(working?'Working…':'Inspect selected data')}</button>
      {preview&&<section className="cleanup-preview" aria-live="polite"><h3>{t('Cleanup preview')}</h3><p>{preview.files} {t('files')} · {format(preview.bytes)} {t('logical file size')}</p>
        {preview.groups.map(group=><details key={group.id}><summary>{t(group.id)} · {group.files} {t('files')} · {format(group.bytes)}{group.blocked?' · '+group.blocked+' '+t('blocked items'):''}</summary>{group.limited&&<p>{t('Scan limit reached. This category will not be removed.')}</p>}{group.paths.length>0&&<ul>{group.paths.map(path=><li className="path" key={path}>{path}</li>)}</ul>}{group.files>group.paths.length&&<small>{t('Only the first 100 paths are shown.')}</small>}</details>)}
        {preview.session&&<small>{t('Session storage size is unavailable. The displayed session size is its measured HTTP cache.')}</small>}
        {preview.blocked>0&&<p>{t('Blocked or linked items will be skipped.')}</p>}
        <button className="primary" disabled={working||running||(!preview.files&&!preview.session)} onClick={()=>void execute()}>{t('Clean selected data')}</button>
      </section>}
      {result&&result.state!=='idle'&&<div className="cleanup-result" role="status"><h3>{t('Cleanup result')} · {t(result.state)}</h3><p>{result.processedFiles} / {result.totalFiles} {t('files inspected during cleanup')}</p>{result.totalFiles>0&&<progress max={result.totalFiles} value={result.processedFiles} aria-label={t('Actual cleanup progress')}/>}<p>{result.removedFiles} {t('files removed')} · {format(result.removedBytes)} · {result.skippedFiles+result.blockedAtPreview} {t('skipped or blocked')}</p>
        {result.session!=='not-selected'&&<p>{t('renderer-session')} · {t(result.session)} · {format(result.sessionCacheBefore)} → {format(result.sessionCacheAfter)}</p>}
        {result.issues.length>0&&<details><summary>{t('Cleanup issues')}</summary><ul>{result.issues.map((issue,index)=><li key={index}>{issue.path} — {issue.reason}</li>)}</ul></details>}
        {result.error&&<p role="alert">{result.error}</p>}{running&&<button className="secondary" onClick={()=>void api.cancel().then(setResult).catch(cause=>setError(String(cause)))}>{t('Cancel cleanup')}</button>}
      </div>}
      {error&&<p role="alert" className="chat-alert">{error}</p>}
    </>}
  </section>;
}
