import React,{useState} from 'react';
import type {Language} from '../../../packages/contracts/deployment';
import type {Project,ProjectFile} from '../../../packages/contracts/projects';
import type {FormReview,FormReviewInput,AIFormCheckInput,TemplateKind} from '../../../packages/contracts/form-review';
import {translate} from '../../../packages/contracts/localization';

const isStructured=(file:ProjectFile)=>/\.(txt|csv)$/i.test(file.name);
const isAIReadable=(file:ProjectFile)=>/\.(pdf|docx|xlsx|txt|csv|md|markdown)$/i.test(file.name);
const kindLabels:Record<TemplateKind,string>={'reference-form':'Reference form',checklist:'Approved checklist','general-template':'General template'};
const findingLabels:Record<FormReview['findings'][number]['kind'],string>={missing:'Missing field','incomplete-section':'Incomplete section',inconsistency:'Possible inconsistency','missing-support':'Missing supporting document','extra-field':'Field not in reference'};

export function FormAnalyserDialog({project,language,working,modelReady,generating,onStop,onImport,onApprove,onAnalyse,onCheck}:{project:Project;language:Language;working:boolean;modelReady:boolean;generating:boolean;onStop:()=>void;onImport:()=>void;onApprove:(id:string,kind:TemplateKind)=>void;onAnalyse:(input:FormReviewInput)=>void;onCheck:(input:AIFormCheckInput)=>void}){
  const t=(text:string)=>translate(language,text);
  const [mode,setMode]=useState<'ai'|'structured'>('ai');
  const [referenceId,setReference]=useState('');
  const [completedId,setCompleted]=useState('');
  const [checklistId,setChecklist]=useState('');
  const [supportingIds,setSupporting]=useState<string[]>([]);
  const ai=mode==='ai';
  const structured=project.documents.filter(ai?isAIReadable:isStructured);
  const approved=project.approvedTemplates??[];
  const referenceApproved=approved.some(item=>item.fileId===referenceId&&item.kind==='reference-form');
  const checklistApproved=!checklistId||approved.some(item=>item.fileId===checklistId&&item.kind==='checklist');
  const ids=[referenceId,completedId,checklistId,...supportingIds].filter(Boolean);
  const distinct=new Set(ids).size===ids.length;
  const options=structured.map(file=><option key={file.id} value={file.id}>{file.name}</option>);
  function switchMode(next:'ai'|'structured'){setMode(next);setReference('');setCompleted('');setChecklist('');setSupporting([]);}
  return <><h2>{t('Form Analyser')}</h2><div className="form-mode-switch"><button type="button" className={ai?'primary':'secondary'} disabled={working} aria-pressed={ai} onClick={()=>switchMode('ai')}>{t('AI Form Checker')}</button><button type="button" className={ai?'secondary':'primary'} disabled={working} aria-pressed={!ai} onClick={()=>switchMode('structured')}>{t('Exact field comparison')}</button></div>
    <p>{t(ai?'Check a completed PDF, Word, Excel or text form for possible omissions, inconsistencies and missing evidence. Select an optional reference and checklist.':'Compare structured TXT or two-column CSV forms using actual fields and approved references.')}</p>
    {ai&&<p className="capability-note">{t('The AI reviews selected readable excerpts. Scanned PDFs need OCR. Check every finding before relying on it.')}</p>}
    {ai&&!modelReady&&!working&&<p className="chat-alert">{t('Load a local model before using the AI Form Checker.')}</p>}
    <div className="form-project-tag">▱ {project.name}</div>
    <button type="button" className="secondary" disabled={working} onClick={onImport}>{t('Add files')}</button>
    <form onSubmit={event=>{event.preventDefault();if(ai)onCheck({referenceId:referenceId||null,completedId,checklistId:checklistId||null,supportingIds,language});else onAnalyse({referenceId,completedId,checklistId:checklistId||null,supportingIds});}}>
      <label>{t(ai?'Reference form (optional)':'Blank reference form')}<select required={!ai} disabled={working} value={referenceId} onChange={event=>{setReference(event.target.value);setSupporting(current=>current.filter(id=>id!==event.target.value));}}><option value="">{t(ai?'None selected':'Select a file')}</option>{options}</select></label>
      {!ai&&referenceId&&<div className="template-confirm">{referenceApproved?<span className="badge">{t('Approved reference')}</span>:<button type="button" className="secondary" disabled={working} onClick={()=>onApprove(referenceId,'reference-form')}>{t('Approve as reference')}</button>}</div>}
      <label>{t('Completed form')}<select required disabled={working} value={completedId} onChange={event=>{setCompleted(event.target.value);setSupporting(current=>current.filter(id=>id!==event.target.value));}}><option value="">{t('Select a file')}</option>{options}</select></label>
      <label>{t('Checklist or procedure (optional)')}<select disabled={working} value={checklistId} onChange={event=>{setChecklist(event.target.value);setSupporting(current=>current.filter(id=>id!==event.target.value));}}><option value="">{t('None selected')}</option>{options}</select></label>
      {!ai&&checklistId&&<div className="template-confirm">{checklistApproved?<span className="badge">{t('Approved checklist')}</span>:<button type="button" className="secondary" disabled={working} onClick={()=>onApprove(checklistId,'checklist')}>{t('Approve as checklist')}</button>}</div>}
      <fieldset><legend>{t(ai?'Supporting documents (up to four)':'Supporting documents')}</legend>{project.documents.length?project.documents.filter(file=>(!ai||isAIReadable(file))&&![referenceId,completedId,checklistId].includes(file.id)).map(file=><label className="check" key={file.id}><input type="checkbox" disabled={working||(ai&&supportingIds.length>=4&&!supportingIds.includes(file.id))} checked={supportingIds.includes(file.id)} onChange={event=>setSupporting(current=>event.target.checked?[...current,file.id]:current.filter(id=>id!==file.id))}/>{file.name}{!ai&&!isStructured(file)&&' · '+t('Filename check only')}</label>):<small>{t('No files yet')}</small>}</fieldset>
      {!ai&&<details className="form-format-help"><summary>{t('Supported structured form format')}</summary><p>{t('TXT uses Field: value and optional [Section] headings. CSV uses a field,value header. Checklist lines use Required document: filename. Blank field values count as missing.')}</p></details>}
      {!distinct&&<p className="chat-alert">{t('Select a different file for each form role')}</p>}
      <button type="submit" className="primary" disabled={working||!completedId||!distinct||(ai?!modelReady:!referenceId||!referenceApproved||!checklistApproved)}>{t(ai?(working?'Checking with local AI…':'Check form with AI'):'Compare forms')}</button>
      {ai&&generating&&<button type="button" className="secondary" onClick={onStop}>{t('Stop generation')}</button>}
    </form>
  </>;
}

