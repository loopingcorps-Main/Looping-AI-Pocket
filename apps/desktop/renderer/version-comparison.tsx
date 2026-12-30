import React,{useState} from 'react';
import {VERSION_COMPARE_EXTENSIONS,type VersionComparison} from '../../../packages/contracts/document-comparison';
import type {Project} from '../../../packages/contracts/projects';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';

export function VersionComparisonDialog({project,language,busy,onBusy}:{project:Project;language:Language;busy:boolean;onBusy:(value:boolean)=>void}){
  const t=(label:string)=>translate(language,label);
  const files=project.documents.filter(file=>VERSION_COMPARE_EXTENSIONS.test(file.name));
  const [before,setBefore]=useState(files[0]?.id??'');
  const [after,setAfter]=useState(files[1]?.id??'');
  const [result,setResult]=useState<VersionComparison|null>(null);
  const [error,setError]=useState('');
  async function compare(event:React.FormEvent){
    event.preventDefault();if(busy||!before||!after||before===after)return;
    setResult(null);setError('');onBusy(true);
    try{setResult(await window.pocket.projects.compareVersions(project.id,before,after));}
    catch(cause){setError(String(cause));}
    finally{onBusy(false);}
  }
  return <form onSubmit={compare} className="version-comparison">
    <h2>{t('Compare document versions')}</h2>
    <p>{t('Compare two files in this project without modifying either original. No AI model is required.')}</p>
    <label>{t('Original version')}<select value={before} disabled={busy} onChange={e=>{setBefore(e.target.value);setResult(null);setError('');}}>{files.map(file=><option key={file.id} value={file.id} disabled={file.id===after}>{file.name}</option>)}</select></label>
    <label>{t('Revised version')}<select value={after} disabled={busy} onChange={e=>{setAfter(e.target.value);setResult(null);setError('');}}>{files.map(file=><option key={file.id} value={file.id} disabled={file.id===before}>{file.name}</option>)}</select></label>
    <button className="secondary" type="button" disabled={busy||!before||!after} onClick={()=>{setBefore(after);setAfter(before);setResult(null);setError('');}}>{t('Swap versions')}</button>
    <button className="primary" type="submit" disabled={busy||files.length<2||!before||!after||before===after}>{t(busy?'Comparing versions.':'Compare versions')}</button>
    {files.length<2&&<p>{t('Add two readable project documents first.')}</p>}
    {error&&<p className="chat-alert" role="alert">{error}</p>}
    {result&&<div aria-live="polite" className="version-result">
      <div className="version-counts">{(['added','removed','changed','unchanged'] as const).map(kind=><span className={'version-count '+kind} key={kind}><b>{result.counts[kind]}</b> {t(kind==='added'?'Added':kind==='removed'?'Removed':kind==='changed'?'Changed':'Unchanged')}</span>)}</div>
      <p>{t(result.identicalBytes?'Files are byte-for-byte identical.':result.changes.length?'Differences in extracted content:':'No differences in the compared text or cells; file bytes differ.')}</p>
      {result.limited&&<div className="chat-alert" role="status"><strong>{t('Comparison is limited to extracted content.')}</strong><ul>{result.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul></div>}
      {result.changes.length>0&&<div className="version-diff" tabIndex={0} aria-label={t('Differences in extracted content:')}>
        {result.changes.map((change,index)=><div key={index} className={'version-change '+change.kind}>
          <div className="version-kind">{t(change.kind==='added'?'Added':change.kind==='removed'?'Removed':'Changed')}</div>
          <div className="version-lines"><div className="version-before">{change.before?<><small>{change.before.locator}</small><pre>{change.before.text}</pre></>:<span>—</span>}</div><div className="version-after">{change.after?<><small>{change.after.locator}</small><pre>{change.after.text}</pre></>:<span>—</span>}</div></div>
        </div>)}
      </div>}
    </div>}
  </form>;
}
