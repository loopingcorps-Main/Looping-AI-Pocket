import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { BackendId, HardwareSnapshot, PerformanceProfile } from '../contracts/hardware.ts';
import type { EngineMessage, InferenceStatus } from '../contracts/inference.ts';
import { spawnOwnedProcess, stopOwnedProcess, awaitOwnedReadiness, sleep } from './engine-process.ts';
import type { OwnedProcess } from './engine-process.ts';
import { emptyTimings, readCompletionStream } from './inference-stream.ts';
import { discoverModels, inspectModel } from './gguf.ts';
import { inferenceSettings, runtimeCandidates, verifyRuntime } from './llama-runtime.ts';
import { llamafileCandidates, verifyLlamafile } from './alternative-runtime.ts';
import type { Workspace } from './workspace.ts';

const EXPECTED_QWEN_SHA256='6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e';
function timeoutSignal(signal:AbortSignal,ms:number):AbortSignal {return AbortSignal.any([signal,AbortSignal.timeout(ms)]);}

export function initialInferenceStatus():InferenceStatus {
  return {state:'stopped',error:null,models:[],runtimeCandidates:[],rejectedModels:[],activeModel:null,settings:null,acceleration:'unverified',offloadedLayers:null,prompt:'',response:'',timings:emptyTimings(),generation:'idle',enginePid:null};
}
// b13572 binds port 0 in the server itself and emits its actual listener after bind.
export function announcedLoopbackPort(log:string):number|null {
  const match=log.match(/listening on http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})(?:\s|$)/i);
  const port=match?Number(match[1]):0;
  return port>0&&port<=65535?port:null;
}
export class LocalLlamaEngine {
  private readonly workspace:Workspace;
  private readonly startupTimeoutMs:number;
  readonly engineId:'llama.cpp'|'llamafile';
  private statusValue=initialInferenceStatus();
  private readonly verified=new Set<BackendId>();
  private process:OwnedProcess|null=null;
  private port:number|null=null;
  private key:string|null=null;
  private alias:string|null=null;
  private loading:Promise<void>|null=null;
  private loadingAbort:AbortController|null=null;
  private generating:Promise<void>|null=null;
  private generationAbort:AbortController|null=null;
  private stopping:Promise<void>|null=null;
  private scanning=false;
  private evidenceLog='';