export function ApprovedTemplatesPanel({projects,language,locked,working,onImport,onApprove}:{projects:Project[];language:Language;locked:boolean;working:boolean;onImport:(project:Project)=>void;onApprove:(projectId:string,fileId:string,kind:TemplateKind)=>void}){
  const t=(text:string)=>translate(language,text);
  const [projectId,setProject]=useState('');
  const [fileId,setFile]=useState('');
  const [kind,setKind]=useState<TemplateKind>('reference-form');
  const project=projects.find(item=>item.id===projectId);
  return <section className="pane template-panel"><p>{t('Import a reference into a project and explicitly approve it for that project. Institutional approval remains locked.')}</p>
    <div className="setting"><label>{t('Project')}</label><select aria-label={t('Project')} value={projectId} disabled={locked||working} onChange={event=>{setProject(event.target.value);setFile('');}}><option value="">{t('Select project')}</option>{projects.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
    {project&&<><div className="setting"><label>{t('Reference file')}</label><select aria-label={t('Reference file')} value={fileId} onChange={event=>setFile(event.target.value)}><option value="">{t('Select a file')}</option>{project.documents.map(file=><option value={file.id} key={file.id}>{file.name}</option>)}</select></div>
      <div className="setting"><label>{t('Template category')}</label><select aria-label={t('Template category')} value={kind} onChange={event=>setKind(event.target.value as TemplateKind)}>{Object.entries(kindLabels).map(([id,label])=><option key={id} value={id}>{t(label)}</option>)}</select></div>
      <div className="template-actions"><button className="secondary" disabled={working||locked} onClick={()=>onImport(project)}>{t('Import reference file')}</button><button className="primary" disabled={!fileId||working||locked} onClick={()=>onApprove(project.id,fileId,kind)}>{t('Approve template')}</button></div>
      <h2>{t('Approved for this project')}</h2>{(project.approvedTemplates??[]).length?(project.approvedTemplates??[]).map(item=><div className="setting" key={item.fileId}><div><strong>{project.documents.find(file=>file.id===item.fileId)?.name??t('Unavailable')}</strong><p>{t(kindLabels[item.kind])} · {new Date(item.approvedAt).toLocaleDateString(language)}</p></div><span className="badge">{t('Approved')}</span></div>):<p>{t('No approved templates yet')}</p>}</>}
    <p className="capability-note">{t('Templates are stored locally with a content digest. Word drafts, PDF analysis and knowledge libraries remain planned.')}</p>
  </section>;
}

function formatReport(review:FormReview,language:Language):string{
  const t=(text:string)=>translate(language,text);
  return [t('Form comparison report'),t('Reference form')+': '+review.referenceName,t('Completed form')+': '+review.completedName,t('Approved checklist')+': '+(review.checklistName??t('None selected')),'',
    t('Completed fields')+': '+review.completedFields,t('Missing fields')+': '+review.missingFields,t('Incomplete sections')+': '+review.incompleteSections,t('Potential inconsistencies')+': '+review.potentialInconsistencies,t('Missing supporting documents')+': '+(review.checklistName?review.missingSupportingDocuments:t('Not assessed')),'',
    ...review.findings.map(item=>'- '+t(findingLabels[item.kind])+': '+item.field+' ['+item.sources.join('; ')+']'),
    ...(review.unparsedSupportingFiles.length?['',t('Filename check only')+': '+review.unparsedSupportingFiles.join(', ')]:[]),'',t('Structured comparison only. Human review required; no legal validity determination.')].join('\n');
}
export function FormReviewCard({review,language,onSave,working}:{review:FormReview;language:Language;onSave:(text:string)=>void;working:boolean}){
  const t=(text:string)=>translate(language,text);
  const [editable,setEditable]=useState<string|null>(null);
  const report=formatReport(review,language);
  return <article className="message form-review-card">
    <div className="message-label">{t('Form Analyser')} · {t('Structured local comparison')}</div><h3>{t('Form comparison completed')}</h3>
    <div className="review-metrics"><div><b>{review.completedFields}</b><small>{t('Completed fields')}</small></div><div><b>{review.missingFields}</b><small>{t('Missing fields')}</small></div><div><b>{review.incompleteSections}</b><small>{t('Incomplete sections')}</small></div><div><b>{review.potentialInconsistencies}</b><small>{t('Potential inconsistencies')}</small></div><div><b>{review.checklistName?review.missingSupportingDocuments:t('Not assessed')}</b><small>{t('Missing supporting documents')}</small></div></div>
    <p>{t('Reference form')}: {review.referenceName} · {t('Completed form')}: {review.completedName}</p>
    {review.findings.length?<ul className="review-findings">{review.findings.map((finding,index)=><li key={index}><strong>{t(findingLabels[finding.kind])} · {finding.field}</strong><small>{finding.sources.join(' · ')}</small></li>)}</ul>:<p>{t('No differences found within the compared fields.')}</p>}
    {review.unparsedSupportingFiles.length>0&&<p>{t('Filename check only')}: {review.unparsedSupportingFiles.join(', ')}</p>}
    <p className="capability-note">{t('Structured comparison only. Human review required; no legal validity determination.')}</p>
    <label>{t('Editable review draft')}<textarea className="review-text" value={editable??report} onChange={event=>setEditable(event.target.value)} maxLength={128*1024} rows={7}/></label>
    <button className="secondary" disabled={working||!(editable??report).trim()} onClick={()=>onSave(editable??report)}>{t('Save review to project')}</button>
  </article>;
}
