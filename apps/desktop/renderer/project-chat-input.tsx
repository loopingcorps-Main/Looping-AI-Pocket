import React,{useId,useState} from 'react';
import type {ProjectFile} from '../../../packages/contracts/projects';
import type {Language} from '../../../packages/contracts/deployment';
import {translate} from '../../../packages/contracts/localization';
import {activeFileMention,insertFileMention,mentionedProjectFiles,readableProjectFile} from '../../../packages/contracts/project-file-mentions';
import {FileGlyph} from './project-file-map';

type Props={files:ProjectFile[];projectScope:boolean;includeFiles?:boolean;onScopeChange?:(include:boolean)=>void;value:string;onChange:(value:string)=>void;inputRef:React.RefObject<HTMLTextAreaElement|null>;language:Language;disabled:boolean};

export function ProjectChatInput({files,projectScope,includeFiles=true,onScopeChange,value,onChange,inputRef,language,disabled}:Props){
  const t=(s:string)=>translate(language,s),listId=useId();
  const [cursor,setCursor]=useState(0),[dismissed,setDismissed]=useState(false),[highlight,setHighlight]=useState(0);
  const mention=projectScope&&includeFiles&&!disabled&&!dismissed?activeFileMention(value,cursor):null;
  const options=mention?files.filter(file=>file.name.toLowerCase().includes(mention.query.toLowerCase())).sort((a,b)=>Number(!readableProjectFile(a.name))-Number(!readableProjectFile(b.name))||a.name.localeCompare(b.name,language)).slice(0,8):[];
  const selected=Math.min(highlight,Math.max(0,options.length-1));
  let scopedCount=0;
  if(projectScope)try{scopedCount=mentionedProjectFiles(value,files).length;}catch{/* A partially typed reference is still being edited. */}
  function update(next:string,nextCursor:number){
    if(next.length>4000)return;
    setDismissed(false);setHighlight(0);setCursor(nextCursor);onChange(next);
    requestAnimationFrame(()=>{inputRef.current?.focus();inputRef.current?.setSelectionRange(nextCursor,nextCursor);});
  }
  function choose(file:ProjectFile){if(!mention)return;const next=insertFileMention(value,mention.start,mention.end,file.name);update(next.text,next.cursor);}
  function openPicker(){
    if(!files.length||disabled)return;
    onScopeChange?.(true);
    const existing=activeFileMention(value,inputRef.current?.selectionStart??value.length);
    if(existing){setCursor(inputRef.current?.selectionStart??value.length);setDismissed(false);setHighlight(0);inputRef.current?.focus();return;}
    const addition=(value&&!/\s$/.test(value)?' ':'')+'/';
    update(value+addition,value.length+addition.length);
  }
  return <div className="project-chat-input">
    {projectScope&&<div className="project-chat-scope"><select aria-label={t('File context')} className="project-context-select" value={includeFiles?'project':'none'} disabled={disabled} onChange={event=>onScopeChange?.(event.target.value==='project')}><option value="project">{scopedCount?t('Selected files')+' ('+scopedCount+')':t('All project text files')+' ('+files.filter(file=>readableProjectFile(file.name)).length+')'}</option><option value="none" disabled={scopedCount>0}>{t('Chat only')}</option></select><button type="button" className="select-chat-file" onClick={openPicker} disabled={disabled||!files.length}>{t('Select file')} <kbd>/</kbd></button></div>}
    <textarea ref={inputRef} aria-label={t('Message Looping AI')} aria-autocomplete={projectScope?'list':undefined} aria-controls={mention?listId:undefined} aria-activedescendant={mention&&options.length?listId+'-'+selected:undefined} placeholder={t('Message Looping AI')} value={value} onChange={e=>{setCursor(e.target.selectionStart);setDismissed(false);setHighlight(0);if(projectScope&&(activeFileMention(e.target.value,e.target.selectionStart)||e.target.value.includes('/"')))onScopeChange?.(true);onChange(e.target.value);}} onSelect={e=>{setCursor(e.currentTarget.selectionStart);}} onKeyDown={e=>{
      if(!mention)return;
      if(e.key==='Escape'){e.preventDefault();setDismissed(true);}
      else if(options.length&&e.key==='ArrowDown'){e.preventDefault();setHighlight((selected+1)%options.length);}
      else if(options.length&&e.key==='ArrowUp'){e.preventDefault();setHighlight((selected+options.length-1)%options.length);}
      else if(options.length&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();choose(options[selected]);}
    }} disabled={disabled} maxLength={4000} rows={3}/>
    {mention&&<div className="file-mention-picker" id={listId} role="listbox" aria-label={t('Select project file')}>
      {options.length?options.map((file,index)=><button type="button" key={file.id} role="option" id={listId+'-'+index} aria-selected={index===selected} className={index===selected?'selected':''} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(file)}><FileGlyph name={file.name}/><span>{file.name}{!readableProjectFile(file.name)&&<small>{t('Stored only')}</small>}</span></button>):<p role="status">{t('No matching project files')}</p>}
    </div>}
  </div>;
}
