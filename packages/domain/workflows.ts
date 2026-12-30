import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {WORKFLOW_RECIPES,type WorkflowRecipe,type WorkflowRecord,type WorkflowState,type WorkflowStepId,type WorkflowStepState} from '../contracts/workflows.ts';
import type {ChatSnapshot} from '../contracts/projects.ts';
import type {Workspace} from './workspace.ts';
import type {ProjectStore,AttachmentAnalysis} from './projects.ts';
import type {ConversationService} from './conversation-service.ts';

const DIRECTORY='workspace/workflows';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_RECORDS=128;
const MAX_RECORD_BYTES=64*1024;
const MAX_WORKFLOW_MS=180_000;
const STATES:WorkflowState[]=['planned','running','awaiting-approval','saving','complete','cancelled','failed','interrupted'];
const STEP_STATES:WorkflowStepState[]=['pending','running','waiting','complete','cancelled','failed','interrupted'];
const now=()=>new Date().toISOString();
const stepsFor=(recipe:WorkflowRecipe):WorkflowStepId[]=>recipe==='source-report'?['extract','review','save']:['extract','analyse','review','save'];
const prompts:Record<Exclude<WorkflowRecipe,'source-report'>,string>={
  summary:'Summarise the supplied documents. Identify key facts and uncertainties, using the source labels. Reproduce numbers and units exactly; do not infer a currency if the source does not state one.',
  comparison:'Compare the supplied documents. Distinguish agreements, differences and missing evidence. Cite actual source labels.',
  translation:'Translate the supplied excerpts into the requested language. Preserve names, numbers and meaning. Identify each original source.',
  'draft-report':'Prepare a clear human-review report from the supplied sources. Include findings, uncertainties and source references.'
};
function focusTranslation(documents:AttachmentAnalysis,instruction:string):AttachmentAnalysis{
  const query=instruction.toLocaleLowerCase();
  const explicit=documents.sources.filter(source=>query.includes(source.fileName.toLocaleLowerCase()));
  const formats=[['.pdf',/\bpdf\b/i],['.docx',/\b(word|docx)\b/i],['.xlsx',/\b(excel|xlsx)\b/i]] as const;
  const requested=formats.filter(([,pattern])=>pattern.test(query)).map(([extension])=>extension);
  const selected=explicit.length?documents.sources.filter(source=>explicit.some(item=>item.fileId===source.fileId)):requested.length?documents.sources.filter(source=>requested.some(extension=>source.fileName.toLocaleLowerCase().endsWith(extension))):documents.sources;
  if(!selected.length)throw new Error('No readable sources match the requested translation document');
  if(selected.length===documents.sources.length)return documents;
  return {...documents,sources:selected.map((source,index)=>({...source,label:'S'+(index+1)})),warnings:[...documents.warnings,'Translation context restricted to the explicitly requested document format or filename.']};
}

