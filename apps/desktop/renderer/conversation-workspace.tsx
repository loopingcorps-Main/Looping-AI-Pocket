import {neuroStreamingText,savedNeuroRefusal,savedNeuroRefusalSource} from '../../../packages/contracts/neuro-persona.ts';
import {PROJECT_MEMORY_LIMIT,VERSION_COMPARE_EXTENSIONS} from '../../../packages/contracts/document-comparison';
import {CHAT_DOCUMENT_EXTENSIONS} from '../../../packages/contracts/documents';
import {VersionComparisonDialog} from './version-comparison';
import React,{useEffect,useRef,useState} from 'react';
import {translate} from '../../../packages/contracts/localization';
import type {ChatSnapshot,Conversation} from '../../../packages/contracts/projects';
import type {Language} from '../../../packages/contracts/deployment';
import type {Status} from '../../../packages/contracts/pocket';
import type {InferenceStatus} from '../../../packages/contracts/inference';
import type {ModelHubStatus} from '../../../packages/contracts/model-hub';
import type {FormReviewInput,AIFormCheckInput} from '../../../packages/contracts/form-review';
import {ApprovedTemplatesPanel,FormAnalyserDialog,FormReviewCard} from './form-analyser';
import {SoftwareUpdates} from './software-updates';
import {FeatureUpdates} from './feature-updates';
import {SafeMarkdown} from './safe-markdown';
import {DocumentSources} from './document-sources';
import {DocumentReadCard} from './document-read-card';
import {WorkflowPanel} from './workflow-panel';
import {ProjectReportDialog} from './project-report';
import type {ProjectReportInput} from '../../../packages/contracts/reports';
import type {ProjectDocumentMap} from '../../../packages/contracts/project-links';
import {FileGlyph,ProjectFileMap,ProjectFileOverview} from './project-file-map';
import {ProjectStorage} from './project-storage';
import {ProfileResetPanel} from './profile-reset-panel';
import {NeuroWelcomeHelmet,NeuroFloatingCompanion} from './companion/pocky';
import {companionDisplaySize} from './companion/playground';
import type {CompanionPreferences,CompanionAlivePreferences} from '../../../packages/contracts/companion';
import {NeuroCueTracker,type NeuroAudio} from './companion/sound';
import type {Signal} from './companion/behavior';
import {ProjectChatInput} from './project-chat-input';
import {activeFileMention,insertFileMention,mentionedProjectFiles,readableProjectFile} from '../../../packages/contracts/project-file-mentions';

type Category='General'|'AI Models'|'Storage'|'Approved templates'|'Privacy and Security'|'Advanced hardware settings'|'Software Updates'|'Feature Updates';
type Dialog='review'|'project'|'form'|'preview'|'report'|'project-settings'|'versions'|'document-map'|null;
interface SettingsContent { General:React.ReactNode; 'AI Models':React.ReactNode; 'Privacy and Security':React.ReactNode; Advanced:React.ReactNode }
const empty:ChatSnapshot={projects:[],conversations:[],assistants:[]};
const allChats=(snapshot:ChatSnapshot)=>[...snapshot.conversations,...snapshot.projects.flatMap(p=>p.conversations)].sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));

