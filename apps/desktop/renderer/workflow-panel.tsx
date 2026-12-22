import React,{useEffect,useState} from 'react';
import {WORKFLOW_RECIPES,recommendWorkflow,type WorkflowRecipe,type WorkflowRecord} from '../../../packages/contracts/workflows';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';

const recipeLabels:Record<WorkflowRecipe,string>={'source-report':'Extract source report',summary:'Summarise documents',comparison:'Compare documents',translation:'Translate excerpts','draft-report':'Draft a report'};
const stepLabels={extract:'Extract verified source excerpts',analyse:'Generate local AI analysis',review:'Review and approve draft',save:'Save Word document'};

export function WorkflowPanel({conversationId,language,disabled,modelReady,initialInstruction,onBusy,onRefresh,onError}:{conversationId:string;language:Language;disabled:boolean;modelReady:boolean;initialInstruction:string;onBusy:(busy:boolean)=>void;onRefresh:()=>Promise<void>;onError:(message:string)=>void}){
  const t=(value:string)=>translate(language,value),api=window.pocket.workflows;
  const detail=(value:string)=>{
    if(language==='fr'){
      const extracted=value.match(/^(\d+) extracted excerpts; (\d+) limitations$/);
      if(extracted)return `${extracted[1]} extraits obtenus, ${extracted[2]} limites`;
      const response=value.match(/^Local response completed with (\d+) supplied excerpts$/);
      if(response)return `Réponse locale terminée avec ${response[1]} extraits fournis`;
    }
    return t(value);
  };
  const [records,setRecords]=useState<WorkflowRecord[]>([]);
  const [recipe,setRecipe]=useState<WorkflowRecipe>(()=>recommendWorkflow(initialInstruction));
  const [instruction,setInstruction]=useState(()=>initialInstruction.slice(0,1200));
  const [selected,setSelected]=useState<string|null>(null);
  const [acting,setActing]=useState(false);
  const [cancelling,setCancelling]=useState(false);
  const current=records.find(record=>record.id===selected)??records[0];
  useEffect(()=>{
    let live=true;
    const refresh=()=>api.list(conversationId).then(value=>{if(live)setRecords(value);}).catch(error=>{if(live)onError(String(error));});
    void refresh();const timer=setInterval(()=>void refresh(),750);
    return()=>{live=false;clearInterval(timer);};
  },[conversationId]);
  const merge=(record:WorkflowRecord)=>{setRecords(previous=>[record,...previous.filter(item=>item.id!==record.id)]);setSelected(record.id);};
  async function action(operation:()=>Promise<WorkflowRecord>){
    if(acting||disabled)return;
    setActing(true);onBusy(true);
    try{merge(await operation());await onRefresh();}catch(error){onError(String(error));}
    finally{setActing(false);onBusy(false);}
  }
  async function cancel(record:WorkflowRecord){
    if(cancelling)return;setCancelling(true);
    try{merge(await api.cancel(record.id));await onRefresh();}catch(error){onError(String(error));}finally{setCancelling(false);}
  }
  const retrySave=current&&['failed','interrupted'].includes(current.state)&&current.approvedAt&&current.steps.some(step=>step.id==='save'&&['failed','interrupted'].includes(step.state));
  return <section className="workflow-panel" aria-label={t('Local workflows')}>
    <div className="workflow-plan"><div><h3>{t('Local workflows')}</h3><p>{t('Choose a task for your attached PDF, Word or Excel documents. Review the result before saving.')}</p></div>
      <label>{t('Workflow task')}<select value={recipe} disabled={disabled||acting} onChange={event=>setRecipe(event.target.value as WorkflowRecipe)}>{WORKFLOW_RECIPES.map(value=><option key={value} value={value}>{t(recipeLabels[value])}</option>)}</select></label>
      <label>{t(recipe==='translation'?'Target language and instructions':'Your instructions (optional)')}<textarea value={instruction} maxLength={1200} rows={2} disabled={disabled||acting} onChange={event=>setInstruction(event.target.value)}/></label>
      <button className="secondary" disabled={disabled||acting||(recipe==='translation'&&!instruction.trim())} onClick={()=>void action(()=>api.prepare(conversationId,recipe,instruction))}>{t('Prepare workflow')}</button>
    </div>
    {records.length>1&&<label>{t('Workflow history')}<select value={current?.id??''} disabled={acting} onChange={event=>setSelected(event.target.value)}>{records.map(record=><option key={record.id} value={record.id}>{t(recipeLabels[record.recipe])} · {t(record.state)} · {new Date(record.createdAt).toLocaleString(language)}</option>)}</select></label>}
    {current&&<div className="workflow-record" aria-live="polite" aria-atomic="false">
      <div className="workflow-heading"><b>{t(recipeLabels[current.recipe])}</b><span className="status-pill">{t(current.state)}</span></div>
      <small>{current.attachments.map(file=>file.name).join(' · ')}</small>
      {current.instruction&&<p>{current.instruction}</p>}
      <ol className="workflow-steps">{current.steps.map(step=><li key={step.id}><b>{t(stepLabels[step.id])}</b><span>{t(step.state)}</span>{step.detail&&<small>{detail(step.detail)}</small>}</li>)}</ol>
      {current.error&&<p role="alert">{current.error}</p>}
      {current.state==='awaiting-approval'&&<p>{t('The result is in this conversation. Review the source excerpts before saving.')}</p>}
      {current.state==='complete'&&<p>{t('Word draft saved in Generated.')}</p>}
      {current.state==='planned'&&current.recipe!=='source-report'&&!modelReady&&<small>{t('Load a local model to start chatting.')}</small>}
      <div className="response-actions">
        {current.state==='planned'&&<button className="primary" disabled={disabled||acting||(current.recipe!=='source-report'&&!modelReady)} onClick={()=>void action(()=>api.run(current.id))}>{t('Run workflow')}</button>}
        {(current.state==='awaiting-approval'||retrySave)&&<button className="primary" disabled={disabled||acting} onClick={()=>void action(()=>api.approve(current.id))}>{t(retrySave?'Reapprove and recover draft':'Approve and save Word draft')}</button>}
        {(current.state==='planned'||current.state==='running'||current.state==='awaiting-approval')&&<button className="secondary" disabled={cancelling} onClick={()=>void cancel(current)}>{t(cancelling?'Cancelling…':'Cancel workflow')}</button>}
      </div>
      <details><summary>{t('Execution events')}</summary><ol>{current.events.map(event=><li key={event.sequence}><time>{new Date(event.at).toLocaleTimeString(language)}</time> · {detail(event.detail)}</li>)}</ol></details>
    </div>}
  </section>;
}
