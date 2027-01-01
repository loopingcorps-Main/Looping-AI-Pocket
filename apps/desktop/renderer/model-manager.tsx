import React,{useEffect,useState} from 'react';
import type {Status} from '../../../packages/contracts/pocket';
import type {Language} from '../../../packages/contracts/deployment';
import type {HubModel,ModelHubStatus} from '../../../packages/contracts/model-hub';
import {confirmOnline} from './online-consent';
import {translate} from '../../../packages/contracts/localization';
import {InferencePanel} from './inference-panel';
import {hasEmbeddingCandidate,isSetupCandidate,runEmbeddingSetup} from './embedding-setup';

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
  const [repository,setRepository]=useState('');
  const [candidates,setCandidates]=useState<HubModel[]>([]);
  const fr=language==='fr';
  const [advanced,setAdvanced]=useState(false);
  const [advancedModel,setAdvancedModel]=useState('');
  const [embeddingNotice,setEmbeddingNotice]=useState('');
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
  async function enable(){
    const approval=await confirmOnline(language,'models','models-enable',fr?'Autoriser uniquement les métadonnées et téléchargements GGUF publics sur Hugging Face pour cette session ? Chaque action réseau demandera une confirmation.':'Allow public Hugging Face GGUF metadata and downloads only for this session? Every network action requires confirmation.',true);
    if(approval)void action(()=>api.authorizeOnline(approval));
  }
  async function inspect(repo:string){
    repo=repo.trim();
    if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(repo)||repo.includes('..')){setError(fr?'Indiquez un identifiant public auteur/modèle.':'Enter a public owner/model repository ID.');return;}
    const approval=await confirmOnline(language,'models','models-inspect:'+repo,(fr?'Envoyer uniquement cet identifiant public à Hugging Face pour consulter les fichiers GGUF ?':'Send only this public repository ID to Hugging Face to inspect GGUF files?')+'\n'+repo);
    if(!approval)return;
    setBusy(true);setError('');setCandidates([]);
    try{setCandidates(await api.inspect(repo,approval));}catch(cause){setError(String(cause));}finally{setBusy(false);}
  }
  async function download(model:HubModel,resume=false){
    const approval=await confirmOnline(language,'models',(resume?'models-resume:':'models-download:')+model.id,
      (fr?'Télécharger uniquement les fichiers GGUF suivants sur USB ?':'Download only the following GGUF files to the USB?')+'\n'+model.repository+' / '+model.quantization+' / '+bytes(model.bytes)+'\n'+model.files.map(file=>file.path).join('\n')+'\n'+(fr?'Licence : ':'Licence: ')+(model.license??t('Unavailable'))+'\n'+(model.files.every(file=>file.sha256)?(fr?'Sommes de contrôle publiées : vérifiées avant utilisation.':'Published checksums will be verified before use.'):(fr?'Attention : certaines sommes de contrôle éditeur sont absentes. Une empreinte SHA-256 locale sera calculée.':'Warning: publisher checksums are missing for some files. Local SHA-256 will be calculated.')));
    if(approval)void action(()=>resume?api.resume(model.id,approval):api.download(model.id,approval));
  }
  async function setupEmbedding(){
    if(busy)return;
    setBusy(true);setError('');setEmbeddingNotice('');
    try{
      const result=await runEmbeddingSetup(api,language,setHub);
      if(result.state==='cancelled')setEmbeddingNotice(t('Embedding setup cancelled.'));
      else if(result.state==='installed')setEmbeddingNotice(t('Embedding model installed; runtime validation pending.'));
    }catch(cause){setError(String(cause));}finally{setBusy(false);}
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
      <div className="embedding-setup-card"><div className="embedding-setup-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M10 13 24 6l14 7v22l-14 7-14-7V13Z" stroke="currentColor" strokeWidth="1.8"/><path d="m10 13 14 8 14-8M24 21v21M17 17l14-7M17 29l7 4 7-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/><circle cx="24" cy="21" r="3" fill="currentColor"/></svg></div><div className="embedding-setup-content"><h3>{t('Document intelligence setup')}</h3><p>{t('Install the dedicated local model for semantic file search. Your documents stay on the USB.')}</p><small>Nomic Embed Text v1.5 · Q4_K_M · {t('Approx. 81 MiB')}</small>{hub&&hasEmbeddingCandidate(hub)?<p className="embedding-setup-status" role="status">{t('Embedding model installed; runtime validation pending.')}</p>:<><button className="primary" disabled={busy||transfer||!hub||hub.libraryBusy} onClick={()=>void setupEmbedding()}>{hub?.jobs.some(job=>isSetupCandidate(job.model)&&['paused','error'].includes(job.state))?t('Resume embedding setup'):t('Download and set up embedding model')}</button>{hub?.jobs.some(job=>isSetupCandidate(job.model)&&['downloading','verifying'].includes(job.state))&&<p role="status">{t('Embedding setup in progress. See Downloads below.')}</p>}</>}{embeddingNotice&&<p role="status">{embeddingNotice}</p>}</div></div>
      <div className="update-policy"><strong>{fr?'Import local GGUF':'Local GGUF import'}</strong><button className="secondary" disabled={busy||hub?.libraryBusy} onClick={()=>void action(()=>api.importLocal())}>{t('Import local GGUF')}</button></div>
      <div className="update-policy"><strong>{hub?.online?(fr?'GGUF en ligne autorisé':'GGUF access authorised'):(fr?'GGUF hors ligne':'GGUF offline')}</strong>
        <p>{fr?'Uniquement Hugging Face : métadonnées publiques et fichiers GGUF. Aucun téléchargement automatique.':'Hugging Face only: public metadata and GGUF files. No automatic downloads.'}</p>
        {hub?.online?<button className="secondary" onClick={()=>{setCandidates([]);void action(()=>api.revokeOnline());}}>{fr?'Couper l’accès GGUF':'Disable GGUF access'}</button>:<button className="secondary" disabled={busy||!hub} onClick={()=>void enable()}>{fr?'Autoriser les téléchargements GGUF':'Enable GGUF downloads'}</button>}
        {hub?.online&&<form className="model-config-editor" onSubmit={event=>{event.preventDefault();void inspect(repository);}}><label>{fr?'Dépôt public (auteur/modèle)':'Public repository (owner/model)'}<input value={repository} onChange={event=>setRepository(event.target.value)} placeholder="Qwen/Qwen2.5-3B-Instruct-GGUF" required maxLength={193}/></label><button className="secondary" disabled={busy||transfer}>{fr?'Voir les GGUF':'Find GGUF files'}</button></form>}
      </div>
      {hub?.online&&!!candidates.length&&<div><h3>{fr?'Fichiers GGUF disponibles':'Available GGUF files'}</h3>{candidates.map(model=><article className="model-detail" key={model.id}><strong>{model.repository} — {model.quantization}</strong><p>{bytes(model.bytes)} · {model.license??t('Unavailable')} · {fit(model.bytes)}</p><small>{model.files.map(file=>file.path).join(', ')}</small><small>{fr?'Révision : ':'Revision: '}{model.revision}</small>{model.blocked&&<p role="status">{model.blocked}</p>}<button className="primary" disabled={busy||transfer||hub.libraryBusy||!!model.blocked||hub.installed.some(item=>item.id===model.id)||hub.jobs.some(job=>job.id===model.id)} onClick={()=>void download(model)}>{fr?'Télécharger GGUF':'Download GGUF'}</button></article>)}</div>}
      <h3>{t('Recommended models')}</h3>
      <div className="model-recommendations">{recommendations.map(item=><article className="model-choice" key={item.repository}><span className="badge">{t(item.label)}{suggested===item&&budget!==null&&available!==null&&item.size+1024**3<=budget&&item.size+128*1024**2<=available?' · '+t('Suggested'):''}</span><h3>{item.repository.split('/')[1].replace('-GGUF','')}</h3><p>{t(item.description)}</p><small>{t('Approximate Q4 size')} · {bytes(item.size)}</small><p className="model-fit">{fit(item.size)}</p>{hub?.online&&<button className="secondary" disabled={busy||transfer} onClick={()=>void inspect(item.repository)}>{fr?'Voir les GGUF':'Find GGUF files'}</button>}</article>)}</div>
    </>}
    {(error||hub?.error)&&<div className="chat-alert" role="alert">{error||hub?.error}</div>}
    {hub?.jobs.length!==0&&!!hub?.jobs.length&&<><h3>{t('Downloads')}</h3>{hub.jobs.map(job=><article className="model-detail" key={job.id}><strong>{job.model.repository} · {job.model.quantization}</strong><p role="status">{t(job.state)} · {bytes(job.received)} / {bytes(job.model.bytes)}</p><progress aria-label={t('Download progress')} value={job.received} max={job.model.bytes}/><small>{t('Remaining')} {bytes(job.remaining)} · {t('Speed')} {job.speed===null?t('Unavailable'):(job.speed/1024**2).toFixed(2)+' MiB/s'} · {t('Estimated time')} {job.eta===null?t('Unavailable'):Math.ceil(job.eta)+' s'}</small>{job.error&&<p className="chat-alert">{job.error}</p>}<div className="update-actions">{(job.state==='downloading'||job.state==='verifying')&&<button className="secondary" onClick={()=>void action(()=>api.pause(job.id))}>{t('Pause')}</button>}{['paused','error'].includes(job.state)&&(hub.online?<button className="secondary" disabled={busy||transfer} onClick={()=>void download(job.model,true)}>{fr?'Reprendre':'Resume'}</button>:<small>{t('Offline')}</small>)}{job.state!=='complete'&&<button className="secondary" onClick={()=>void action(()=>api.cancel(job.id))}>{t('Cancel')}</button>}</div></article>)}</>}
    <div className="update-heading"><h3>{t('Installed models')}</h3>{!institutional&&<button className="secondary" disabled={busy||transfer} onClick={()=>void action(()=>api.refresh())}>{t('Refresh')}</button>}</div>
    {!hub?.installed.length&&<p>{language==='fr'?'Importez un fichier GGUF local compatible.':'Import a compatible local GGUF file.'}</p>}
    {hub?.installed.map(item=><article key={item.id} className="model-detail"><h3>{item.name}</h3>{item.model?.embeddingOnly&&<p>{t("Embedding model for local document search (Ollama; validation on first use)")}</p>}<p>{item.model?.architecture} · {item.model?.quantization} · {bytes(item.model?.sizeBytes)}{item.license?' · '+item.license:''}</p><span className="badge">{item.integrityPending?(language==='fr'?'Vérification au prochain chargement':'Integrity recheck on load'):t(item.integrity==='publisher-verified'?'Publisher integrity verified':item.integrity==='local-sha256'?'Local SHA-256 calculated':'Discovered · integrity pending')}</span> <span className="badge">{t(item.blocked?'Validation required':'Compatible candidate')}</span> <span className="badge">{t(item.blocked?'Inference blocked':item.inferenceEvidence?.length?'Inference validated':'Inference validation pending')}</span>
    {!item.blocked&&item.inferenceEvidence?.map(evidence=><small key={evidence.engine+evidence.backend+evidence.runtimeVersion}>{t('Validated local inference')} · {evidence.engine} · {evidence.backend} · {evidence.runtimeVersion}</small>)}
    {item.blocked&&<p>{t(item.blocked)}</p>}
    {item.files.length>1&&item.files.map(file=><small className="model-digest" key={file.path}>{file.path} · SHA-256 {file.sha256}</small>)}
    {item.model?.sha256&&<small className="model-digest">SHA-256 · {item.model.sha256}</small>}
    <div className="update-actions"><button className="primary" disabled={institutional||busy||transfer||hub.libraryBusy||!item.model||item.model.embeddingOnly||item.files.length>1||hub.selected===item.model.relativePath||(/^[a-f0-9]{32}$/.test(item.id)&&!!item.blocked)} onClick={()=>void action(()=>api.select(item.id))}>{t(item.model?.embeddingOnly?'Embedding model':hub.selected===item.model?.relativePath?'Selected':'Select model')}</button><button className="secondary" onClick={()=>setAdvancedModel(advancedModel===item.id?'':item.id)}>{t('Advanced configuration')}</button>{!institutional&&/^[a-f0-9]{32}$/.test(item.id)&&<button className="secondary" disabled={busy||transfer} onClick={()=>void action(()=>api.remove(item.id))}>{t('Remove model')}</button>}</div>
    {advancedModel===item.id&&<><dl className="model-details"><dt>{t('Maximum context')}</dt><dd>{item.configuration.context}</dd><dt>{t('Temperature')}</dt><dd>{item.configuration.temperature}</dd><dt>{t('Chat template')}</dt><dd>{t('Embedded GGUF template')}</dd><dt>{t('Stop tokens')}</dt><dd>{item.configuration.stopTokens.join(', ')||t('Unavailable')}</dd><dt>{t('CPU threads')}</dt><dd>{item.configuration.settings?.threads??t('Unavailable')}</dd><dt>{t('GPU layers')}</dt><dd>{item.configuration.settings?.gpuLayers??t('Unavailable')}</dd><dt>{t('Estimated memory budget')}</dt><dd>{bytes(item.configuration.settings?.estimatedRamBytes)}</dd><dt>{t('Pinned revision')}</dt><dd>{item.configuration.revision??t('Local import')}</dd><dt>Ollama Modelfile</dt><dd>{item.configuration.ollamaModelfile?t('Prepared · untested'):t('Unavailable')}</dd></dl>
      {!institutional&&/^[a-f0-9]{32}$/.test(item.id)&&item.files.length===1&&!item.blocked&&item.model&&!item.model.embeddingOnly&&<form className="model-config-editor" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void action(()=>api.configure(item.id,Number(data.get('context')),Number(data.get('temperature'))));}}><label>{t('Maximum context')}<input name="context" type="number" min={256} max={Math.min(item.model.contextLength,status.recommendation.contextTokens)} step={1} defaultValue={item.configuration.context} required/></label><label>{t('Temperature')}<input name="temperature" type="number" min={0} max={2} step={0.1} defaultValue={item.configuration.temperature} required/></label><button className="secondary" disabled={busy||transfer||hub.libraryBusy}>{t('Save model configuration')}</button></form>}
    </>}</article>)}
    {!institutional&&<><button className="secondary" onClick={()=>setAdvanced(!advanced)}>{t('Advanced engine controls')}</button>{advanced&&<InferencePanel status={status} language={language}/>}</>}
  </section>;
}