export function ConversationWorkspace({companion,companionAlive,neuroAudio,onCompanionMove,status,language,settings,save,eject,closing,appError}:{companion:CompanionPreferences;companionAlive:CompanionAlivePreferences;neuroAudio:NeuroAudio;onCompanionMove:(x:number,y:number)=>void;status:Status;language:Language;settings:SettingsContent;save:()=>void;eject:()=>void;closing:boolean;appError?:string}){
  const t=(text:string)=>translate(language,text);
  const locked=status.deploymentProfile==='institutional';
  const [data,setData]=useState<ChatSnapshot>(empty);
  const [active,setActive]=useState<string|null>(null);
  const [engine,setEngine]=useState<InferenceStatus|null>(null);
  const [modelHub,setModelHub]=useState<ModelHubStatus|null>(null);
  const [prompt,setPrompt]=useState('');
  const [includeProjectFiles,setIncludeProjectFiles]=useState(true);
  const promptRef=useRef<HTMLTextAreaElement>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [working,setWorking]=useState(false);
  const [sending,setSending]=useState(false);
  const [engineLoading,setEngineLoading]=useState(false);
  const [initialDiscovery,setInitialDiscovery]=useState(false);
  const autoLoadAttempted=useRef(false);
  const [submitted,setSubmitted]=useState('');
  const [collapsed,setCollapsed]=useState(false);
  const [filesOpen,setFilesOpen]=useState(false);
  const [fileView,setFileView]=useState<'icons'|'list'>('icons');
  const [workflowOpen,setWorkflowOpen]=useState(false);
  const [menu,setMenu]=useState(false);
  const [dialog,setDialog]=useState<Dialog>(null);
  const [documentMap,setDocumentMap]=useState<ProjectDocumentMap|null>(null);
  const [mapFocus,setMapFocus]=useState<string|null>(null);
  const [mapScanning,setMapScanning]=useState(false);
  const [projectName,setProjectName]=useState('');
  const [projectInstructions,setProjectInstructions]=useState('');
  const [projectMemory,setProjectMemory]=useState('');
  const [projectModel,setProjectModel]=useState<string|null>(null);
  const [category,setCategory]=useState<Category|null>(null);
  const [dragging,setDragging]=useState(false);
  const [pendingFiles,setPendingFiles]=useState<File[]>([]);
  const [importAfterProject,setImportAfterProject]=useState(false);
  const [formAfterProject,setFormAfterProject]=useState(false);
  const [preview,setPreview]=useState({id:'',name:'',text:''});
  const [draftId,setDraftId]=useState('');const [editor,setEditor]=useState('');
  const [format,setFormat]=useState<'pdf'|'docx'|'xlsx'>('docx');
  const [report,setReport]=useState<{messageId:string|null;format:'pdf'|'xlsx';year:string;fileId:string}>({messageId:null,format:'xlsx',year:'',fileId:''});
  const end=useRef<HTMLDivElement>(null);
  const messagesRef=useRef<HTMLDivElement>(null);
  const chat=allChats(data).find(c=>c.id===active);
  const project=data.projects.find(p=>p.id===chat?.projectId);
  const projectScope=!!project&&!chat?.formCheck;
  useEffect(()=>{setIncludeProjectFiles(true);},[active]);
  // Derived excerpts are session-only; discard immediately when the project
  // changes, its file list changes, or the protected workspace is locked.
  useEffect(()=>{
    if(documentMap&&(locked||!status.protectedStorage||documentMap.projectId!==project?.id||documentMap.fileIds.length!==project?.documents.length||!documentMap.fileIds.every((id,index)=>project?.documents[index]?.id===id)))setDocumentMap(null);
  },[documentMap,locked,status.protectedStorage,project?.id,project?.documents]);
  const api=window.pocket.projects;
  const selectedModel=project?.modelId??modelHub?.selected??null;
  const usableModels=modelHub?.installed.filter(item=>!!item.model&&!item.model.embeddingOnly&&item.files.length===1&&(!/^[a-f0-9]{32}$/.test(item.id)||!item.blocked))??[];
  useEffect(()=>{
    if(locked)return;
    let live=true;
    api.list().then(snapshot=>{if(live){setData(snapshot);setActive(snapshot.conversations[0]?.id??null);}}).catch(e=>{if(live)setError(String(e));});
    void Promise.allSettled([
      window.pocket.inference.scan().then(value=>{if(live)setEngine(value);}),
      window.pocket.modelHub.refresh(false).then(value=>{if(live)setModelHub(value);})
    ]).then(()=>{if(live)setInitialDiscovery(true);});
    const timer=setInterval(()=>{window.pocket.inference.status().then(value=>{if(live)setEngine(value);}).catch(()=>{});window.pocket.modelHub.status().then(value=>{if(live)setModelHub(value);}).catch(()=>{});},500);
    return()=>{live=false;clearInterval(timer);};
  },[locked]);
  useEffect(()=>{
    if(chat?.messages.at(-1)?.role==='tool'&&!sending){
      const cards=messagesRef.current?.querySelectorAll('.form-review-card');
      if(cards?.length)cards.item(cards.length-1).scrollIntoView({block:'start'});
    }else end.current?.scrollIntoView({block:'end'});
  },[active,chat?.messages.length,engine?.response,sending]);
  async function run(operation:()=>Promise<ChatSnapshot>,choose?:(snapshot:ChatSnapshot)=>string|null){
    if(locked||working)return;
    setWorking(true);setError('');setNotice('');
    try{const next=await operation();setData(next);if(choose)setActive(choose(next));return next;}
    catch(e){setError(String(e));}
    finally{setWorking(false);}
  }
  async function newChat(projectId:string|null=null){
    if(working||sending)return;
    await run(()=>api.createConversation(projectId),next=>allChats(next).find(c=>!allChats(data).some(old=>old.id===c.id))?.id??null);
    setCategory(null);setPrompt('');setWorkflowOpen(false);setFilesOpen(!!projectId);
  }
  async function resetProfile(profileId:string,confirmation:string,keepBackup:boolean){
    if(locked||working||sending||engineLoading||closing)return;
    let archive:string|null=null;
    const next=await run(async()=>{const result=await api.resetProfile(profileId,confirmation,keepBackup);archive=result.archive;return result.snapshot;},()=>null);
    if(!next)return;
    setPrompt('');setSubmitted('');setPendingFiles([]);setPreview({id:'',name:'',text:''});setDraftId('');setEditor('');setProjectName('');setProjectInstructions('');setProjectMemory('');setProjectModel(null);setDialog(null);setDocumentMap(null);setMapFocus(null);setFilesOpen(false);setWorkflowOpen(false);setMenu(false);setImportAfterProject(false);setFormAfterProject(false);setIncludeProjectFiles(true);setReport({messageId:null,format:'xlsx',year:'',fileId:''});
    return {archive};
  }
  function selectChat(id:string){
    if(sending||working)return;
    setActive(id);setCategory(null);setPrompt('');setError('');setNotice('');setWorkflowOpen(false);setFilesOpen(!!allChats(data).find(item=>item.id===id)?.projectId);
  }
  async function deleteChat(id:string){
    if(locked||working||sending||engineLoading)return;
    const target=allChats(data).find(item=>item.id===id);if(!target)return;
    if(!window.confirm(t('Delete this conversation from history? Project files, saved drafts and existing backups are kept.')+'\n'+target.title))return;
    const next=await run(()=>api.deleteConversation(id),snapshot=>active!==id?active:snapshot.projects.find(project=>project.id===target.projectId)?.conversations[0]?.id??snapshot.conversations[0]?.id??null);
    if(next&&active===id){setPrompt('');setWorkflowOpen(false);setMenu(false);setSubmitted('');}
  }
  function openProjectSettings(){
    if(!project||locked||working||sending||engineLoading)return;
    setProjectInstructions(project.instructions??'');setProjectMemory(project.memory??'');setProjectModel(project.modelId??null);setError('');setDialog('project-settings');
  }
  function rememberMessage(text:string){
    if(!project||!status.protectedStorage||working||sending||engineLoading)return;
    const next=[project.memory??'',text].filter(Boolean).join('\n');
    if(next.length>PROJECT_MEMORY_LIMIT)return;
    openProjectSettings();setProjectMemory(next);
  }
  async function saveProjectSettings(event:React.FormEvent){
    event.preventDefault();if(!project)return;
    const next=await run(()=>api.projectSettings(project.id,projectInstructions,projectModel,...(status.protectedStorage?[projectMemory]:[])));
    if(next){setDialog(null);setNotice(t('Project settings saved.'));}
  }
  async function deleteProject(){
    if(!project||locked||working||sending||engineLoading)return;
    if(!window.confirm(t('Delete this project from Pocket? Its chats, files and generated reports will move to the deleted-projects backup folder on this USB.')+'\n'+project.name))return;
    const next=await run(()=>api.deleteProject(project.id),snapshot=>snapshot.conversations[0]?.id??null);
    if(next){setDialog(null);setFilesOpen(false);setWorkflowOpen(false);setPrompt('');setSubmitted('');setNotice(t('Project moved to deleted-projects backup.'));}
  }
  function openCreate(){
    if(working||sending||locked)return;
    setProjectName('');setDialog('project');setMenu(false);setError('');
  }
  function closeDialog(){
    if(dialog==='review'&&draft&&editor!==draft.body&&!window.confirm(language==='fr'?'Abandonner les modifications non enregistrées ?':'Discard unsaved changes?'))return;
    setDialog(null);setPendingFiles([]);setImportAfterProject(false);setFormAfterProject(false);setError('');
  }
  async function createProject(e:React.FormEvent){
    e.preventDefault();if(working)return;
    setWorking(true);setError('');
    try{
      let next=await api.createProject(projectName,project?null:active);
      const created=next.projects.find(p=>!data.projects.some(old=>old.id===p.id))!;
      const conversation=created.conversations[0];
      setData(next);setActive(conversation.id);setDialog(formAfterProject?'form':null);setCategory(null);setFilesOpen(true);
      if(pendingFiles.length){next=await api.dropFiles(created.id,conversation.id,pendingFiles);setData(next);}
      else if(importAfterProject){next=await api.importFiles(created.id,conversation.id);setData(next);}
    }catch(e){setError(String(e));}
    finally{setPendingFiles([]);setImportAfterProject(false);setFormAfterProject(false);setWorking(false);}
  }
  async function openFolder(){
    if(locked||working||sending)return;
    setWorking(true);setMenu(false);setError('');
    try{
      const id=await api.openFolder();
      if(id){const next=await api.list();setData(next);setActive(next.projects.find(p=>p.id===id)?.conversations[0]?.id??null);setCategory(null);setFilesOpen(true);}
    }catch(e){setError(String(e));}finally{setWorking(false);}
  }
  function addFiles(){
    setMenu(false);
    if(project&&chat){void run(()=>api.importFiles(project.id,chat.id));setFilesOpen(true);}
    else{setImportAfterProject(true);openCreate();}
  }
  function openForm(){
    setMenu(false);setError('');
    if(project&&chat){setDialog('form');setCategory(null);}
    else{setFormAfterProject(true);openCreate();}
  }
  async function analyseForm(input:FormReviewInput){
    if(!chat||!project)return;
    const next=await run(()=>api.analyseForm(chat.id,input));
    if(next){setDialog(null);setFilesOpen(true);}
  }
  async function checkForm(input:AIFormCheckInput){
    if(!chat||!project||working||sending)return;
    const existing=new Set(allChats(data).map(item=>item.id));
    setWorking(true);setError('');setNotice('');
    try{
      const next=await api.checkForm(chat.id,input);setData(next);
      const created=allChats(next).find(item=>item.formCheck&&!existing.has(item.id));
      if(!created)throw new Error('AI form check conversation was not created');
      setActive(created.id);setDialog(null);setCategory(null);setFilesOpen(true);setPrompt('');
      if(created.messages.at(-1)?.role!=='assistant')setNotice(t('No completed AI response was received.'));
    }catch(cause){
      setError(String(cause));
      try{const next=await api.list();setData(next);const created=allChats(next).find(item=>item.formCheck&&!existing.has(item.id));if(created){setActive(created.id);setDialog(null);setFilesOpen(true);}}catch{/* preserve original error */}
    }finally{setWorking(false);}
  }
  async function saveReview(reviewId:string,text:string){
    if(!chat)return;
    const next=await run(()=>api.saveFormReview(chat.id,reviewId,text));
    if(next){setFilesOpen(true);setNotice(t('Editable review saved in Generated.'));}
  }
  async function inspectDocuments(){
    if(!chat)return;
    const next=await run(()=>api.inspectDocuments(chat.id));
    if(next)setFilesOpen(true);
  }
  async function saveWordDraft(messageId:string){
    if(!chat)return;
    const next=await run(()=>api.saveWordDraft(chat.id,messageId));
    if(next){setFilesOpen(true);setNotice(t('Word draft saved in Generated.'));}
  }
  function chooseReport(snapshot:ChatSnapshot,conversationId:string,messageId?:string|null,requestedFormat?:'pdf'|'xlsx'){
    const selected=allChats(snapshot).find(item=>item.id===conversationId);
    const owner=snapshot.projects.find(item=>item.id===selected?.projectId);if(!selected||!owner)return;
    const messages=selected.messages.filter(message=>!selected.messages.some(other=>other.replaces===message.id));
    const selectedResponse=messageId===null?undefined:messages.find(message=>message.id===messageId)??[...messages].reverse().find(message=>!message.workflowId&&(message.role==='assistant'&&message.engine||message.role==='tool'&&message.sources?.length));
    const question=[...messages].reverse().find(message=>message.role==='user')?.text??'';
    const year=question.match(/\b(?:19|20)\d{2}\b/)?.[0]??'';
    const workbook=owner.documents.find(file=>selected.attachmentIds.includes(file.id)&&/\.xlsx$/i.test(file.name));
    const format=requestedFormat??(/\b(?:excel|xlsx|tableur|spreadsheet)\b/i.test(question)||!selectedResponse?'xlsx':'pdf');
    setReport({messageId:selectedResponse?.id??null,format,year,fileId:workbook?.id??''});setDialog('report');setError('');
  }
  async function createReport(input:ProjectReportInput){
    if(!chat||!project)return;
    const next=await run(()=>api.createReport(chat.id,input));
    if(next){setDialog(null);setFilesOpen(true);setNotice(t('Report created in the project Generated folder.'));}
  }
  const draft=project?.reviewDrafts?.find(item=>item.id===draftId);
  async function startReview(fromFile?:string){
    if(!project||!chat||working||sending)return;
    const next=await run(()=>api.reviewReport(chat.id,{action:'new',fr:language==='fr',fromFile}));
    const saved=next?.projects.find(p=>p.id===project.id)?.reviewDrafts?.at(-1);
    if(saved){setDraftId(saved.id);setEditor(saved.body);setDialog('review');}
  }
  async function updateReview(approve:boolean){
    if(!project||!chat||!draft||working||sending)return;
    if(approve&&(editor!==draft.body||!window.confirm(language==='fr'?'Valider la version enregistrée avec ses sources et limites ?':'Approve the saved revision with its evidence and limitations?')))return;
    const next=await run(()=>api.reviewReport(chat.id,approve?{action:'approve',id:draft.id,revision:draft.revision,format,approved:true}:{action:'save',id:draft.id,revision:draft.revision,body:editor}));
    if(next){setNotice(language==='fr'?(approve?'Rapport validé dans les fichiers générés.':'Brouillon chiffré enregistré.'):(approve?'Approved report saved under Generated files.':'Encrypted draft saved.'));if(approve){setDialog(null);setFilesOpen(true);}}
  }
  async function openPreview(fileId:string,name:string){
    if(!project||working)return;
    setWorking(true);setError('');
    try{setPreview({id:fileId,name,text:await api.previewGenerated(project.id,fileId)});setDialog('preview');}
    catch(e){setError(String(e));}finally{setWorking(false);}
  }
  function onDrop(e:React.DragEvent){
    e.preventDefault();setDragging(false);
    if(locked||working||sending||category!==null||dialog!==null||!e.dataTransfer.files.length)return;
    const selected=Array.from(e.dataTransfer.files);
    if(project&&chat){void run(()=>api.dropFiles(project.id,chat.id,selected));setFilesOpen(true);}
    else{setPendingFiles(selected);openCreate();}
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();if(!prompt.trim()||locked||working||sending)return;
    if(projectScope&&includeProjectFiles){
      try{
        const trailing=activeFileMention(prompt,prompt.length),mentions=mentionedProjectFiles(prompt,project?.documents??[]);
        if(trailing&&!mentions.some(file=>file.name.toLowerCase()===trailing.query.toLowerCase()))throw new Error(t('Select a project file'));
      }catch(cause){setError(String(cause));return;}
    }
    setSending(true);setError('');setNotice('');const text=prompt;setSubmitted(text);
    try{
      let selected=chat;
      if(!selected){
        const next=await api.createConversation(null);
        selected=allChats(next).find(c=>!allChats(data).some(old=>old.id===c.id));
        setData(next);setActive(selected?.id??null);
      }
      if(!selected)throw new Error('Unable to create conversation');
      const canGenerate=engine?.state==='ready'&&engine.activeModel!==null&&(!selectedModel||engine.activeModel.id===selectedModel);
      setPrompt('');
      const next=await api.addMessage(selected.id,text,selected.projectId&&!selected.formCheck?(includeProjectFiles?'project':'none'):undefined);setData(next);
      if(allChats(next).find(item=>item.id===selected!.id)?.messages.at(-1)?.role!=='assistant')setNotice(t(canGenerate?'No completed AI response was received.':'Request saved. AI execution is unavailable for this selection.'));
      if(selected.projectId&&/\b(?:make|create|generate|export|build|produce|génère|créer|crée|produire|exporter|fais)\b/i.test(text)&&/\b(?:pdf|excel|xlsx|spreadsheet|tableur)\b/i.test(text)){const latest=allChats(next).find(item=>item.id===selected!.id)?.messages.at(-1);chooseReport(next,selected.id,latest?.role==='assistant'?latest.id:null,/\b(?:excel|xlsx|spreadsheet|tableur)\b/i.test(text)?'xlsx':'pdf');}
    }catch(e){setError(String(e));setPrompt(text);}finally{setSending(false);}
  }
  async function retry(mode:'retry'|'regenerate'){
    if(!chat||locked||working||sending)return;
    setSending(true);setSubmitted('');setNotice('');setError('');
    try{const next=await (mode==='retry'?api.retry(chat.id):api.regenerate(chat.id));setData(next);const updated=allChats(next).find(item=>item.id===chat.id);if(updated?.messages.length===chat.messages.length)setNotice(t('No completed AI response was received.'));}
    catch(cause){setError(String(cause));}finally{setSending(false);}
  }
  async function loadSelected(){
    if(!selectedModel||engineLoading||sending)return;
    autoLoadAttempted.current=true;
    setEngineLoading(true);setError('');
    try{if(engine?.state==='ready'&&engine.activeModel?.id!==selectedModel)setEngine(await window.pocket.inference.unload());setEngine(await window.pocket.inference.load(selectedModel,status.recommendation.preferredBackend,'automatic'));}catch(cause){setError(String(cause));}finally{setEngineLoading(false);}
  }
  useEffect(()=>{
    // One automatic attempt per mounted workspace; failures remain visible and retry
    // requires a user action. A model is never downloaded or installed automatically.
    if(!initialDiscovery||locked||closing||autoLoadAttempted.current||working||sending||engineLoading||!selectedModel||!modelHub?.installed.some(item=>item.model?.relativePath===selectedModel&&!item.blocked&&item.files.length===1)||engine?.state!=='stopped'||engine.recommendedEngine!=='ollama')return;
    autoLoadAttempted.current=true;void loadSelected();
  },[initialDiscovery,locked,closing,working,sending,engineLoading,selectedModel,engine?.state,engine?.recommendedEngine]);
  async function exportFile(fileId:string,fileName:string){
    if(!project||locked||working||sending)return;
    if(!window.confirm(t('Export an unencrypted copy of this file into the USB exports folder? Other software can read that copy.')+'\n'+fileName))return;
    setWorking(true);setError('');
    try{const saved=await api.exportProjectFile(project.id,fileId,true);setNotice(t('Unencrypted copy saved in the USB exports folder.')+' '+saved);setPreview({id:'',name:fileName,text:t('Unencrypted copy saved in the USB exports folder.')+'\n'+saved});setDialog('preview');}
    catch(cause){setError(String(cause));}finally{setWorking(false);}
  }
  async function copyResponse(value:string){try{await navigator.clipboard.writeText(value);setNotice(t('Response copied.'));}catch(cause){setError(String(cause));}}
  const fileItems=project?.documents??[];
  const selectedFiles=fileItems.filter(file=>chat?.attachmentIds.includes(file.id));
  function useFileInMessage(id:string){
    const file=fileItems.find(item=>item.id===id);if(!file||!projectScope||working||sending)return;
    const at=promptRef.current?.selectionStart??prompt.length;
    const mention=activeFileMention(prompt,at);
    const next=insertFileMention(prompt,mention?.start??prompt.length,mention?.end??prompt.length,file.name);
    if(next.text.length>4000){setError(t('Message is too long.'));return;}
    setDialog(null);setIncludeProjectFiles(true);setPrompt(next.text);requestAnimationFrame(()=>{promptRef.current?.focus();promptRef.current?.setSelectionRange(next.cursor,next.cursor);});
  }
  const hasChatDocuments=projectScope?includeProjectFiles&&fileItems.some(file=>readableProjectFile(file.name)):selectedFiles.length>0;
  const activeDocumentMap=documentMap&&documentMap.projectId===project?.id&&documentMap.fileIds.length===fileItems.length&&documentMap.fileIds.every((id,index)=>fileItems[index]?.id===id)?documentMap:null;
  function showDocumentMap(fileId:string|null=null){if(!project||working||sending)return;setMapFocus(fileId);setError('');setDialog('document-map');if(!activeDocumentMap&&status.protectedStorage&&fileItems.length&&!engineLoading)void analyseDocumentMap();}
  async function analyseDocumentMap(){
    if(!project||working||sending||engineLoading||!status.protectedStorage)return;
    setWorking(true);setMapScanning(true);setError('');
    try{setDocumentMap(await api.analyseDocumentLinks(project.id));}catch(cause){setError(String(cause));}finally{setMapScanning(false);setWorking(false);}
  }
  const chats=[...data.conversations].sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
  const categoryNames:Category[]=['General','AI Models','Storage','Approved templates','Privacy and Security','Advanced hardware settings','Software Updates','Feature Updates'];
  const readProgress=!locked&&engine?.documentProgress&&engine.documentProgress.conversationId===chat?.id?engine.documentProgress:null;
  const activity=(!readProgress||readProgress.phase==='generating')&&engine?.state==='generating'&&(sending||(workflowOpen&&working))&&engine.conversationId===chat?.id;
  const replaced=new Set(chat?.messages.flatMap(message=>message.replaces?[message.replaces]:[])??[]);
  const visibleMessages=chat?.messages.filter(message=>!replaced.has(message.id))??[];
  const lastTurn=visibleMessages.filter(message=>message.role!=='tool').at(-1);
  const canRespond=engine?.state==='ready'&&(!selectedModel||selectedModel===engine.activeModel?.id);
  const assistantStatus=canRespond?'Assistant ready':engine?.state==='error'?'Assistant unavailable':'AI awaiting validation';

  const renderChatRow=(c:Conversation)=><div key={c.id} className="history-row"><button className={'history-item'+(active===c.id?' selected':'')} disabled={sending||working} onClick={()=>selectChat(c.id)}><span>◌</span><span>{['New chat','Form Analyser','AI Form Checker'].includes(c.title)?t(c.title):c.title}</span></button><button className="chat-delete" aria-label={t('Delete conversation')+' '+c.title} title={t('Delete conversation')} disabled={locked||working||sending||engineLoading} onClick={()=>void deleteChat(c.id)}><span className="trash-icon" aria-hidden="true"/></button></div>;

  const botName='Pocket NEURO';
  const botMark='NEURO';
  const greeting=!chat?.messages.length&&!sending&&!activity;
  const showCompanion=!locked&&status.protectedStorage&&companion.enabled&&!category;
  const liveReply=activity?neuroStreamingText(engine?.response??''):'';
  const showReplyCompanion=showCompanion&&!greeting&&(visibleMessages.some(message=>message.role==='assistant')||!!liveReply);
  const neuroSignal:Signal={state:engine?.state,generation:engine?.generation,activity:engine?.companion,documentPhase:readProgress?.phase,policyRefusalId:!sending&&lastTurn&&savedNeuroRefusal(lastTurn,!!chat?.formCheck)?lastTurn.id:undefined};
  const cueTracker=useRef(new NeuroCueTracker());
  useEffect(()=>{
    if(!engine)return;
    const cue=cueTracker.current.update(neuroSignal);
    neuroAudio.setProcessing(cueTracker.current.busy());
    if(cue&&showCompanion&&!closing&&!dialog&&!dragging)neuroAudio.play(cue,['complete','refused','error','cancelled'].includes(cue));
  },[engine,readProgress?.phase,showCompanion,closing,dialog,dragging,neuroAudio]);
  return <div className={'chat-shell'+(collapsed?' sidebar-collapsed':'')}>
    <aside className="chat-sidebar">
      <div className="chat-brand"><div className="logo" aria-hidden="true"/>{!collapsed&&<div><b>Pocket NEURO</b><small>LOOPING CORPS</small></div>}<button className="icon-button collapse" aria-label={t(collapsed?'Expand sidebar':'Collapse sidebar')} onClick={()=>setCollapsed(!collapsed)}>{collapsed?'›':'‹'}</button></div>
      <div className="chat-sidebar-actions">
        {!locked&&<><button className="side-action" disabled={working||sending} onClick={()=>void openFolder()}>{t('Open existing folder')}</button><button className="side-action" disabled={working||sending} onClick={addFiles}>{t('Add files')}</button></>}
        <button className="new-chat" aria-label={t('New conversation')} disabled={locked||working||sending} onClick={()=>void newChat()}><span>＋</span>{!collapsed&&t('New conversation')}</button>
        <button className="side-action" aria-label={t('New project folder')} disabled={locked||working||sending} onClick={openCreate}><span>▱</span>{!collapsed&&t('New project folder')}</button>
      </div>
      {!collapsed&&<div className="history-scroll"><h3>{t('Existing projects')}</h3>{data.projects.length?data.projects.map(p=><div key={p.id}><button className={'history-item'+(project?.id===p.id?' selected':'')} disabled={sending||working} onClick={()=>selectChat([...p.conversations].sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt))[0].id)}><span>▱</span><span>{p.name}</span></button>{project?.id===p.id&&<div className="project-chat-list"><button className="side-action" disabled={locked||working||sending} onClick={()=>void newChat(p.id)}>＋ {t('New chat in project')}</button>{[...p.conversations].sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt)).map(renderChatRow)}</div>}</div>):<p className="empty-history">{t('No projects yet')}</p>}
      <h3>{t('Main chat history')}</h3>{chats.length?chats.map(renderChatRow):<p className="empty-history">{t('No conversations yet')}</p>}</div>}
      <div className="sidebar-footer"><button className="side-action" aria-label={t('Settings')} disabled={sending||working} onClick={()=>setCategory('General')}><span>⚙</span>{!collapsed&&t('Settings')}</button>{category&&<button className="side-action" aria-label={t('AI Chat')} onClick={()=>setCategory(null)}><span>←</span>{!collapsed&&t('AI Chat')}</button>}<button className="side-action" aria-label={t('Close and prepare to eject')} disabled={closing} onClick={eject}><span>⏏</span>{!collapsed&&t('Close and prepare to eject')}</button>{!collapsed&&status.personalProfile&&<small className="active-profile">{t('Profile')}: {status.personalProfile.name}</small>}{!collapsed&&<small>{t(locked?'Institutional Edition':'Personal Edition')} · {status.developmentBuild?t('Development preview')+' '+status.developmentBuild:status.version}{status.runtimeMode==='browser-test'&&!status.developmentBuild?' · '+(language==='fr'?'Test navigateur':'Browser test'):''}</small>}</div>
    </aside>
    <div className="chat-main" onDragOver={e=>{e.preventDefault();if(!locked&&!category&&!dialog)setDragging(true);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={onDrop}>
      <div className="chat-top"><div><b>{category?t('Settings'):project?.name??t('New conversation')}</b><small>{category?t(category):project?.folder??botName}</small></div><div className="chat-top-status"><span className="offline-dot"/><span>{t(modelHub?.online?'Model access authorized':'Offline')}</span><span className="status-pill">{t(engine?.state==='generating'?'Assistant is responding':assistantStatus)}</span>{!category&&project&&<button className="secondary" disabled={locked||working||sending||engineLoading} onClick={openProjectSettings}>⚙ {t('Project settings')}</button>}{!category&&<button aria-label={t('Project files')} className="icon-button" onClick={()=>setFilesOpen(!filesOpen)}>▤</button>}</div></div>
      {(error||appError)&&<div className="chat-alert" role="alert">{error||appError}</div>}
      {closing&&<div className="chat-alert" role="status">{t('Closing application. Wait until all Pocket processes exit before using the OS eject control.')}</div>}
      {locked&&<div className="chat-alert">{t('Institutional configuration preview. Individual authentication and approved deployment are required before operational use.')}</div>}
      {category?<div className="settings-surface"><div className="settings-tabs">{categoryNames.map(name=><button key={name} className={category===name?'selected':''} aria-pressed={category===name} onClick={()=>setCategory(name)}>{t(name)}</button>)}</div><div className="settings-content"><h1>{t(category)}</h1>
        {category==='Feature Updates'?<FeatureUpdates language={language} version={status.version} developmentBuild={status.developmentBuild} institutional={locked} onSoftwareUpdates={()=>setCategory('Software Updates')}/>:category==='Software Updates'?<SoftwareUpdates language={language} institutional={locked}/>:category==='Storage'?<ProjectStorage projects={data.projects} language={language} locked={locked||!status.protectedStorage} busy={working||sending||engineLoading||closing} freeBytes={status.storageBytes} mutate={run}/>:category==='Approved templates'?<ApprovedTemplatesPanel projects={data.projects} language={language} locked={locked} working={working} onImport={p=>void run(()=>api.importFiles(p.id,p.conversations[0].id))} onApprove={(id,file,kind)=>void run(()=>api.approveTemplate(id,file,kind))}/>:settings[category==='Advanced hardware settings'?'Advanced':category]}
        {category==='Storage'&&!locked&&status.protectedStorage&&status.personalProfile&&<ProfileResetPanel key={status.personalProfile.id} profile={status.personalProfile} language={language} busy={working||sending||engineLoading||closing} onReset={resetProfile}/>}
        {(category==='General'||category==='Advanced hardware settings'||category==='Privacy and Security')&&<button className="primary" onClick={save}>{t('Save preferences')}</button>}
      </div></div>:
      <div className="chat-body"><div className={'conversation-column'+(showCompanion&&greeting?' neuro-welcome':showReplyCompanion?' neuro-chat':'')} style={showCompanion?{'--neuro-size':`${companionDisplaySize(companion.size)}px`} as React.CSSProperties:undefined}>
        <div className="neuro-message-space"><div className="messages" ref={messagesRef}>
          {greeting?<div className="chat-welcome">{showCompanion?<NeuroWelcomeHelmet/>:<div className="welcome-mark" aria-hidden="true"/>}<h1>{t('What would you like to work on?')}</h1><p>{t('Create a project, add documents and ask NEURO a question.')}</p><div className="starter-actions"><button disabled={locked||working} onClick={openCreate}><span>▱</span><b>{t('Create a project')}</b><small>{t('Organise documents in a portable folder')}</small></button><button disabled={locked||working} onClick={addFiles}><span>＋</span><b>{t('Add documents')}</b><small>{t('PDF, Word, Excel and structured text')}</small></button></div><small className="capability-note">{t('Attach documents and inspect their text or ask the local model a question.')}</small></div>:
          <div className="message-list">{visibleMessages.map(m=>m.role==='tool'&&m.formReview?<FormReviewCard key={m.id} review={m.formReview} language={language} working={working} onSave={text=>void saveReview(m.id,text)}/>:<article key={m.id} className={'message '+m.role}><div className="message-label">{m.role==='user'?t('You'):m.role==='assistant'?botMark:t('Local tools')}{m.workflowId&&<small> · {t('Workflow result')}</small>}</div>{m.role==='assistant'?<><SafeMarkdown text={m.text}/>{savedNeuroRefusal(m,!!chat?.formCheck)&&<p className="neuro-refusal-label" role="status">{t(m.policyRefusalSource==='local-policy'?'Blocked by local safety policy':savedNeuroRefusalSource(m,!!chat?.formCheck)==='model-decline'?'Model declined without stating a reason':'Request declined by NEURO')}</p>}<div className="response-actions"><button type="button" className="secondary" onClick={()=>void copyResponse(m.text)}>{t('Copy response')}</button>{project&&m.engine&&!m.workflowId&&<><button type="button" className="secondary" disabled={sending||working} onClick={()=>void saveWordDraft(m.id)}>{t('Save Word draft')}</button><button type="button" className="secondary" disabled={sending||working} onClick={()=>chooseReport(data,chat!.id,m.id)}>{t('PDF / Excel report')}</button></>}{m.id===lastTurn?.id&&!m.workflowId&&<button type="button" className="secondary" disabled={!canRespond||sending||working} onClick={()=>void retry('regenerate')}>{t('Regenerate response')}</button>}</div></>:<div>{t(m.text)}{m.role==='tool'&&!!m.sources?.length&&project&&!m.workflowId&&<><button type="button" className="secondary" disabled={working||sending} onClick={()=>void saveWordDraft(m.id)}>{t('Save Word source report')}</button><button type="button" className="secondary" disabled={working||sending} onClick={()=>chooseReport(data,chat!.id,m.id)}>{t('PDF / Excel report')}</button></>}</div>}{m.role==='user'&&project&&status.protectedStorage&&<button type="button" className="secondary" disabled={working||sending||engineLoading||[project.memory??'',m.text].filter(Boolean).join('\n').length>PROJECT_MEMORY_LIMIT} onClick={()=>rememberMessage(m.text)}>{t('Remember in project')}</button>}<DocumentSources message={m} language={language}/></article>)}
            {sending&&submitted&&!chat?.messages.some(message=>message.text===submitted&&message.role==='user')&&<article className="message user"><div className="message-label">{t('You')}</div>{submitted}</article>}
            {sending&&readProgress&&<DocumentReadCard report={readProgress} language={language} live/>}
            {sending&&hasChatDocuments&&!readProgress&&!activity&&<section className="document-read-card live" role="status"><strong>{language==="fr"?"Préparation des documents…":"Preparing documents…"}</strong><progress aria-label={language==="fr"?"Préparation":"Preparing documents"}/></section>}
            {liveReply&&<article className="message assistant"><div className="message-label">{botMark}</div><SafeMarkdown text={liveReply}/></article>}
            {activity&&<p className="activity">{t('streaming')}</p>}
            {(notice||(!sending&&lastTurn?.role==='user'&&!lastTurn.workflowId))&&<p className="notice" role="status">{notice||t('Request saved. Awaiting a verified AI response.')}</p>}{!sending&&lastTurn?.role==='user'&&!lastTurn.workflowId&&<button className="secondary" disabled={!canRespond||working} onClick={()=>void retry('retry')}>{t('Retry request')}</button>}<div ref={end}/>
          </div>}
        </div>{showReplyCompanion&&<NeuroFloatingCompanion config={companion} alive={companionAlive} chirp={()=>neuroAudio.play('hello')} signal={neuroSignal} language={language} onMove={onCompanionMove} suspended={!!dialog||dragging||closing}/>}</div>
        {workflowOpen&&chat&&project&&<WorkflowPanel key={chat.id} conversationId={chat.id} language={language} disabled={locked||working||sending||engineLoading} modelReady={canRespond} initialInstruction={prompt} onBusy={setWorking} onError={setError} onRefresh={async()=>setData(await api.list())}/>}
        <div className="composer-wrap">{dragging&&<div className="drop-indicator">{t('Drop files to copy into your project')}</div>}
          {!locked&&<div className="chat-model-select">{usableModels.length?<><label htmlFor="chat-model">{t('Local AI model')}</label><select id="chat-model" disabled={working||sending||engineLoading} value={project?project.modelId??'':usableModels.find(item=>item.model?.relativePath===modelHub?.selected)?.id??''} onChange={async event=>{if(project){void run(()=>api.projectSettings(project.id,project.instructions,event.target.value||null));return;}if(!event.target.value)return;setWorking(true);try{setModelHub(await window.pocket.modelHub.select(event.target.value));}catch(cause){setError(String(cause));}finally{setWorking(false);}}}><option value="">{t(project?'Use default model':'Select a model')}</option>{project?.modelId&&!usableModels.some(item=>item.model?.relativePath===project.modelId)&&<option value={project.modelId}>{t('Model unavailable')}</option>}{usableModels.map(item=><option key={item.id} value={project?item.model?.relativePath??item.id:item.id} disabled={!item.model||item.files.length>1||(/^[a-f0-9]{32}$/.test(item.id)&&!!item.blocked)}>{item.name}</option>)}</select>{!canRespond&&<small>{t(engine?.recommendedEngine?'Load a local model to start chatting.':'No permitted local inference engine is available.')}</small>}
          {selectedModel&&!canRespond&&engine?.recommendedEngine&&<button type="button" className="secondary" disabled={engineLoading||sending||working} onClick={()=>void loadSelected()}>{t(engineLoading?'Loading local model…':'Load selected model')}</button>}
          {engine?.state==='ready'&&!canRespond&&<button type="button" className="secondary" disabled={sending||working} onClick={async()=>{try{setEngine(await window.pocket.inference.unload());}catch(cause){setError(String(cause));}}}>{t('Unload model')}</button>}
          {engine?.error&&<small role="status">{engine.error}</small>}</>:<small>{t('No compatible model installed. Import or download a model to begin.')}</small>}<button type="button" className="secondary" onClick={()=>setCategory('AI Models')}>{t('Manage models')}</button></div>}
          <form className="composer" onSubmit={submit}>
            {project&&(workflowOpen||chat?.formCheck)&&<details className="source-disclosure"><summary>{t('Workflow attachments')} ({selectedFiles.length})</summary><div className="attachment-row">{selectedFiles.map(file=><span key={file.id} className="attachment-pill">{file.name}<button type="button" disabled={working||sending} aria-label={t('Remove attachment')+' '+file.name} onClick={()=>void run(()=>api.removeAttachment(chat!.id,file.id))}>×</button></span>)}</div></details>}
            <ProjectChatInput key={chat?.id??'new'} files={fileItems} projectScope={projectScope} includeFiles={includeProjectFiles} onScopeChange={setIncludeProjectFiles} value={prompt} onChange={setPrompt} inputRef={promptRef} language={language} disabled={locked||sending||working||engineLoading}/>
            <div className="composer-tools"><div className="attach-control"><button type="button" className="attach-button" aria-label={t('Add attachments')} disabled={locked||working||sending} aria-expanded={menu} onClick={()=>setMenu(!menu)}>＋</button>
              {menu&&<div className="attachment-menu"><button type="button" onClick={addFiles}>{t('Add files')}</button><button type="button" onClick={()=>void openFolder()}>{t('Open existing folder')}</button><button type="button" onClick={openCreate}>{t('Create new project folder')}</button><button type="button" onClick={openForm}>{t('Form Analyser')}</button>{project&&<button type="button" onClick={()=>{setMenu(false);void inspectDocuments();}}>{t('Inspect attached documents')}</button>}</div>}</div>
              <button type="button" className="folder-button" disabled={locked||working||sending} aria-label={t('Open existing folder')} onClick={()=>void openFolder()}>▱ {t('Open folder')}</button><button type="button" className="folder-button" disabled={locked||working||sending} onClick={openForm}>{t('AI Form Checker')}</button>{project&&<button type="button" className="folder-button" disabled={locked||working||sending} aria-expanded={workflowOpen} onClick={()=>setWorkflowOpen(!workflowOpen)}>{t('Local workflows')}</button>}<div className="composer-spacer"/>
              {(activity||readProgress?.phase==='summarising'&&engine?.state==='generating'||readProgress?.phase==='embedding'&&engine?.state==='generating')&&sending?<button type="button" className="send" aria-label={t('Stop generation')} onClick={()=>void window.pocket.inference.cancel()}>■</button>:<button type="submit" className="send" aria-label={t('Send request')} disabled={!prompt.trim()||locked||working||sending||engineLoading}>↑</button>}
            </div>
          </form><div className="composer-note">{t(status.protectedStorage?'Password-protected USB storage':'Local storage · Fictional data only until security validation')}</div>
        </div>
      </div>
      {filesOpen&&<section className="project-panel"><div className="project-panel-head"><h2>{t('Project files')}</h2><button className="icon-button" onClick={()=>setFilesOpen(false)} aria-label={t('Close files')}>×</button></div>
        {project?<><small>{project.folder}</small><button className="secondary" disabled={working||sending} onClick={addFiles}>{t('Add files')}</button><button className="secondary" disabled={working||sending||!selectedFiles.some(file=>CHAT_DOCUMENT_EXTENSIONS.test(file.name))} onClick={()=>void inspectDocuments()}>{t(working?'Working…':'Inspect attached documents')}</button><small>{t('PDF, Word, Excel and Markdown text are analysed locally.')}</small><small>{(modelHub?.installed.some(item=>item.model?.embeddingOnly&&!item.blocked&&item.files.length===1)?(language==='fr'?'Modèle d’embedding installé. Consultez le bilan de lecture pour vérifier son utilisation.':'Embedding model installed. Check the document analysis card to see whether it actually ran.'):t('Keyword search active. Import a compatible embedding GGUF in AI Models for semantic search.'))}</small>
          <div className="project-documents-heading"><h3>{t('Documents')}</h3><div className="file-view-toggle" aria-label={t('File display')}><button type="button" className={fileView==='icons'?'selected':''} aria-pressed={fileView==='icons'} onClick={()=>setFileView('icons')}>{t('Icon view')}</button><button type="button" className={fileView==='list'?'selected':''} aria-pressed={fileView==='list'} onClick={()=>setFileView('list')}>{t('List view')}</button></div></div>{fileView==='list'&&<button type="button" className="document-map-launch" disabled={working||sending||!fileItems.length} onClick={()=>showDocumentMap()}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="8" r="3"/><circle cx="12" cy="19" r="3"/><path d="m9 6 6 2M7 9l4 7m6-5-4 5"/></svg><span>{t('Document map')}<small>{activeDocumentMap?activeDocumentMap.links.length+' '+t('links'):t('Explore and scan project files')}</small></span></button>}{fileView==='icons'?<ProjectFileOverview key={project.id} files={fileItems} graph={activeDocumentMap} attachedIds={chat?.attachmentIds??[]} language={language} busy={working||sending||engineLoading} onOpen={id=>showDocumentMap(id??null)}/>:fileItems.length?fileItems.map(file=><div className="file-card visual-file-card" key={file.id}><button type="button" className="visual-file-title" title={file.name} disabled={working||sending} onClick={()=>showDocumentMap(file.id)}><FileGlyph name={file.name}/><span><b>{file.name}</b>{activeDocumentMap&&<small>{activeDocumentMap.links.filter(link=>link.from===file.id||link.to===file.id).length} {t('links')}</small>}</span></button><small>{file.bytes<1024?file.bytes+' B':(file.bytes/1024).toLocaleString(language,{maximumFractionDigits:1})+' KiB'} · {t(CHAT_DOCUMENT_EXTENSIONS.test(file.name)?'Text analysis supported':'Stored only')}</small><small>{new Date(file.importedAt).toLocaleDateString(language)}</small>{projectScope&&<button type="button" className="secondary" disabled={working||sending} onClick={()=>useFileInMessage(file.id)}>{t('Use in message')}</button>}{chat&&!chat.attachmentIds.includes(file.id)&&<button className="secondary" disabled={working||sending} onClick={()=>void run(()=>api.attachExisting(chat.id,file.id))}>{t(projectScope?'Attach for tools':'Attach to conversation')}</button>}<button className="secondary" disabled={working||sending} onClick={()=>void exportFile(file.id,file.name)}>{t('Export copy')}</button></div>):<p>{t('No files yet')}</p>}
          <button type="button" className="secondary" disabled={working||sending||engineLoading||fileItems.filter(file=>VERSION_COMPARE_EXTENSIONS.test(file.name)).length<2} onClick={()=>{setError('');setDialog('versions');}}>{t('Compare document versions')}</button>
          <button className="secondary" disabled={working||sending||!chat?.attachmentIds.length} onClick={()=>void startReview()}>{language==='fr'?'Rapport avec sources':'Draft from attachments'}</button>
          {project.reviewDrafts?.map(item=><button className="generated-file" key={item.id} onClick={()=>{setDraftId(item.id);setEditor(item.body);setDialog("review");}}><b>{language==='fr'?'Brouillon':'Draft'} · {item.id.slice(0,8)} · v{item.revision}</b><small>{item.body.slice(0,70)}</small></button>)}
          <h3>{t('Generated files')}</h3><button className="secondary" disabled={working||sending||!chat} onClick={()=>chooseReport(data,chat!.id)}>{t('Create project report')}</button>{(project.generatedDocuments??[]).length?(project.generatedDocuments??[]).map(file=><div key={file.id} className="file-card"><button className="generated-file" onClick={()=>void openPreview(file.id,file.name)}><b>{file.name}</b><small>{t('Preview generated file')}</small></button><button className="secondary" disabled={working||sending} onClick={()=>void exportFile(file.id,file.name)}>{t('Export copy')}</button></div>):<p>{t('No generated files yet')}</p>}
          <button className="secondary" disabled={working||sending} onClick={()=>void newChat(project.id)}>{t('New chat in project')}</button>
        </>:<><p>{t('Create or open a managed project to organise files.')}</p><button className="primary" disabled={locked} onClick={openCreate}>{t('Create a project')}</button></>}
      </section>}
      </div>}
    </div>
    {dialog&&<div className="modal-shade" role="presentation"><section className={'chat-modal'+(dialog==='versions'?' version-modal':dialog==='document-map'?' document-map-modal':'')} role="dialog" aria-modal="true" aria-label={t(dialog==='project'?'Create new project folder':dialog==='form'?'Form Analyser':dialog==='report'?'Create project report':dialog==='project-settings'?'Project settings':dialog==='versions'?'Compare document versions':dialog==='document-map'?'Document map':'Preview editable draft')}><button className="icon-button modal-close" aria-label={t('Cancel')} disabled={working} onClick={closeDialog}>×</button>
      {dialog==='project'?<form onSubmit={createProject}><h2>{t('Create new project folder')}</h2><p>{t('Your project is saved on the portable workspace. Existing files are never overwritten.')}</p><label>{t('Project name')}<input autoFocus value={projectName} maxLength={80} onChange={e=>setProjectName(e.target.value)} required/></label><div className="modal-actions"><button type="button" className="secondary" disabled={working} onClick={closeDialog}>{t('Cancel')}</button><button className="primary" type="submit" disabled={working||!projectName.trim()}>{t('Create project')}</button></div></form>:
      dialog==='project-settings'&&project?<form onSubmit={saveProjectSettings}><h2>{t('Project settings')}</h2><p>{project.name}</p><label>{t('Custom AI instructions')}<textarea rows={6} maxLength={4000} value={projectInstructions} onChange={e=>setProjectInstructions(e.target.value)} placeholder={t('Example: Act as an investment analyst. Answer in French, use tables, and cite the source spreadsheet.')}/></label><small>{t('These preferences apply to conversations in this project. Keep them short for low-memory models.')}</small><label>{t('Project memory')}<textarea rows={5} maxLength={PROJECT_MEMORY_LIMIT} value={projectMemory} disabled={!status.protectedStorage} onChange={e=>setProjectMemory(e.target.value)} placeholder={t('Important facts and notes to remember in this project')}/></label><small>{t(status.protectedStorage?'Saved notes are encrypted and used only in ordinary chats in this project. Review what you save; document analysis remains evidence-only.':'Unlock password-protected storage to enable project memory.')} {projectMemory.length}/{PROJECT_MEMORY_LIMIT}</small><label>{t('Preferred local model')}<select value={projectModel??''} onChange={e=>setProjectModel(e.target.value||null)}><option value="">{t('Use default model')}</option>{projectModel&&!usableModels.some(item=>item.model?.relativePath===projectModel)&&<option value={projectModel}>{t('Model unavailable')}</option>}{usableModels.map(item=><option key={item.id} value={item.model!.relativePath}>{item.name}</option>)}</select></label><div className="modal-actions"><button type="button" className="secondary project-danger" disabled={working||sending||engineLoading} onClick={()=>void deleteProject()}>{t('Delete project')}</button><button type="submit" className="primary" disabled={working||sending||engineLoading}>{t('Save project settings')}</button></div></form>:dialog==='document-map'&&project?<ProjectFileMap key={project.id} projectName={project.name} files={fileItems} attachedIds={chat?.attachmentIds??[]} graph={activeDocumentMap} initialSelectedId={mapFocus} language={language} busy={working||sending||engineLoading} scanning={mapScanning} canScan={status.protectedStorage===true} onAnalyse={()=>void analyseDocumentMap()} onAttach={id=>chat&&void run(()=>api.attachExisting(chat.id,id))} onUse={projectScope?useFileInMessage:undefined} onExport={file=>void exportFile(file.id,file.name)}/>:dialog==='versions'&&project?<VersionComparisonDialog key={project.id} project={project} language={language} busy={working} onBusy={setWorking}/>:dialog==='form'&&project?<FormAnalyserDialog project={project} language={language} working={working} modelReady={canRespond} generating={working&&engine?.state==='generating'} onStop={()=>void window.pocket.inference.cancel()} onImport={addFiles} onApprove={(id,kind)=>void run(()=>api.approveTemplate(project.id,id,kind))} onAnalyse={input=>void analyseForm(input)} onCheck={input=>void checkForm(input)}/>:dialog==='report'&&project?<ProjectReportDialog project={project} language={language} messageId={report.messageId} initialFormat={report.format} initialYear={report.year} preferredFileId={report.fileId} working={working} onCreate={input=>void createReport(input)}/>:dialog==='review'&&draft?<><h2>{language==='fr'?'Réviser le rapport':'Review report'} · v{draft.revision}</h2>
<textarea className="review-text" rows={12} aria-label={language==='fr'?'Texte du rapport':'Report body'} value={editor} onChange={e=>setEditor(e.target.value)} disabled={working}/>
<details open><summary>{language==='fr'?'Sources et limites conservées':'Preserved evidence and limitations'}</summary><pre className="generated-preview">{draft.evidence}</pre></details>
<div className="modal-actions"><button className="secondary" disabled={working||!editor.trim()||draft.body===editor} onClick={()=>void updateReview(false)}>{language==='fr'?'Enregistrer les modifications':'Save changes'}</button>
<select aria-label="Format" value={format} onChange={e=>setFormat(e.target.value as typeof format)}>{(['docx','xlsx','pdf'] as const).map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</select>
<button className="primary" disabled={working||editor!==draft.body} onClick={()=>void updateReview(true)}>{language==='fr'?'Valider et générer':'Approve and generate'}</button></div></>:dialog==='preview'?<><h2>{preview.name}</h2>
<button className="secondary" disabled={working||!preview.id} onClick={()=>void startReview(preview.id)}>{language==='fr'?'Créer un brouillon modifiable':'Edit as new draft'}</button><pre className="generated-preview">{preview.text}</pre></>:null}
      {error&&<div className="chat-alert" role="alert">{error}</div>}
    </section></div>}

  </div>;
}
