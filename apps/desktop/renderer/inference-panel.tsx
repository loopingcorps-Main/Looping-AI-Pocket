import React, { useEffect, useState } from 'react';
import type { Language } from '../../../packages/contracts/deployment';
import type { BackendId } from '../../../packages/contracts/hardware';
import type { InferenceStatus, EngineSelection } from '../../../packages/contracts/inference';
import type { Status } from '../../../packages/contracts/pocket';
import { translate } from '../../../packages/contracts/localization';

export function InferencePanel({status,language}:{status:Status;language:Language}) {
  const t=(text:string)=>translate(language,text);
  const [engine,setEngine]=useState<InferenceStatus|null>(null);
  const [modelId,setModelId]=useState('');
  const [backend,setBackend]=useState<BackendId>(status.recommendation.preferredBackend);
  const [engineChoice,setEngineChoice]=useState<EngineSelection>('automatic');
  const [prompt,setPrompt]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const api=window.pocket.inference;
  function accept(next:InferenceStatus){setEngine(next);const models=next.models.filter(model=>!model.embeddingOnly);setModelId(current=>models.some(model=>model.id===current)?current:models[0]?.id??'');}
  useEffect(()=>{
    let active=true;
    api.scan().then(value=>{if(active)accept(value);}).catch(error=>{if(active)setError(String(error));});
    const timer=setInterval(()=>{api.status().then(value=>{if(active)accept(value);}).catch(error=>{if(active)setError(String(error));});},400);
    return()=>{active=false;clearInterval(timer);};
  },[]);
  async function action(operation:()=>Promise<InferenceStatus>){setBusy(true);setError('');try{accept(await operation());}catch(error){setError(String(error));}finally{setBusy(false);}}
  const selected=engine?.models.find(model=>model.id===modelId);
  const ready=engine?.state==='ready';const generating=engine?.state==='generating';
  const locked=busy||engine?.state==='verifying'||engine?.state==='starting'||engine?.state==='stopping'||generating;
  const bytes=(value:number|null)=>value===null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value/1073741824)+' GiB';
  const metric=(value:number|null,suffix='')=>value===null?t('Unavailable'):new Intl.NumberFormat(language,{maximumFractionDigits:2}).format(value)+suffix;
  const timings=engine?.timings;
  const usedRam=status.hardware.memory.totalBytes!==null&&status.hardware.memory.freeBytes!==null?status.hardware.memory.totalBytes-status.hardware.memory.freeBytes:null;
  return <>
    <div className="inference-title"><div><h1>{t('Local inference test')}</h1><p>{t('Use synthetic prompts and fictional data only. Responses are generated locally. This test does not save conversations.')}</p></div><span className="badge">{t(engine?.state??'stopped')}</span></div>
    {(error||engine?.error)&&<div className="alert" role="alert">{t(error||engine?.error||'')}</div>}
    <div className="inference-grid">
      <section className="pane inference-controls"><h2>{t('Local engine')}</h2>
        <label htmlFor="engine-choice">{t('Inference engine')}</label><select id="engine-choice" value={engineChoice} disabled={locked||ready} onChange={event=>{const choice=event.target.value as EngineSelection;setEngineChoice(choice);if(choice==='llamafile'||choice==='ollama')setBackend('CPU');}}><option value="automatic">{t('Automatic')}</option>{(engine?.engines??[]).map(candidate=><option value={candidate.id} key={candidate.id} disabled={candidate.state==='missing'||candidate.state==='blocked'}>{candidate.id} · {t(candidate.state)}</option>)}</select>
        {engine?.engines?.map(candidate=><div className="engine" key={candidate.id}><b>{candidate.id} · {t(candidate.state)}</b><small>{t(candidate.detail)}</small></div>)}
        <div className="engine-list">{(engine?.runtimeCandidates??[]).map(item=><div className="engine" key={item.backend}><b>llama.cpp · {item.backend}</b><small>{item.version} · {t(item.verified?'Verified this session':item.installed?'File detected · validation pending':'Portable binary not found')}</small></div>)}</div>
        <label htmlFor="model-select">{t('Local GGUF model')}</label><select id="model-select" value={modelId} disabled={locked||ready} onChange={e=>setModelId(e.target.value)}><option value="">{t('Select a local model')}</option>{engine?.models.filter(model=>!model.embeddingOnly).map(model=><option key={model.id} value={model.id}>{model.name} · {model.quantization}</option>)}</select>
        {selected&&<dl className="model-details"><dt>{t('Architecture')}</dt><dd>{selected.architecture}</dd><dt>{t('Model size')}</dt><dd>{bytes(selected.sizeBytes)}</dd><dt>{t('Parameters')}</dt><dd>{(selected.parameters/1e9).toFixed(2)} B</dd><dt>{t('Maximum context')}</dt><dd>{selected.contextLength.toLocaleString(language)}</dd><dt>{t('Chat template')}</dt><dd>{t(selected.chatTemplate?'Detected':'Unavailable')}</dd></dl>}
        {engine?.rejectedModels.map(model=><p className="alert" key={model.name}>{model.name} · {model.reason}</p>)}
        <label htmlFor="backend-select">{t('Proposed backend')}</label><select id="backend-select" value={backend} disabled={locked||ready} onChange={e=>setBackend(e.target.value as BackendId)}>{['CPU','CUDA','Vulkan','Metal'].map(name=><option key={name}>{name}</option>)}</select>
        <div className="inference-actions"><button className="secondary" disabled={locked||ready} onClick={()=>action(()=>api.scan())}>{t('Scan local models')}</button><button className="primary" disabled={locked||ready||!modelId||(engineChoice==='automatic'&&!engine?.recommendedEngine)} onClick={()=>action(()=>api.load(modelId,backend,engineChoice))}>{t('Load model')}</button><button className="secondary" disabled={!ready||locked} onClick={()=>action(()=>api.unload())}>{t('Unload model')}</button></div>
        <p>{t('Backend candidates require real engine verification. A model fit estimate is advisory.')}</p>
      </section>
      <section className="pane inference-chat"><h2>{t('Test prompt')}</h2><label htmlFor="test-prompt">{t('Enter a synthetic question')}</label><textarea id="test-prompt" rows={4} maxLength={4000} value={prompt} placeholder={t('Ask for a short fictional story…')} disabled={generating} onChange={e=>setPrompt(e.target.value)}/>
        <div className="inference-actions"><button className="primary" disabled={!ready||locked||!prompt.trim()} onClick={()=>action(()=>api.generate(prompt))}>{t('Generate response')}</button><button className="secondary" disabled={!generating} onClick={()=>action(()=>api.cancel())}>{t('Stop and unload')}</button><button className="secondary" disabled={generating||locked} onClick={()=>{setPrompt('');void action(()=>api.clear());}}>{t('Clear conversation')}</button></div>
        <div className="response-header"><h3>{t('AI response')}</h3><span className="badge">{t(engine?.generation??'idle')}</span></div><div className="inference-response" role="status" aria-live="polite">{engine?.response||t('The generated response will appear here.')}</div>
        <dl className="inference-metrics"><dt>{t('Selected inference backend')}</dt><dd>{engine?.acceleration==='gpu'?engine.settings?.backend:engine?.acceleration==='cpu'?'CPU':t('Unverified')}</dd><dt>{t('GPU layers')}</dt><dd>{engine?.offloadedLayers??t('Unavailable')}</dd>{engine?.engine==='ollama'&&<><dt>{t('Actual model allocation')}</dt><dd>{bytes(engine.actualModelAllocationBytes??null)}</dd><dt>{t('Actual model VRAM')}</dt><dd>{bytes(engine.actualModelVramBytes??null)}</dd></>}<dt>{t('Active context size')}</dt><dd>{(ready||generating)?engine?.settings?.context??t('Unavailable'):t('Unavailable')}</dd><dt>{t('Tokens per second')}</dt><dd>{metric(timings?.tokensPerSecond??null)}</dd><dt>{t('Prompt processing time')}</dt><dd>{metric(timings?.promptMs??null,' ms')}</dd><dt>{t('Generation time')}</dt><dd>{metric(timings?.generationMs??null,' ms')}</dd><dt>{t('Generated tokens')}</dt><dd>{metric(timings?.generatedTokens??null)}</dd><dt>{t('System RAM in use')}</dt><dd>{bytes(usedRam)}</dd>{status.hardware.nvidia.devices.map(device=><React.Fragment key={device.index}><dt>GPU {device.index} · {t('Used VRAM')}</dt><dd>{bytes(device.usedMemoryBytes)}</dd></React.Fragment>)}</dl>
      </section>
    </div>
  </>;
}