  constructor(workspace:Workspace,startupTimeoutMs=120000,engineId:'llama.cpp'|'llamafile'='llama.cpp') {this.workspace=workspace;this.startupTimeoutMs=startupTimeoutMs;this.engineId=engineId;}
  private allowed():void {if(this.workspace.deploymentProfile!=='personal')throw new Error('Institutional inference remains locked');this.workspace.assertPresent();}
  status():InferenceStatus {
    return structuredClone({...this.statusValue,engine:this.engineId,runtimeCandidates:this.workspace.deploymentProfile==='personal'?(this.engineId==='llamafile'?llamafileCandidates(this.workspace,this.verified.has('CPU')):runtimeCandidates(this.workspace,this.verified)):[]});
  }
  // Development diagnostics only; never expose raw engine output or the API key over renderer IPC.
  developmentEvidence():string{return this.evidenceLog.replaceAll(this.workspace.root,'<workspace>').replace(/\x1b\[[0-9;]*m/g,'');}
  async scan():Promise<InferenceStatus>{
    this.allowed(); if(this.scanning||this.loading||this.stopping||this.generating)throw new Error('Engine operation in progress'); this.scanning=true;
    try {const result=await discoverModels(this.workspace);this.statusValue={...this.statusValue,...result};return this.status();}finally{this.scanning=false;}
  }
  private error(error:unknown):string {
    let message=error instanceof Error?error.message:String(error);
    if(this.key)message=message.replaceAll(this.key,'[redacted]');
    return message.replaceAll(this.workspace.root,'<workspace>').slice(0,2000);
  }
  private environment(directory:string, key?:string):NodeJS.ProcessEnv {
    this.workspace.createDirectory('cache/llama/cuda');this.workspace.createDirectory('runtime/llama');this.workspace.createDirectory('temp/llama');
    const temp=this.workspace.resolve('temp/llama'), appRoot=this.workspace.resolve('runtime/llama'), cache=this.workspace.resolve('cache/llama');
    const system=process.env.SystemRoot;const env:NodeJS.ProcessEnv={TEMP:temp,TMP:temp,TMPDIR:temp,HOME:appRoot,USERPROFILE:appRoot,APPDATA:appRoot,LOCALAPPDATA:appRoot,XDG_CACHE_HOME:cache,XDG_CONFIG_HOME:appRoot,XDG_DATA_HOME:appRoot,XDG_STATE_HOME:appRoot,CUDA_CACHE_PATH:this.workspace.resolve('cache/llama/cuda'),LLAMA_CACHE:cache,LLAMA_ARG_OFFLINE:'true',PATH:directory};
    if(process.platform==='win32'&&system){env.SystemRoot=system;env.WINDIR=system;env.PATH=directory+path.delimiter+path.join(system,'System32');}
    if(process.platform==='darwin')env.DYLD_LIBRARY_PATH=directory;
    if(key)env.LLAMA_API_KEY=key;
    return env;
  }
  private spawnOwned(executable:string,args:string[],directory:string,env:NodeJS.ProcessEnv):OwnedProcess{
    return spawnOwnedProcess(executable,args,directory,env,(record,code,signal)=>{
      this.evidenceLog=record.log;
      if(this.process===record&&!record.stopping){
        this.process=null;this.port=null;this.key=null;this.alias=null;
        this.generationAbort?.abort();this.statusValue.enginePid=null;
        this.statusValue.state='error';this.statusValue.error=record.failed?this.error(record.failed):`Engine exited (${code??signal??'unknown'})`;
        this.statusValue.activeModel=null;this.statusValue.acceleration='unverified';
      }
    });
  }
  private terminate(record:OwnedProcess):Promise<void>{return stopOwnedProcess(record);}
  private async selectDevice(executable:string,directory:string,backend:BackendId,signal:AbortSignal):Promise<string>{
    if(backend==='CPU')return 'none';
    const probe=this.spawnOwned(executable,['--list-devices','--offline'],directory,this.environment(directory));this.process=probe;probe.stopping=true;
    try{
      const timer=timeoutSignal(signal,15000);while(!probe.done){timer.throwIfAborted();await sleep(100);}
      if(probe.failed||probe.child.exitCode!==0)throw new Error(probe.failed??'Accelerator enumeration failed');
      const matches=Array.from(probe.log.matchAll(/^\s*((?:CUDA|Vulkan|Metal)\d*)\s*:\s*([^\r\n]+)/gmi));
      const candidate=backend==='Metal'?matches.find(match=>/^Metal/i.test(match[1])):matches.find(match=>new RegExp('^'+backend,'i').test(match[1])&&/NVIDIA|GeForce|RTX/i.test(match[2]));
      if(!candidate)throw new Error('Requested accelerator not identified by the installed engine');
      return candidate[1];
    }finally{await this.terminate(probe);if(this.process===probe)this.process=null;}
  }
  private async request(route:string, signal:AbortSignal, body?:unknown, authorization=this.key):Promise<IncomingMessage>{
    if(!this.port||!this.key)throw new Error('Engine endpoint unavailable');
    if(!['/health','/v1/models','/v1/chat/completions'].includes(route))throw new Error('Unauthorized local engine route');
    const payload=body===undefined?undefined:JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const request=http.request({hostname:'127.0.0.1',port:this.port!,path:route,method:payload===undefined?'GET':'POST',agent:false,signal,
        headers:{...(authorization?{Authorization:`Bearer ${authorization}`} : {}),...(payload===undefined?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)})}},resolve);
      request.once('error',reject);request.end(payload);
    });
  }
  private async json(response:IncomingMessage):Promise<any>{let result='';for await(const chunk of response){result+=chunk.toString('utf8');if(result.length>1024*1024)throw new Error('Local API response exceeds limit');}return JSON.parse(result);}
  private waitReady(record:OwnedProcess,signal:AbortSignal):Promise<void>{
    return awaitOwnedReadiness(record,this.startupTimeoutMs,signal,async()=>{
      // Require the owned process to announce its listener before sending credentials to the port.
      const port=announcedLoopbackPort(record.log);
      if(record.child.pid&&port){
        this.port=port;
        try{
          const health=await this.request('/health',timeoutSignal(signal,1500));const state=await this.json(health).catch(()=>null);
          if(health.statusCode===200&&state?.status==='ok'){
            const response=await this.request('/v1/models',timeoutSignal(signal,1500));const models=await this.json(response);
            if(response.statusCode===200&&Array.isArray(models.data)&&models.data.some((model:{id?:unknown})=>model.id===this.alias)){
              // Verify the inference route rejects absent and wrong credentials with a synthetic request.
              // Metadata endpoints can be public in particular upstream builds.
              const probe={model:this.alias,messages:[{role:'user',content:'Synthetic access check'}],max_tokens:1,stream:false};
              for(const key of [null,'invalid-key']){const rejected=await this.request('/v1/chat/completions',timeoutSignal(signal,1500),probe,key);const code=rejected.statusCode;rejected.destroy();if(code!==401&&code!==403)throw new Error('Local engine authentication check failed');}
              return true;
            }
          }
        }catch{/* process may still be loading */}
      }
      return false;
    });
  }
  private temperature=0.3;
  async load(modelId:string,backend:BackendId,hardware:HardwareSnapshot,profile:PerformanceProfile,expectedDigest?:string|null,configuration?:{context:number;temperature:number}):Promise<InferenceStatus>{
    this.allowed(); if(this.loading||this.generating||this.stopping||this.scanning||this.process)throw new Error('Unload the active engine before loading another model');
    const existing=this.statusValue.models.find(model=>model.id===modelId);if(!existing||existing.embeddingOnly)throw new Error('Scan and select a local chat GGUF model first');
    const controller=this.loadingAbort=new AbortController();this.statusValue={...this.statusValue,state:'verifying',error:null,activeModel:null,settings:null,acceleration:'unverified',offloadedLayers:null,prompt:'',response:'',timings:emptyTimings(),generation:'idle'};
    this.loading=this.loadInternal(existing.relativePath,backend,hardware,profile,controller.signal,expectedDigest,configuration);
    try{await this.loading;}finally{this.loading=null;this.loadingAbort=null;}
    return this.status();
  }
  private async loadInternal(relativePath:string,backend:BackendId,hardware:HardwareSnapshot,profile:PerformanceProfile,signal:AbortSignal,expectedDigest?:string|null,configuration?:{context:number;temperature:number}):Promise<void>{
    let record:OwnedProcess|null=null;
    try{
      if(this.engineId==='llamafile'&&backend!=='CPU')throw new Error('The pinned llamafile thin runtime is CPU-only');
      this.verified.delete(backend);const runtime=this.engineId==='llamafile'?await verifyLlamafile(this.workspace,signal):await verifyRuntime(this.workspace,backend,signal);this.verified.add(backend);signal.throwIfAborted();
      const model=await inspectModel(this.workspace,relativePath,true,signal);
      if(model.embeddingOnly)throw new Error('Embedding model cannot be loaded for chat');
      if(expectedDigest&&model.sha256!==expectedDigest)throw new Error('Managed model SHA-256 mismatch');
      if(relativePath.endsWith('qwen2.5-1.5b-instruct-q4_k_m.gguf')&&model.sha256!==EXPECTED_QWEN_SHA256)throw new Error('Approved Qwen model SHA-256 mismatch');
      this.statusValue.models=this.statusValue.models.map(item=>item.id===model.id?model:item);
      if(configuration&&(!Number.isFinite(configuration.temperature)||configuration.temperature<0||configuration.temperature>2))throw new Error('Invalid model temperature');
      const settings=inferenceSettings(model,hardware,profile,backend,configuration?.context);this.temperature=configuration?.temperature??0.3;signal.throwIfAborted();
      const device=await this.selectDevice(runtime.executable,runtime.directory,backend,signal);signal.throwIfAborted();
      this.port=null;this.key=randomBytes(32).toString('hex');this.alias='pocket-'+randomBytes(12).toString('hex');
      signal.throwIfAborted();
      const common=['--model',this.workspace.resolve(model.relativePath),'--alias',this.alias,'--host','127.0.0.1','--port','0','--offline','--no-webui','--no-agent','--no-slots','--no-cache-prompt','--no-context-shift','--parallel','1','--ctx-size',String(settings.context),'--threads',String(settings.threads),'--threads-batch',String(settings.threads),'--gpu-layers',String(settings.gpuLayers),'--load-mode','none','--timeout','60'];
      const args=this.engineId==='llamafile'?['--server','--gpu','disable','--no-ui-mcp-proxy',...common]:[...common,'--device',device,'--split-mode','none','--fit','off','--lazy-mode','off'];
      this.statusValue.state='starting';this.statusValue.activeModel=model;this.statusValue.settings=settings;
      record=this.spawnOwned(runtime.executable,args,runtime.directory,this.environment(runtime.directory,this.key));this.process=record;
      this.statusValue.enginePid=record.child.pid??null;
      await this.waitReady(record,signal);
      const offload=Array.from(record.log.matchAll(/offloaded\s+(\d+)\s*\/\s*\d+\s+layers\s+to\s+GPU/gi)).at(-1);
      const count=offload?Number(offload[1]):null;
      if(backend!=='CPU'&&(!count||count<1||!new RegExp(backend,'i').test(record.log)))throw new Error('Requested GPU offload not confirmed; choose CPU explicitly');
      this.statusValue.offloadedLayers=backend==='CPU'?0:count;this.statusValue.acceleration=backend==='CPU'?'cpu':'gpu';
      this.statusValue.state='ready';this.evidenceLog=record.log;
      this.statusValue.models=this.statusValue.models.map(item=>item.id===model.id?model:item);
    }catch(error){
      if(record)try{await this.terminate(record);}catch(cleanup){this.statusValue.state='error';this.statusValue.error=this.error(cleanup);return;}
      if(this.process===record)this.process=null;
      this.port=null;this.key=null;this.alias=null;this.statusValue.enginePid=null;this.statusValue.activeModel=null;this.statusValue.acceleration='unverified';
      if(!signal.aborted){this.statusValue.state='error';this.statusValue.error=this.error(error);}else this.statusValue.state='stopped';
    }
  }
  async generate(prompt:string,maxTokens=256):Promise<InferenceStatus>{
    if(typeof prompt!=='string'||!prompt.trim()||prompt.length>4000)throw new Error('Invalid synthetic prompt');
    return this.generateMessages([{role:'user',content:prompt}],maxTokens);
  }
  async generateMessages(messages:EngineMessage[],maxTokens=256):Promise<InferenceStatus>{
    this.allowed();if(this.statusValue.state!=='ready'||this.generating||!this.process||!this.alias)throw new Error('Load a model before generating');
    if(!Array.isArray(messages)||messages.length<1||messages.length>100||messages.at(-1)?.role!=='user'||messages.some(message=>!['system','user','assistant'].includes(message.role)||typeof message.content!=='string'||!message.content.trim())||messages.reduce((sum,message)=>sum+Buffer.byteLength(message.content),0)>24000||!Number.isInteger(maxTokens)||maxTokens<1||maxTokens>512)throw new Error('Invalid conversation messages or token limit');
    const prompt=messages.at(-1)!.content;
    const controller=this.generationAbort=new AbortController();
    this.statusValue={...this.statusValue,state:'generating',generation:'streaming',error:null,prompt,response:'',timings:emptyTimings()};
    this.generating=this.stream(messages,maxTokens,controller.signal);
    try{await this.generating;}finally{this.generating=null;this.generationAbort=null;}
    return this.status();
  }
  private async stream(messages:EngineMessage[],maxTokens:number,signal:AbortSignal):Promise<void>{
    try{
      const response=await this.request('/v1/chat/completions',timeoutSignal(signal,120000),{model:this.alias,messages,stream:true,stream_options:{include_usage:true},max_tokens:maxTokens,temperature:this.temperature,cache_prompt:false});
      if(response.statusCode!==200){response.destroy();throw new Error(`Inference request failed (${response.statusCode})`);}
      try{await readCompletionStream(response,text=>{this.statusValue.response+=text;},timings=>{this.statusValue.timings=timings;});}finally{response.destroy();}
      this.statusValue.generation='complete';
    }catch(error){this.statusValue.generation=signal.aborted?'cancelled':'failed';if(!signal.aborted)this.statusValue.error=this.error(error);}
    finally{if(this.statusValue.state==='generating')this.statusValue.state=this.process&&!this.process.done?'ready':'error';}
  }
  async cancel():Promise<InferenceStatus>{
    if(this.generating){this.generationAbort?.abort();await this.generating;await this.unload();this.statusValue.generation='cancelled';}return this.status();
  }
  async developmentAccessCheck():Promise<{missingKey:number|null;wrongKey:number|null}> {
    this.allowed();if(this.statusValue.state!=='ready')throw new Error('Engine unavailable');
    const body={model:this.alias,messages:[{role:'user',content:'Local authorization test'}],max_tokens:1};
    const rejected=async(key:string|null)=>{const response=await this.request('/v1/chat/completions',AbortSignal.timeout(3000),body,key);response.destroy();return response.statusCode??null;};
    return {missingKey:await rejected(null),wrongKey:await rejected('invalid-key')};
  }
  clear():InferenceStatus{this.allowed();if(this.generating)throw new Error('Stop generation before clearing');this.statusValue={...this.statusValue,prompt:'',response:'',timings:emptyTimings(),generation:'idle',error:null};return this.status();}
  async unload():Promise<InferenceStatus>{
    if(this.stopping){await this.stopping;return this.status();}
    this.stopping=this.stopInternal();try{await this.stopping;}finally{this.stopping=null;}return this.status();
  }
  private async stopInternal():Promise<void>{
    this.statusValue.state='stopping';this.loadingAbort?.abort();this.generationAbort?.abort();
    try{if(this.process)await this.terminate(this.process);await this.loading;await this.generating;if(this.process)await this.terminate(this.process);this.process=null;this.key=null;this.port=null;this.alias=null;
      this.statusValue={...this.statusValue,state:'stopped',error:null,activeModel:null,settings:null,acceleration:'unverified',offloadedLayers:null,enginePid:null};
    }catch(error){this.statusValue.state='error';this.statusValue.error=this.error(error);throw error;}
  }
}
