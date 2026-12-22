import React,{useEffect,useState} from 'react';
import type {Language} from '../../../packages/contracts/deployment';
import type {Project} from '../../../packages/contracts/projects';
import type {ProjectReportInput,SpreadsheetInspection} from '../../../packages/contracts/reports';
import {translate} from '../../../packages/contracts/localization';

export function ProjectReportDialog({project,language,messageId,initialFormat,initialYear,preferredFileId,working,onCreate}:{project:Project;language:Language;messageId:string|null;initialFormat:'pdf'|'xlsx';initialYear:string;preferredFileId:string;working:boolean;onCreate:(input:ProjectReportInput)=>void}){
  const t=(text:string)=>translate(language,text);
  const [format,setFormat]=useState(initialFormat);
  const [title,setTitle]=useState(initialYear?`${initialYear} ${t('Project report')}`:t('Project report'));
  const [fileId,setFileId]=useState(preferredFileId);
  const [year,setYear]=useState(initialYear);
  const [inspection,setInspection]=useState<SpreadsheetInspection|null>(null);
  const [sheet,setSheet]=useState('');
  const [dateColumn,setDateColumn]=useState('');
  const [amountColumn,setAmountColumn]=useState('');
  const [inspecting,setInspecting]=useState(false);
  const [error,setError]=useState('');
  const workbookFiles=project.documents.filter(file=>/\.xlsx$/i.test(file.name));
  useEffect(()=>{
    setInspection(null);setSheet('');setDateColumn('');setAmountColumn('');setError('');
    if(!fileId||format!=='xlsx'){setInspecting(false);return;}
    let live=true;setInspecting(true);
    void window.pocket.projects.inspectSpreadsheet(project.id,fileId).then(result=>{if(!live)return;setInspection(result);const item=result.sheets[0];if(item){setSheet(item.name);setDateColumn(item.suggestedDateColumn===null?'':String(item.suggestedDateColumn));}}).catch(cause=>{if(live)setError(String(cause));}).finally(()=>{if(live)setInspecting(false);});
    return()=>{live=false;};
  },[fileId,format,project.id]);
  const selected=inspection?.sheets.find(item=>item.name===sheet);
  const selectedYear=year.trim()?Number(year):null;
  const validYear=selectedYear===null||Number.isInteger(selectedYear)&&selectedYear>=1900&&selectedYear<=2100;
  const valid=title.trim()&&(format==='pdf'?!!messageId:fileId?!!selected&&validYear&&(selectedYear===null||dateColumn!==''):!!messageId);
  return <form onSubmit={event=>{event.preventDefault();if(!valid)return;onCreate({format,title:title.trim(),messageId,sourceFileId:format==='xlsx'&&fileId?fileId:null,sheet:format==='xlsx'&&fileId?sheet:null,year:format==='xlsx'&&fileId?selectedYear:null,dateColumn:format==='xlsx'&&fileId&&dateColumn!==''?Number(dateColumn):null,amountColumn:format==='xlsx'&&fileId&&amountColumn!==''?Number(amountColumn):null});}}>
    <h2>{t('Create project report')}</h2><p>{t('Create a new file inside the project Generated folder.')}</p>
    <div className="form-mode-switch"><button type="button" disabled={working||!messageId} className={format==='pdf'?'primary':'secondary'} aria-pressed={format==='pdf'} onClick={()=>setFormat('pdf')}>PDF</button><button type="button" disabled={working} className={format==='xlsx'?'primary':'secondary'} aria-pressed={format==='xlsx'} onClick={()=>setFormat('xlsx')}>Excel (.xlsx)</button></div>
    <label>{t('Report title')}<input value={title} maxLength={80} required disabled={working} onChange={event=>setTitle(event.target.value)}/></label>
    {format==='xlsx'&&<>
      <label>{t('Source workbook (optional)')}<select disabled={working||inspecting} value={fileId} onChange={event=>setFileId(event.target.value)}><option value="">{t('AI response and citations only')}</option>{workbookFiles.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}</select></label>
      {inspecting&&<p role="status">{t('Reading source workbook…')}</p>}
      {selected&&<><label>{t('Worksheet')}<select value={sheet} disabled={working} onChange={event=>{setSheet(event.target.value);const found=inspection?.sheets.find(item=>item.name===event.target.value);setDateColumn(found?.suggestedDateColumn==null?'':String(found.suggestedDateColumn));setAmountColumn('');}}>{inspection?.sheets.map(item=><option key={item.name} value={item.name}>{item.name} ({item.rowCount})</option>)}</select></label>
      <label>{t('Report year (optional)')}<input type="number" min="1900" max="2100" value={year} disabled={working} onChange={event=>setYear(event.target.value)} placeholder={t('All years')}/></label>
      <label>{t('Date or year column')}<select value={dateColumn} disabled={working} required={selectedYear!==null} onChange={event=>setDateColumn(event.target.value)}><option value="">{t('Select a column')}</option>{selected.columns.map(column=><option key={column.index} value={column.index}>{column.name}</option>)}</select></label>
      <label>{t('Numeric amount column (optional)')}<select value={amountColumn} disabled={working} onChange={event=>setAmountColumn(event.target.value)}><option value="">{t('No amount totals')}</option>{selected.columns.map(column=><option key={column.index} value={column.index}>{column.name}</option>)}</select></label>
      <small className="capability-note">{t('Excel includes matching source rows, period counts and optional numeric-column totals. Source formulas and formatting are not reproduced; check currency and units.')}</small>{inspection?.warnings.map(warning=><small className="capability-note" key={warning}>{warning}</small>)}</>}
    </>}
    {format==='pdf'&&<p className="capability-note">{t('A paginated PDF contains the completed local AI response and its source excerpts.')}</p>}
    {!messageId&&format==='pdf'&&<p role="alert">{t('Generate an AI response first.')}</p>}
    {error&&<p className="chat-alert" role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={!valid||working||inspecting}>{t(working?'Creating report…':'Create report')}</button>
  </form>;
}
