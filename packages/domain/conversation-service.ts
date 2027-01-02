import {parseNeuroReply,firmNeuroRefusal,bareNeuroDecline,localNeuroPolicy,localNeuroRefusal} from '../contracts/neuro-persona.ts';
import {planOverview,overviewSynthesis,type OverviewDigest} from './document-summary.ts';
import type {DocumentReadProgress,DocumentReadReport} from '../contracts/document-progress.ts';
import type {ChatSnapshot} from '../contracts/projects.ts';
import type {InferenceCoordinator} from './inference-coordinator.ts';
import type {ProjectStore,AttachmentAnalysis} from './projects.ts';
import type {EmbeddingModelReference,InferenceStatus} from '../contracts/inference.ts';
import type {EmbeddingProvider} from './semantic-retrieval.ts';
import {reviewCitations} from './citation-review.ts';
import {presentFormCheck} from './form-review.ts';

export class ConversationService {
  private busy=false;
  private documentProgress:DocumentReadProgress|null=null;
  progress():DocumentReadProgress|null{return this.documentProgress?{...this.documentProgress}:null;}
  private readonly projects:ProjectStore;
  private readonly inference:InferenceCoordinator;
  private readonly selectedModel:()=>string|null;
  private readonly closing:()=>boolean;
  private readonly validated?:(result:InferenceStatus)=>void;
  private readonly embeddingModel?:()=>EmbeddingModelReference|null;
  constructor(projects:ProjectStore,inference:InferenceCoordinator,selectedModel:()=>string|null,closing:()=>boolean=()=>false,validated?:(result:InferenceStatus)=>void,embeddingModel?:()=>EmbeddingModelReference|null){
    this.projects=projects;this.inference=inference;this.selectedModel=selectedModel;this.closing=closing;this.validated=validated;this.embeddingModel=embeddingModel;
  }
  private available(conversationId:unknown){
    const state=this.inference.status(),selected=this.projects.projectModel(conversationId)??this.selectedModel();
    return state.state==='ready'&&state.activeModel&&(!selected||selected===state.activeModel.id)&&state.settings&&state.engine?state:null;
  }
  isBusy():boolean{return this.busy;}
  modelReady(conversationId:string):boolean{return !!this.available(conversationId);}
  async checkForm(conversationId:unknown,input:unknown):Promise<ChatSnapshot>{
    if(this.busy||this.closing())throw new Error('A conversation request is already active');
    if(!this.available(conversationId))throw new Error('Load a verified local model before checking a form');
    this.busy=true;
    try{const created=this.projects.createFormCheck(conversationId,input);return await this.generate(created,'send');}
    finally{this.busy=false;}
  }
  async send(conversationId:unknown,text:unknown,workflow?:{id:string;documents:AttachmentAnalysis;signal:AbortSignal;translation?:boolean},scope?:unknown):Promise<ChatSnapshot>{
    if(this.busy||this.closing())throw new Error('A conversation request is already active');
    this.busy=true;
    try{
      workflow?.signal.throwIfAborted();
      if(workflow&&!this.available(conversationId))throw new Error('Load a verified local model before running this workflow');
      this.projects.addMessage(conversationId,text,workflow?.id,scope);
      if(!workflow){const refused=this.tryLocalPolicy(conversationId,'send');if(refused)return refused;}
      if(!this.available(conversationId))return this.projects.list();
      return await this.generate(conversationId,'send',workflow);
    }finally{this.busy=false;}
  }
  async retry(conversationId:unknown,mode:'retry'|'regenerate'):Promise<ChatSnapshot>{
    if(this.busy||this.closing())throw new Error('A conversation request is already active');
    this.busy=true;
    try{const refused=this.tryLocalPolicy(conversationId,mode);return refused??await this.generate(conversationId,mode);}finally{this.busy=false;}
  }
  private tryLocalPolicy(conversationId:unknown,mode:'send'|'retry'|'regenerate'):ChatSnapshot|null{
    const input=this.projects.localPolicyRequest(conversationId,mode);
    const policy=input?localNeuroPolicy(input.prompt):null;
    if(!input||!policy)return null;
    const finish=this.projects.activity.begin('request');
    try{
      const saved=this.projects.saveLocalPolicyRefusal(conversationId,input.anchor,input.replace,localNeuroRefusal(policy));
      finish('refused');return saved;
    }catch(error){finish('error');throw error;}
  }
  private async generate(conversationId:unknown,mode:'send'|'retry'|'regenerate',workflow?:{id:string;documents:AttachmentAnalysis;signal:AbortSignal;translation?:boolean}):Promise<ChatSnapshot>{
    const finish=this.projects.activity.begin('request');
    try{
      return await this.generateReply(conversationId,mode,workflow,finish);
    }catch(error){
      finish(workflow?.signal.aborted||error instanceof Error&&error.name==='AbortError'?'cancelled':'error');throw error;
    }finally{this.documentProgress=null;finish();}
  }
  private async generateReply(conversationId:unknown,mode:'send'|'retry'|'regenerate',workflow:{id:string;documents:AttachmentAnalysis;signal:AbortSignal;translation?:boolean}|undefined,finish:ReturnType<ProjectStore['activity']['begin']>):Promise<ChatSnapshot>{
    if(typeof conversationId!=='string')throw new Error('Invalid conversation');
    const state=this.available(conversationId);
    if(!state?.activeModel||!state.settings||!state.engine)throw new Error('Load a verified local model before generating a response');
    const initial=this.projects.conversationContext(conversationId,mode,state.settings.context,undefined,!workflow);
    const candidate=!workflow?this.embeddingModel?.():null;
    const embedding:EmbeddingProvider|undefined=candidate?(work,signal)=>this.inference.withEmbeddings(candidate,work,signal):undefined;
    const update=(patch:Partial<DocumentReadProgress>)=>{if(!patch.totalFiles&&!this.documentProgress)return;this.documentProgress={...(this.documentProgress??{conversationId,phase:"reading",totalFiles:0,checkedFiles:0,readableFiles:0,chunks:0,embedding:"pending",queryEmbedded:false,vectorsCreated:0,vectorsCached:0,vectorsPlanned:0,filesUsed:0,excerptsUsed:0}),...patch};};
    const documents=workflow?.documents??await this.projects.attachmentSources(conversationId,initial.prompt,undefined,false,embedding,update,initial.projectScoped?initial.fileIds:undefined);
    workflow?.signal.throwIfAborted();
    const context=this.projects.conversationContext(conversationId,mode,state.settings.context,documents,!workflow,workflow?.translation);
    if(context.anchor!==initial.anchor)throw new Error('Conversation changed during document analysis');
    if(workflow&&!context.sources.length)throw new Error('No extracted source fits the selected context window');
    const current=this.available(conversationId);
    if(this.closing()||current?.engine!==state.engine||current.activeModel?.id!==state.activeModel.id)throw new Error('Local engine changed during document analysis');
    let finalMessages=context.messages,finalSources=context.sources;
    const digests:OverviewDigest[]=[];
    const passWarnings:string[]=[];
    const useOverview=!workflow&&documents.overviewSources?.length&&!context.formCheck&&!context.sources.some(source=>source.webUrl);
    if(useOverview){
      const passes=planOverview(documents.overviewSources!,documents.sources,initial.prompt,state.settings.context);
      if(passes.length){
        const evidence:typeof context.sources=[];
        update({phase:"summarising",summaryPassesCompleted:0,summaryPassesPlanned:passes.length,filesUsed:0,excerptsUsed:0});
        for(const pass of passes){
          if(this.closing()||!this.available(conversationId)){finish("cancelled");return this.projects.list();}
          update({currentFile:pass.fileName});
          const part=await this.inference.generateConversation(conversationId,pass.messages,192);
          if(part.generation==="cancelled"||this.closing()){finish("cancelled");return this.projects.list();}
          if(part.generation!=="complete"||!part.response.trim()){passWarnings.push(pass.fileName+": a summary pass did not complete.");continue;}
          if(part.activeModel?.id!==state.activeModel.id||part.engine!==state.engine)throw new Error("Active engine changed during document summary");
          const partReply=parseNeuroReply(part.response);
          if(partReply.policyRefusal){passWarnings.push(pass.fileName+': the local model declined this summary pass.');continue;}
          const reviewed=reviewCitations(partReply.text,pass.sources);
          digests.push({fileName:pass.fileName,text:reviewed.text});evidence.push(...pass.sources);
          passWarnings.push(...reviewed.warnings.map(warning=>pass.fileName+": "+warning));
          update({summaryPassesCompleted:(this.documentProgress?.summaryPassesCompleted??0)+1,filesUsed:new Set(evidence.map(source=>source.fileId)).size,excerptsUsed:evidence.length});
        }
        if(digests.length){
          finalMessages=overviewSynthesis(digests,initial.prompt,state.settings.context);finalSources=evidence;
          passWarnings.push("Multi-pass summary analysed "+evidence.length+" of "+documents.overviewSources!.length+" extracted passages in "+digests.length+" completed passes. Unselected passages were not read by the chat model.");
          for(const file of new Set(documents.overviewSources!.map(source=>source.fileName)))if(!evidence.some(source=>source.fileName===file))passWarnings.push(file+": no summary pass completed.");
        }
      }
    }
    const localSources=finalSources.filter(source=>!source.webUrl);
    if(this.documentProgress)update({phase:"generating",currentFile:undefined,filesUsed:new Set(localSources.map(source=>source.fileId)).size,excerptsUsed:localSources.length});
    let cancellation:Promise<InferenceStatus>|undefined;
    const abort=()=>{if(this.inference.status().conversationId===conversationId)cancellation=this.inference.cancel();};
    workflow?.signal.addEventListener('abort',abort,{once:true});
    let result:InferenceStatus;
    try{workflow?.signal.throwIfAborted();result=await this.inference.generateConversation(conversationId,finalMessages,workflow||context.formCheck?512:finalSources.length&&state.settings.context>=2048?512:256);}
    finally{workflow?.signal.removeEventListener('abort',abort);if(cancellation)await cancellation;}
    workflow?.signal.throwIfAborted();
    if(result.generation==='complete'&&result.response.trim()&&!this.closing()){
      if(result.activeModel?.id!==state.activeModel.id||result.engine!==state.engine)throw new Error('Active engine changed while generating');
      const reply=parseNeuroReply(result.response,!workflow&&!context.formCheck&&!finalSources.length&&!this.documentProgress);
      let documentRead:DocumentReadReport|undefined;
      if(this.documentProgress){const {conversationId:_,phase:__,currentFile:___,...report}=this.documentProgress;documentRead=report;}
      if(reply.policyRefusal){
        if(!reply.text.trim())throw new Error('Local model returned an empty refusal');
        const reasonUnspecified=bareNeuroDecline(result.response)!==null;
        const saved=this.projects.saveGeneratedResponse(conversationId,context.anchor,context.replace,firmNeuroRefusal(reply.text,reasonUnspecified),state.engine,state.activeModel.id,[],[],workflow?.id,documentRead,true,reasonUnspecified?'model-decline':'model');
        this.validated?.(result);finish('refused');return saved;
      }
      const byFile=new Map<string,string[]>();for(const digest of digests){const snippets=byFile.get(digest.fileName)??[];snippets.push(digest.text);byFile.set(digest.fileName,snippets);}
      const heading=/r[ée]sum[ée]|synth[èe]se|en fran[çc]ais/i.test(initial.prompt)?"Synthèse par document":"Document-by-document findings";
      const overviewText=digests.length?result.response+"\n\n## "+heading+"\n"+[...byFile].map(([file,parts])=>"\n### "+file.replace(/[\r\n#]/g," ")+"\n"+parts.join("\n\n")).join("\n"):result.response;
      const reviewed=reviewCitations(overviewText,finalSources,workflow?.translation);
      const checked=context.formCheck?presentFormCheck(reviewed.text,context.formFields,context.formLanguage):{text:reviewed.text,warnings:[]};
      const saved=this.projects.saveGeneratedResponse(conversationId,context.anchor,context.replace,checked.text,state.engine,state.activeModel.id,finalSources,[...context.documentWarnings.filter(w=>!digests.length||!["Some document excerpts exceeded the context budget.","Some document excerpts were shortened to include more files.","Only the most relevant or first 24 excerpts are shown."].includes(w)&&!w.endsWith(": no excerpt fits the model context.")),...new Set(passWarnings),...reviewed.warnings,...checked.warnings],workflow?.id,documentRead);
      this.validated?.(result);finish('complete');return saved;
    }
    finish(result.generation==='cancelled'||this.closing()?'cancelled':'error');
    return this.projects.list();
  }
}
