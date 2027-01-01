import type {BackendId,HardwareSnapshot,PerformanceProfile} from '../contracts/hardware.ts';
import type {EmbeddingModelReference,EngineCapability,EngineId,EngineMessage,EngineSelection,InferenceStatus} from '../contracts/inference.ts';
import type {EmbeddingSession} from './semantic-retrieval.ts';
import {LocalLlamaEngine} from './llama-engine.ts';
import {recommendInference,assessBackends} from './hardware.ts';
import type {Workspace} from './workspace.ts';

export interface SharedLocalEngine {
  readonly engineId:EngineId;
  status():InferenceStatus;
  scan():Promise<InferenceStatus>;
  load(modelId:string,backend:BackendId,hardware:HardwareSnapshot,profile:PerformanceProfile,expectedDigest?:string|null,configuration?:{context:number;temperature:number}):Promise<InferenceStatus>;
  generate(prompt:string,maxTokens?:number):Promise<InferenceStatus>;
  generateMessages(messages:EngineMessage[],maxTokens?:number):Promise<InferenceStatus>;
  cancel():Promise<InferenceStatus>;
  unload():Promise<InferenceStatus>;
  clear():InferenceStatus;
  withEmbeddings?<T>(reference:EmbeddingModelReference,work:(session:EmbeddingSession)=>Promise<T>,signal?:AbortSignal):Promise<T>;
}

export class InferenceCoordinator {
  private readonly engines:SharedLocalEngine[];
  private active:SharedLocalEngine;
  private conversationId:string|null=null;
  private operation=false;
  constructor(workspace:Workspace,engines?:SharedLocalEngine[]){
    this.engines=engines??[new LocalLlamaEngine(workspace),new LocalLlamaEngine(workspace,120000,'llamafile')];
    if(!this.engines.length)throw new Error('No local engine adapters');
    this.active=this.engines[0];
  }
  private capability(engine:SharedLocalEngine):EngineCapability{
    const state=engine.status();
    const runtime=state.runtimeCandidates.find(item=>item.installed);
    const ready=state.state==='ready'||state.state==='generating';
    return {id:engine.engineId,state:ready?'ready':state.state==='error'?'error':runtime?'candidate':'missing',detail:ready?(state.apiProtection==='personal-loopback'?'Personal development server ready (unauthenticated loopback)':'Authenticated local engine ready'):state.error??(runtime?'Verified package required before load':'Portable runtime not present'),backend:ready?state.settings?.backend??null:runtime?.backend??null};
  }
  status():InferenceStatus{
    const active=this.active.status();
    const capabilities=this.engines.map(engine=>this.capability(engine));
    if(!capabilities.some(item=>item.id==='ollama'))capabilities.push({id:'ollama',state:'blocked',detail:'Standalone runtime unavailable; local API authentication acceptance required',backend:null});
    const recommended=capabilities.find(item=>item.state==='ready')??capabilities.find(item=>item.state==='candidate')??capabilities.find(item=>item.state==='error'&&this.engines.some(engine=>engine.engineId===item.id&&engine.status().runtimeCandidates.some(runtime=>runtime.installed)));
    return {...active,engine:this.active.engineId,engines:capabilities,recommendedEngine:recommended?.id??null,conversationId:this.conversationId};
  }
  isBusy():boolean{return this.operation;}
  async scan():Promise<InferenceStatus>{
    if(this.operation)throw new Error('Local engine operation in progress');
    this.operation=true;
    try{await this.active.scan();return this.status();}finally{this.operation=false;}
  }
  async load(modelId:string,backend:BackendId,hardware:HardwareSnapshot,profile:PerformanceProfile,expectedDigest?:string|null,configuration?:{context:number;temperature:number},selection:EngineSelection='automatic'):Promise<InferenceStatus>{
    if(this.operation||!['stopped','error'].includes(this.active.status().state))throw new Error('Unload the active engine before changing model');
    let selected:SharedLocalEngine|undefined;
    if(selection==='automatic'){
      const recommended=recommendInference(hardware,profile).preferredBackend;
      // An explicit manual retry may succeed after a memory preflight or temporary failure.
      const available=this.engines.filter(engine=>engine.status().runtimeCandidates.some(runtime=>runtime.installed));
      selected=available.find(engine=>engine.engineId==='ollama'&&engine.status().runtimeCandidates.some(runtime=>runtime.installed&&(runtime.backend===recommended||runtime.backend==='CPU')))
        ??available.find(engine=>engine.status().runtimeCandidates.some(runtime=>runtime.installed&&runtime.backend===recommended))??available.find(engine=>engine.status().runtimeCandidates.some(runtime=>runtime.installed&&runtime.backend==='CPU'));
      if(selected){
        if(!selected.status().runtimeCandidates.some(runtime=>runtime.installed&&runtime.backend===recommended)||!assessBackends(hardware).some(candidate=>candidate.name===recommended&&candidate.state==='candidate'))backend='CPU';else backend=recommended;
      }
    }else selected=this.engines.find(engine=>engine.engineId===selection);
    if(!selected)throw new Error('No permitted local inference engine candidate is available');
    if(!selected.status().runtimeCandidates.some(runtime=>runtime.installed&&runtime.backend===backend))throw new Error('Selected local runtime or backend is unavailable');
    this.operation=true;
    try{
      this.active=selected;this.conversationId=null;await selected.scan();
      await selected.load(modelId,backend,hardware,profile,expectedDigest,configuration);
      return this.status();
    }finally{this.operation=false;}
  }
  async generate(prompt:string,maxTokens=256):Promise<InferenceStatus>{
    if(this.operation)throw new Error('Engine operation in progress');
    this.conversationId=null;this.operation=true;
    try{await this.active.generate(prompt,maxTokens);return this.status();}finally{this.operation=false;}
  }
  async generateConversation(conversationId:string,messages:EngineMessage[],maxTokens=256):Promise<InferenceStatus>{
    if(this.operation)throw new Error('Engine operation in progress');
    this.operation=true;this.conversationId=conversationId;
    try{await this.active.generateMessages(messages,maxTokens);return this.status();}finally{this.operation=false;this.conversationId=null;}
  }
  async withEmbeddings<T>(reference:EmbeddingModelReference,work:(session:EmbeddingSession)=>Promise<T>,signal?:AbortSignal):Promise<T>{
    if(this.operation||!this.active.withEmbeddings)throw new Error('Semantic retrieval requires the approved local Ollama adapter');
    this.operation=true;
    try{return await this.active.withEmbeddings(reference,work,signal);}finally{this.operation=false;}
  }
  async cancel():Promise<InferenceStatus>{await this.active.cancel();return this.status();}
  clear():InferenceStatus{if(this.operation)throw new Error('Engine operation in progress');this.active.clear();return this.status();}
  async unload():Promise<InferenceStatus>{await this.active.unload();this.conversationId=null;return this.status();}
}
