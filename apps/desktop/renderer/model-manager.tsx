import React,{useEffect,useState} from 'react';
import type {Status} from '../../../packages/contracts/pocket';
import type {Language} from '../../../packages/contracts/deployment';
import type {ModelHubStatus} from '../../../packages/contracts/model-hub';
import {translate} from '../../../packages/contracts/localization';
import {InferencePanel} from './inference-panel';

const recommendations=[
  {label:'Lightweight',repository:'Qwen/Qwen2.5-1.5B-Instruct-GGUF',size:1.12e9,description:'Small everyday model'},
  {label:'Balanced',repository:'Qwen/Qwen2.5-3B-Instruct-GGUF',size:2.1e9,description:'More capable general assistant'},
  {label:'High quality',repository:'Qwen/Qwen2.5-7B-Instruct-GGUF',size:4.7e9,description:'Larger model for demanding tasks'}
];
export function ModelManager({status,language}:{status:Status;language:Language}){
  const t=(value:string)=>translate(language,value);
  const api=window.pocket.modelHub;
  const [hub,setHub]=useState<ModelHubStatus|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [advanced,setAdvanced]=useState(false);
  const [advancedModel,setAdvancedModel]=useState('');
  useEffect(()=>{
    let live=true;
    const refresh=()=>api.status().then(value=>{if(live)setHub(value);}).catch(cause=>{if(live)setError(String(cause));});
    void api.refresh().then(value=>{if(live)setHub(value);}).catch(cause=>{if(live)setError(String(cause));});
    const timer=setInterval(refresh,400);
    return()=>{live=false;clearInterval(timer);};
  },[]);
  async function action(work:()=>Promise<ModelHubStatus>){
    setBusy(true);setError('');
    try{setHub(await work());}catch(cause){setError(String(cause));}finally{setBusy(false);}
  }
  const bytes=(value:number|null|undefined)=>value==null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value/1024**3)+' GiB';
  const institutional=status.deploymentProfile==='institutional';
  const transfer=hub?.jobs.some(job=>job.state==='downloading'||job.state==='verifying')??false;
  const available=hub?.storage??status.storageBytes;
  const budget=status.recommendation.estimatedMemoryBudgetBytes;
  const gpuBudget=status.recommendation.estimatedGpuBudgetBytes;
  const supported=['x64','arm64'].includes(status.hardware.architecture);
  const suggested=[...recommendations].reverse().find(item=>supported&&budget!==null&&available!==null&&item.size+1024**3<=budget&&item.size+128*1024**2<=available&&(!gpuBudget||item.size+512*1024**2<=gpuBudget))??recommendations[0];
  function fit(size:number){
    if(!supported)return t('Platform compatibility unverified');
    if(available!==null&&available<size+128*1024**2)return t('Insufficient portable storage');
    if(budget===null)return t('Memory estimate unavailable');
    if(size+1024**3>budget)return t('May exceed available memory');
    return gpuBudget!==null&&gpuBudget>=size+512*1024**2?t('Estimated GPU fit'):t('Estimated CPU fit');
  }
  return <section className="pane model-manager">
    <div className="update-heading"><div><p>{t('Discover and manage local AI models on your portable drive.')}</p></div><span className="badge">{t(hub?.installed.some(item=>!item.blocked&&item.inferenceEvidence?.length)?'Inference validated':'Inference validation pending')}</span></div>
    <div className="update-versions"><div><small>{t('Available storage')}</small><strong>{bytes(available)}</strong></div><div><small>{t('Available RAM')}</small><strong>{bytes(status.hardware.memory.freeBytes)}</strong></div><div><small>{t('Dedicated GPU budget')}</small><strong>{bytes(gpuBudget)}</strong></div></div>
    <small>{t('Estimated model context')} · {status.recommendation.contextTokens.toLocaleString(language)} {t('tokens')}</small>
    {institutional?<div className="update-policy"><strong>{t('Offline models only')}</strong><p>{t('Institutional model installation requires an authenticated approved administrator. Direct Hugging Face access is disabled.')}</p><button className="secondary" disabled={!hub?.canImportOffline||busy} onClick={()=>void action(()=>api.importLocal())}>{t('Import local GGUF')}</button></div>:<>
      <div className="update-policy"><strong>{language==='fr'?'Import local GGUF uniquement' :'Local GGUF import only'}</strong><button className="secondary" disabled={busy||hub?.libraryBusy} onClick={()=>void action(()=>api.importLocal())}>{t('Import local GGUF')}</button></div>
      <h3>{t('Recommended models')}</h3>
      <div className="model-recommendations">{recommendations.map(item=><article className="model-choice" key={item.repository}><span className="badge">{t(item.label)}{suggested===item&&budget!==null&&available!==null&&item.size+1024**3<=budget&&item.size+128*1024**2<=available?' · '+t('Suggested'):''}</span><h3>{item.repository.split('/')[1].replace('-GGUF','')}</h3><p>{t(item.description)}</p><small>{t('Approximate Q4 size')} · {bytes(item.size)}</small><p className="model-fit">{fit(item.size)}</p></article>)}</div>
    </>}
    {(error||hub?.error)&&<div className="chat-alert" role="alert">{error||hub?.error}</div>}
    {hub?.jobs.length!==0&&!!hub?.jobs.length&&<><h3>{t('Downloads')}</h3>{hub.jobs.map(job=><article className="model-detail" key={job.id}><strong>{job.model.repository} · {job.model.quantization}</strong><p role="status">{t(job.state)} · {bytes(job.received)} / {bytes(job.model.bytes)}</p><progress aria-label={t('Download progress')} value={job.received} max={job.model.bytes}/><small>{t('Remaining')} {bytes(job.remaining)} · {t('Speed')} {job.speed===null?t('Unavailable'):(job.speed/1024**2).toFixed(2)+' MiB/s'} · {t('Estimated time')} {job.eta===null?t('Unavailable'):Math.ceil(job.eta)+' s'}</small>{job.error&&<p className="chat-alert">{job.error}</p>}<div className="update-actions">{(job.state==='downloading'||job.state==='verifying')&&<button className="secondary" onClick={()=>void action(()=>api.pause(job.id))}>{t('Pause')}</button>}{['paused','error'].includes(job.state)&&<small>{t('Offline')}</small>}{job.state!=='complete'&&<button className="secondary" onClick={()=>void action(()=>api.cancel(job.id))}>{t('Cancel')}</button>}</div></article>)}</>}
    <div className="update-heading"><h3>{t('Installed models')}</h3>{!institutional&&<button className="secondary" disabled={busy||transfer} onClick={()=>void action(()=>api.refresh())}>{t('Refresh')}</button>}</div>
    {!hub?.installed.length&&<p>{language==='fr'?'Importez un fichier GGUF local compatible.':'Import a compatible local GGUF file.'}</p>}
    {hub?.installed.map(item=><article key={item.id} className="model-detail"><h3>{item.name}</h3><p>{item.model?.architecture} · {item.model?.quantization} · {bytes(item.model?.sizeBytes)}{item.license?' · '+item.license:''}</p><span className="badge">{item.integrityPending?(language==='fr'?'Vérification au prochain chargement':'Integrity recheck on load'):t(item.integrity==='publisher-verified'?'Publisher integrity verified':item.integrity==='local-sha256'?'Local SHA-256 calculated':'Discovered · integrity pending')}</span> <span className="badge">{t(item.blocked?'Validation required':'Compatible candidate')}</span> <span className="badge">{t(item.blocked?'Inference blocked':item.inferenceEvidence?.length?'Inference validated':'Inference validation pending')}</span>
    {!item.blocked&&item.inferenceEvidence?.map(evidence=><small key={evidence.engine+evidence.backend+evidence.runtimeVersion}>{t('Validated local inference')} · {evidence.engine} · {evidence.backend} · {evidence.runtimeVersion}</small>)}
    {item.blocked&&<p>{t(item.blocked)}</p>}
    {item.files.length>1&&item.files.map(file=><small className="model-digest" key={file.path}>{file.path} · SHA-256 {file.sha256}</small>)}
    {item.model?.sha256&&<small className="model-digest">SHA-256 · {item.model.sha256}</small>}
    <div className="update-actions"><button className="primary" disabled={institutional||busy||transfer||hub.libraryBusy||!item.model||item.files.length>1||hub.selected===item.model.relativePath||(/^[a-f0-9]{32}$/.test(item.id)&&!!item.blocked)} onClick={()=>void action(()=>api.select(item.id))}>{t(hub.selected===item.model?.relativePath?'Selected':'Select model')}</button><button className="secondary" onClick={()=>setAdvancedModel(advancedModel===item.id?'':item.id)}>{t('Advanced configuration')}</button>{!institutional&&/^[a-f0-9]{32}$/.test(item.id)&&<button className="secondary" disabled={busy||transfer} onClick={()=>void action(()=>api.remove(item.id))}>{t('Remove model')}</button>}</div>
    {advancedModel===item.id&&<><dl className="model-details"><dt>{t('Maximum context')}</dt><dd>{item.configuration.context}</dd><dt>{t('Temperature')}</dt><dd>{item.configuration.temperature}</dd><dt>{t('Chat template')}</dt><dd>{t('Embedded GGUF template')}</dd><dt>{t('Stop tokens')}</dt><dd>{item.configuration.stopTokens.join(', ')||t('Unavailable')}</dd><dt>{t('CPU threads')}</dt><dd>{item.configuration.settings?.threads??t('Unavailable')}</dd><dt>{t('GPU layers')}</dt><dd>{item.configuration.settings?.gpuLayers??t('Unavailable')}</dd><dt>{t('Estimated memory budget')}</dt><dd>{bytes(item.configuration.settings?.estimatedRamBytes)}</dd><dt>{t('Pinned revision')}</dt><dd>{item.configuration.revision??t('Local import')}</dd><dt>Ollama Modelfile</dt><dd>{item.configuration.ollamaModelfile?t('Prepared · untested'):t('Unavailable')}</dd></dl>
      {!institutional&&/^[a-f0-9]{32}$/.test(item.id)&&item.files.length===1&&!item.blocked&&item.model&&<form className="model-config-editor" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void action(()=>api.configure(item.id,Number(data.get('context')),Number(data.get('temperature'))));}}><label>{t('Maximum context')}<input name="context" type="number" min={256} max={Math.min(item.model.contextLength,status.recommendation.contextTokens)} step={1} defaultValue={item.configuration.context} required/></label><label>{t('Temperature')}<input name="temperature" type="number" min={0} max={2} step={0.1} defaultValue={item.configuration.temperature} required/></label><button className="secondary" disabled={busy||transfer||hub.libraryBusy}>{t('Save model configuration')}</button></form>}
    </>}</article>)}
    {!institutional&&<><button className="secondary" onClick={()=>setAdvanced(!advanced)}>{t('Advanced engine controls')}</button>{advanced&&<InferencePanel status={status} language={language}/>}</>}
  </section>;
}
