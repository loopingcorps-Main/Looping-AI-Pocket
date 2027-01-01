import type {BackendId,HardwareSnapshot,PerformanceProfile} from '../contracts/hardware.ts';
import type {EmbeddingModelReference,EngineMessage,InferenceStatus,RuntimeCandidate} from '../contracts/inference.ts';
import type {Workspace} from './workspace.ts';
import type {SharedLocalEngine} from './inference-coordinator.ts';
import {initialInferenceStatus} from './llama-engine.ts';
import {discoverModels} from './gguf.ts';
import {inferenceSettings} from './llama-runtime.ts';
import {emptyTimings} from './inference-stream.ts';
import {importManagedOllamaModel,importManagedEmbeddingModel,ollamaEmbed,ollamaLoad,ollamaUnload,ollamaChat,readOllamaStream} from './ollama-import.ts';
import type {EmbeddingSession} from './semantic-retrieval.ts';
import type {OllamaImportPlan,OwnedOllamaTransport} from './ollama-import.ts';

// The supervisor verifies the official pinned runtime, owns all subprocesses
// and enforces local-only operation. The stock loopback exception is enabled
// only by the owner's explicit Personal development authorization.
export interface OllamaSupervisor {
  readonly accessMode?:'authenticated'|'personal-loopback';
  observedOffloadedLayers?():number|null;
  isAlive?():boolean;
  candidates():RuntimeCandidate[];
  start(signal:AbortSignal,backend?:BackendId):Promise<{transport:OwnedOllamaTransport;pid:number}>;
  stop():Promise<void>;
}
export class OllamaEngine implements SharedLocalEngine{
  readonly engineId='ollama' as const;
  private readonly workspace:Workspace;
  private readonly supervisor:OllamaSupervisor;
  private readonly sampleHardware?:()=>HardwareSnapshot;
  private state=initialInferenceStatus();
  private transport:OwnedOllamaTransport|null=null;
  private plan:OllamaImportPlan|null=null;
  private loading:Promise<InferenceStatus>|null=null;
  private controller:AbortController|null=null;
  private generating:Promise<InferenceStatus>|null=null;
  private embeddingWork:Promise<unknown>|null=null;
  constructor(workspace:Workspace,supervisor:OllamaSupervisor,sampleHardware?:()=>HardwareSnapshot){this.workspace=workspace;this.supervisor=supervisor;this.sampleHardware=sampleHardware;}
  private allowed(){if(this.workspace.deploymentProfile!=='personal')throw new Error('Institutional inference remains locked');this.workspace.assertPresent();}
  status():InferenceStatus{
    if((this.state.state==='ready'||this.state.state==='generating')&&this.supervisor.isAlive&&!this.supervisor.isAlive()){
      this.state={...this.state,state:'error',error:'Owned Ollama server exited',enginePid:null,activeModel:null,acceleration:'unverified',actualModelAllocationBytes:null,actualModelVramBytes:null};
    }
    return structuredClone({...this.state,engine:this.engineId,apiProtection:this.supervisor.accessMode??'authenticated',runtimeCandidates:this.workspace.deploymentProfile==='personal'?this.supervisor.candidates():[]});
  }
  async scan():Promise<InferenceStatus>{this.allowed();if(this.loading||this.generating)throw new Error('Engine operation in progress');Object.assign(this.state,await discoverModels(this.workspace));return this.status();}
  async load(id:string,backend:BackendId,hardware:HardwareSnapshot,profile:PerformanceProfile,expectedDigest?:string|null,configuration?:{context:number;temperature:number}):Promise<InferenceStatus>{
    this.allowed();if(this.loading||this.generating||this.transport||!['CPU','CUDA'].includes(backend)||!expectedDigest)throw new Error('Verified managed model and idle approved Ollama runtime required');
    const model=this.state.models.find(item=>item.id===id);if(!model||model.embeddingOnly)throw new Error('Scan the chat model library first');
    this.state={...this.state,state:'verifying',error:null,activeModel:null,acceleration:'unverified'};
    const controller=new AbortController();this.controller=controller;
    const loading=(async()=>{
      try{
        // Initial verified model registration includes hashing and content-addressed
        // transfer on portable media, which can be substantially slower than SSD.
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(600000)]);
        let settings=inferenceSettings(model,hardware,profile,backend,configuration?.context);
        const started=await this.supervisor.start(signal,backend);this.transport=started.transport;this.state.enginePid=started.pid;
        this.state.state='starting';
        const plan=await importManagedOllamaModel(this.workspace,model.relativePath,expectedDigest,started.transport,signal);
        if(configuration&&(plan.parameters.num_ctx!==configuration.context||plan.parameters.temperature!==configuration.temperature))throw new Error('Ollama model settings differ from the approved configuration');
        // Recheck available RAM after lengthy USB verification/import, before allocating
        // the model. Runtime settings may shrink; the saved Modelfile remains intact.
        settings=inferenceSettings(plan.model,this.sampleHardware?.()??hardware,settings.profile,backend,Math.min(settings.context,plan.parameters.num_ctx));
        const loaded=await ollamaLoad(started.transport,plan,signal,settings.gpuLayers,settings);this.plan=plan;
        const remaining=this.sampleHardware?.().memory.freeBytes;
        if(remaining!==undefined&&remaining!==null&&remaining<512*1024**2)throw new Error('Available system RAM fell below the safe post-load limit');
        if(backend==='CPU'&&loaded.sizeVram!==0)throw new Error('Ollama CPU-only placement could not be confirmed');
        if(backend==='CUDA'&&!(loaded.sizeVram!==null&&loaded.sizeVram>0))throw new Error('Ollama GPU placement could not be confirmed');
        this.state={...this.state,state:'ready',activeModel:plan.model,settings,acceleration:backend==='CPU'?'cpu':'gpu',actualModelVramBytes:loaded.sizeVram,actualModelAllocationBytes:loaded.size,offloadedLayers:backend==='CPU'?0:this.supervisor.observedOffloadedLayers?.()??null,response:'',generation:'idle',timings:emptyTimings()};
      }catch(error){
        try{await this.supervisor.stop();}finally{this.transport=null;this.plan=null;this.state={...this.state,state:controller.signal.aborted?'stopped':'error',error:controller.signal.aborted?null:String(error instanceof Error?error.message:error).replaceAll(this.workspace.root,'<workspace>').slice(0,500),enginePid:null,activeModel:null,acceleration:'unverified'};}
      }
      return this.status();
    })();
    this.loading=loading;try{return await loading;}finally{this.loading=null;this.controller=null;}
  }
  generate(prompt:string,maxTokens=256):Promise<InferenceStatus>{return this.generateMessages([{role:'user',content:prompt}],maxTokens);}
  async withEmbeddings<T>(reference:EmbeddingModelReference,work:(session:EmbeddingSession)=>Promise<T>,external?:AbortSignal):Promise<T>{
    this.allowed();this.workspace.requireProtectedAccess();
    if(!this.transport||!this.plan||!this.state.settings||this.generating||this.embeddingWork||this.state.state!=='ready')throw new Error('Local embedding runtime unavailable');
    const transport=this.transport,chat=this.plan,settings=this.state.settings,controller=new AbortController();
    this.controller=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120000),...(external?[external]:[])]);
    this.state.state='generating';this.state.generation='idle';
    const task=(async()=>{
      try{
        const plan=await importManagedEmbeddingModel(this.workspace,reference,transport,signal);
        const free=this.sampleHardware?.().memory.freeBytes;
        if(free!==undefined&&(free===null||free<plan.model.sizeBytes+768*1024**2))throw new Error('Insufficient available RAM for local embedding model');
        const session:EmbeddingSession={key:'ollama-embedding-v1:'+reference.sha256,embed:async (input,role)=>{
          signal.throwIfAborted();this.workspace.requireProtectedAccess();
          const passages=plan.model.architecture==='nomic-bert'?input.map(text=>(role==='query'?'search_query: ':'search_document: ')+text):input;
          return ollamaEmbed(transport,plan,passages,signal,{...settings,backend:'CPU',context:plan.parameters.num_ctx,gpuLayers:0});
        }};
        const result=await work(session);signal.throwIfAborted();return result;
      }catch(error){if(signal.aborted&&signal.reason instanceof Error&&signal.reason.name==="TimeoutError")throw signal.reason;throw error;}finally{
        // The scheduler permits only one loaded model. Restore the previously
        // selected chat model before returning, even after retrieval fails.
        try{
          const loaded=await ollamaLoad(transport,chat,AbortSignal.timeout(30000),settings.gpuLayers,settings);
          if(settings.backend==='CPU'&&loaded.sizeVram!==0||settings.backend==='CUDA'&&!(loaded.sizeVram!==null&&loaded.sizeVram>0))throw new Error('Chat placement could not be restored');
          this.state={...this.state,state:'ready',actualModelAllocationBytes:loaded.size,actualModelVramBytes:loaded.sizeVram};
        }catch{this.state={...this.state,state:'error',error:'Reload the chat model after embedding retrieval',activeModel:null,acceleration:'unverified'};}
      }
    })();
    this.embeddingWork=task;try{return await task;}finally{this.embeddingWork=null;this.controller=null;}
  }
  async generateMessages(messages:EngineMessage[],maxTokens=256):Promise<InferenceStatus>{
    this.allowed();if(!this.transport||!this.plan||this.generating||this.state.state!=='ready')throw new Error('Load an approved Ollama model first');
    const transport=this.transport,plan=this.plan,controller=new AbortController();this.controller=controller;
    this.state={...this.state,state:'generating',generation:'streaming',response:'',prompt:messages.at(-1)?.content??'',timings:emptyTimings(),error:null};
    const generating=(async()=>{
      try{
        const settings=this.state.settings??undefined;
        const stream=await ollamaChat(transport,plan,messages,AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]),maxTokens,settings?.gpuLayers??0,settings);
        await readOllamaStream(stream,delta=>this.state.response+=delta,timing=>this.state.timings=timing);
        this.state.generation='complete';
      }catch(error){this.state.generation=controller.signal.aborted?'cancelled':'failed';if(!controller.signal.aborted)this.state.error=String(error instanceof Error?error.message:error).replaceAll(this.workspace.root,'<workspace>').slice(0,500);}
      finally{this.state.state='ready';}
      return this.status();
    })();
    this.generating=generating;try{return await generating;}finally{this.generating=null;this.controller=null;}
  }
  async cancel():Promise<InferenceStatus>{if(this.embeddingWork){this.controller?.abort();await this.embeddingWork.catch(()=>{});this.state.generation='cancelled';}else if(this.generating){this.controller?.abort();await this.generating;await this.unload();this.state.generation='cancelled';}return this.status();}
  async unload():Promise<InferenceStatus>{
    this.controller?.abort();await this.loading;await this.generating;await this.embeddingWork?.catch(()=>{});
    try{if(this.transport&&this.plan)await ollamaUnload(this.transport,this.plan,AbortSignal.timeout(10000));}
    finally{await this.supervisor.stop();this.transport=null;this.plan=null;this.state={...this.state,state:'stopped',error:null,activeModel:null,settings:null,enginePid:null,acceleration:'unverified',offloadedLayers:null,actualModelVramBytes:null,actualModelAllocationBytes:null};}
    return this.status();
  }
  clear():InferenceStatus{this.allowed();if(this.generating)throw new Error('Stop generation first');this.state={...this.state,prompt:'',response:'',generation:'idle',timings:emptyTimings()};return this.status();}
}