export class WorkflowService {
  private recovered=false;
  private closed=false;
  private active:{id:string;controller:AbortController;done:Promise<WorkflowRecord>}|null=null;
  private readonly workspace:Workspace;
  private readonly projects:ProjectStore;
  private readonly conversations:ConversationService;
  private readonly modelReady:(conversationId:string)=>boolean;
  constructor(workspace:Workspace,projects:ProjectStore,conversations:ConversationService,modelReady:(conversationId:string)=>boolean){
    this.workspace=workspace;this.projects=projects;this.conversations=conversations;this.modelReady=modelReady;
  }
  isRunning():boolean{return this.active!==null;}
  private allowed(){
    if(this.workspace.deploymentProfile!=='personal')throw new Error('Institutional workflows are locked');
    if(this.closed)throw new Error('Workflows are closing');
    this.workspace.assertPresent();this.workspace.requireProtectedAccess();
    if(!this.recovered){
      this.workspace.createDirectory(DIRECTORY);
      for(const record of this.records())if(record.state==='running'||record.state==='saving'){
        const step=record.state==='saving'?record.steps.find(item=>item.id==='save'):record.steps.find(item=>item.state==='running')??record.steps.find(item=>item.state==='pending');
        this.transition(record,'interrupted',step?.id??null,'Previous execution interrupted; explicit review required','interrupted');
      }
      this.recovered=true;
    }
  }
  private path(id:unknown){if(typeof id!=='string'||!UUID.test(id))throw new Error('Invalid workflow identifier');return DIRECTORY+'/'+id+'.json';}
  private read(id:unknown):WorkflowRecord{
    const record=JSON.parse(this.workspace.readProtectedFile(this.path(id),MAX_RECORD_BYTES).toString('utf8')) as WorkflowRecord;
    if(record.id!==id||!UUID.test(record.projectId)||!UUID.test(record.conversationId)||!WORKFLOW_RECIPES.includes(record.recipe)||!STATES.includes(record.state)||typeof record.instruction!=='string'||record.instruction.length>1200||!Array.isArray(record.attachments)||record.attachments.length<1||record.attachments.length>8||record.attachments.some(file=>!UUID.test(file.id)||typeof file.name!=='string'||file.name.length>255)||!Array.isArray(record.steps)||record.steps.map(step=>step.id).join(',')!==stepsFor(record.recipe).join(',')||record.steps.some(step=>!STEP_STATES.includes(step.state))||!Array.isArray(record.events)||record.events.length>32||record.events.some((event,index)=>event.sequence!==index+1||!STATES.includes(event.state)))throw new Error('Invalid workflow record');
    return record;
  }
  private records():WorkflowRecord[]{
    const entries=fs.readdirSync(this.workspace.resolve(DIRECTORY),{withFileTypes:true}).filter(entry=>entry.isFile()&&entry.name.endsWith('.json'));
    if(entries.length>MAX_RECORDS)throw new Error('Workflow record limit exceeded');
    return entries.map(entry=>this.read(entry.name.slice(0,-5)));
  }
  private write(record:WorkflowRecord){
    const data=JSON.stringify(record,null,2);if(Buffer.byteLength(data)>MAX_RECORD_BYTES)throw new Error('Workflow record exceeds storage limit');
    this.workspace.writeProtectedFile(this.path(record.id),Buffer.from(data));
  }
  private transition(record:WorkflowRecord,state:WorkflowState,stepId:WorkflowStepId|null,detail:string,stepState?:WorkflowStepState){
    const time=now();record.state=state;record.updatedAt=time;
    if(stepId){
      const step=record.steps.find(item=>item.id===stepId);if(!step||!stepState)throw new Error('Invalid workflow step');
      step.state=stepState;step.detail=detail;
      if(stepState==='running'||stepState==='waiting')step.startedAt??=time;
      if(['complete','cancelled','failed','interrupted'].includes(stepState))step.finishedAt=time;
    }
    if(record.events.length>=32)throw new Error('Workflow event budget exhausted');
    record.events.push({sequence:record.events.length+1,at:time,state,step:stepId,detail});this.write(record);
  }
  private scope(conversationId:unknown,snapshot:ChatSnapshot=this.projects.list()){
    const project=snapshot.projects.find(item=>item.conversations.some(chat=>chat.id===conversationId));
    const chat=project?.conversations.find(item=>item.id===conversationId);
    if(!project||!chat||chat.projectId!==project.id)throw new Error('Select a conversation in a managed project');
    return {project,chat};
  }
  private verifyScope(record:WorkflowRecord){
    const {project,chat}=this.scope(record.conversationId);
    if(project.id!==record.projectId||chat.attachmentIds.length!==record.attachments.length||record.attachments.some((file,index)=>chat.attachmentIds[index]!==file.id||!project.documents.some(item=>item.id===file.id&&item.name===file.name)))throw new Error('Project attachments changed; prepare a new workflow');
    return {project,chat};
  }
  list(conversationId:unknown):WorkflowRecord[]{
    this.allowed();this.scope(conversationId);
    return this.records().filter(record=>record.conversationId===conversationId).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  prepare(conversationId:unknown,recipe:unknown,instruction:unknown):WorkflowRecord{
    this.allowed();if(!WORKFLOW_RECIPES.includes(recipe as WorkflowRecipe)||typeof instruction!=='string'||instruction.length>1200)throw new Error('Invalid workflow request');
    if(recipe==='translation'&&!instruction.trim())throw new Error('Specify the target language');
    if(this.records().length>=MAX_RECORDS)throw new Error('Workflow record limit reached');
    const {project,chat}=this.scope(conversationId);
    if(!chat.attachmentIds.length||chat.attachmentIds.length>8)throw new Error('Attach one to eight documents');
    const attachments=chat.attachmentIds.map(id=>{const file=project.documents.find(item=>item.id===id);if(!file)throw new Error('Unknown attachment');return file;});
    if(attachments.some(file=>! /\.(pdf|docx|xlsx)$/i.test(file.name)))throw new Error('Workflow attachments must be PDF, DOCX or XLSX');
    if(attachments.reduce((sum,file)=>sum+file.bytes,0)>128*1024**2)throw new Error('Workflow attachment budget exceeded');
    if(recipe==='comparison'&&attachments.length<2)throw new Error('Attach at least two documents to compare');
    const time=now(),selected=recipe as WorkflowRecipe;
    const record:WorkflowRecord={id:randomUUID(),projectId:project.id,conversationId:chat.id,recipe:selected,instruction:instruction.trim(),attachments:attachments.map(file=>({id:file.id,name:file.name})),state:'planned',steps:stepsFor(selected).map(id=>({id,state:'pending'})),events:[],createdAt:time,updatedAt:time};
    this.transition(record,'planned',null,'Plan prepared; waiting for user to run');return record;
  }
  async run(id:unknown):Promise<WorkflowRecord>{
    this.allowed();if(this.active)throw new Error('Another workflow is active');
    const record=this.read(id);if(record.state!=='planned')throw new Error('Only a planned workflow can run');
    this.verifyScope(record);
    if(record.recipe!=='source-report'&&!this.modelReady(record.conversationId))throw new Error('Load a verified local model before running this workflow');
    const controller=new AbortController();
    this.transition(record,'running','extract','Reading the approved project attachments','running');
    const done=this.projects.activity.run('request',()=>this.execute(record,controller),result=>{
      if(result.state==='cancelled')return 'cancelled';
      if(result.state==='failed'||result.state==='interrupted')return 'error';
      return result.state==='awaiting-approval'||result.state==='complete'?'complete':null;
    });
    this.active={id:record.id,controller,done};
    try{return await done;}finally{this.active=null;}
  }
  private async execute(record:WorkflowRecord,controller:AbortController):Promise<WorkflowRecord>{
    const signal=controller.signal;
    const timer=setTimeout(()=>controller.abort(new Error('Workflow time budget exceeded')),MAX_WORKFLOW_MS);
    let step:WorkflowStepId='extract';
    try{
      const extracted=await this.projects.attachmentSources(record.conversationId,record.instruction,signal);
      const documents=record.recipe==='translation'?focusTranslation(extracted,record.instruction):extracted;
      signal.throwIfAborted();this.verifyScope(record);
      if(!documents.sources.length)throw new Error('No readable source excerpts found');
      if(record.recipe==='comparison'&&new Set(documents.sources.map(source=>source.fileId)).size<2)throw new Error('At least two readable sources are required for comparison');
      this.transition(record,'running','extract',`${documents.sources.length} extracted excerpts; ${documents.warnings.length} limitations`,'complete');
      let snapshot:ChatSnapshot;
      if(record.recipe==='source-report')snapshot=await this.projects.inspectDocuments(record.conversationId,documents,record.id);
      else{
        step='analyse';this.transition(record,'running',step,'Request sent to the selected local model','running');
        const task=record.recipe==='translation'&&/(?:into french|to french|en français)/i.test(record.instruction)?'Traduis intégralement en français les passages demandés. Garde les noms propres, les chiffres et les dates. Écris en français tous les autres mots. Termine chaque passage par sa référence [S#].':prompts[record.recipe];
        const prompt=task+(record.instruction?'\nUser task: '+record.instruction:'');
        snapshot=await this.conversations.send(record.conversationId,prompt,{id:record.id,documents,signal,translation:record.recipe==='translation'});
      }
      signal.throwIfAborted();this.verifyScope(record);
      const {chat}=this.scope(record.conversationId,snapshot);
      const result=chat.messages.find(message=>message.workflowId===record.id&&message.role===(record.recipe==='source-report'?'tool':'assistant'));
      if(!result||!result.sources?.length||record.recipe!=='source-report'&&!result.engine)throw new Error('No completed source-backed local result');
      record.messageId=result.id;
      if(step==='analyse')this.transition(record,'running',step,`Local response completed with ${result.sources.length} supplied excerpts`,'complete');
      this.transition(record,'awaiting-approval','review','Review the result and explicitly approve a Word draft','waiting');
    }catch(error){
      record.error=error instanceof Error?error.message.slice(0,300):'Workflow execution failed';
      const cancelled=signal.aborted&&record.error!=='Workflow time budget exceeded';
      this.transition(record,cancelled?'cancelled':'failed',step,record.error,cancelled?'cancelled':'failed');
    }finally{clearTimeout(timer);}
    return record;
  }
  approve(id:unknown):WorkflowRecord{
    this.allowed();if(this.active)throw new Error('Another workflow is active');
    const record=this.read(id);
    if(record.state==='complete')return record;
    if(record.state!=='awaiting-approval'&&!(record.state==='interrupted'&&record.approvedAt&&record.steps.find(item=>item.id==='save')?.state==='interrupted')&&!(record.state==='failed'&&record.approvedAt&&record.steps.find(item=>item.id==='save')?.state==='failed'))throw new Error('Workflow is not awaiting draft approval');
    if(!record.messageId)throw new Error('Workflow result is missing');
    const {project,chat}=this.scope(record.conversationId);
    if(project.id!==record.projectId||!chat.messages.some(message=>message.id===record.messageId&&message.workflowId===record.id))throw new Error('Workflow result does not belong to this project');
    record.approvedAt=now();delete record.error;
    this.transition(record,'saving','review','User approved a local Word draft','complete');
    this.transition(record,'saving','save','Writing a draft in the project Generated folder','running');
    try{
      const snapshot=this.projects.saveWordDraft(record.conversationId,record.messageId,record.id);
      const saved=this.scope(record.conversationId,snapshot).project.generatedDocuments.find(file=>file.id===record.id);
      if(!saved)throw new Error('Generated draft was not registered');
      record.draftId=saved.id;this.transition(record,'complete','save','Word draft saved and registered','complete');
    }catch(error){record.error=error instanceof Error?error.message.slice(0,300):'Draft saving failed';this.transition(record,'failed','save',record.error,'failed');}
    return record;
  }
  async cancel(id:unknown):Promise<WorkflowRecord>{
    this.allowed();const record=this.read(id);
    if(this.active?.id===record.id){this.active.controller.abort(new Error('Workflow cancelled by user'));return await this.active.done;}
    if(record.state==='planned'||record.state==='awaiting-approval')this.transition(record,'cancelled',record.state==='awaiting-approval'?'review':null,'Workflow cancelled by user',record.state==='awaiting-approval'?'cancelled':undefined);
    else if(record.state==='saving'||record.state==='running')throw new Error('Workflow execution state is unavailable');
    return record;
  }
  deleteConversation(conversationId:unknown):ChatSnapshot{
    this.allowed();if(this.isRunning()||this.conversations.isBusy())throw new Error('Finish the active local task before deleting a conversation');
    const snapshot=this.projects.list();if(![...snapshot.conversations,...snapshot.projects.flatMap(project=>project.conversations)].some(chat=>chat.id===conversationId))throw new Error('Unknown conversation');
    // Retain workflow audit records and saved documents; pending approvals cannot outlive their chat.
    for(const record of this.records().filter(item=>item.conversationId===conversationId)){
      if(record.state==='planned'||record.state==='awaiting-approval')this.transition(record,'cancelled',record.state==='awaiting-approval'?'review':null,'Conversation deleted by user',record.state==='awaiting-approval'?'cancelled':undefined);
    }
    return this.projects.deleteConversation(conversationId);
  }
  deleteProject(projectId:unknown):ChatSnapshot{
    this.allowed();if(this.isRunning()||this.conversations.isBusy())throw new Error('Finish the active local task before deleting a project');
    const project=this.projects.list().projects.find(item=>item.id===projectId);
    if(!project)throw new Error('Unknown project');
    for(const record of this.records().filter(item=>item.projectId===projectId)){
      if(record.state==='planned'||record.state==='awaiting-approval')this.transition(record,'cancelled',record.state==='awaiting-approval'?'review':null,'Project deleted by user',record.state==='awaiting-approval'?'cancelled':undefined);
    }
    return this.projects.deleteProject(projectId);
  }
  async shutdown():Promise<void>{
    this.closed=true;if(this.active){this.active.controller.abort(new Error('Workflow cancelled during shutdown'));await this.active.done;}
  }
}
