import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {HubModel,ManagedModel,ModelHubStatus,ModelJob,ModelConfiguration} from '../contracts/model-hub.ts';
import type {HardwareSnapshot,PerformanceProfile} from '../contracts/hardware.ts';
import type {InferenceStatus,LocalModel} from '../contracts/inference.ts';
import {Workspace,MIN_FREE_BYTES} from './workspace.ts';
import {inspectModel,discoverModels} from './gguf.ts';
import {inferenceSettings} from './llama-runtime.ts';
import {recommendInference} from './hardware.ts';
import {HuggingFaceTransport,parseRepository,repositoryId,repositorySelection,modelIdentity,safeFile,MAX_MODEL_BYTES} from './hugging-face.ts';
import type {HubTransport} from './hugging-face.ts';
import {institutionalAvailability} from './institutional-policy.ts';
import type {InstitutionalContext} from './institutional-policy.ts';

const ROOT='models/.model-hub';
const INDEX=ROOT+'/index.json';
const ID=/^[a-f0-9]{32}$/;
const HASH=/^[a-f0-9]{64}$/;
const PDFREE=MIN_FREE_BYTES;
interface Registry { jobs:ModelJob[]; installed:ManagedModel[]; selected:string|null }
type ModelAdministration = Pick<InstitutionalContext,'session'|'emergencyStopped'|'governanceApproved'>&{approvedModelSha256:readonly string[]};
function validId(id:unknown):id is string{return typeof id==='string'&&ID.test(id);}
function validateCandidate(model:HubModel):void{
  if(!model||!validId(model.id)||repositoryId(model.repository)!==model.repository||!/^[a-f0-9]{40}$/i.test(model.revision)||!Array.isArray(model.files)||model.files.length<1||model.files.length>64||model.blocked!==null)throw new Error('Unsupported model package');
  if(model.files.some(file=>!safeFile(file.path)||!Number.isSafeInteger(file.bytes)||file.bytes<=0||file.bytes>MAX_MODEL_BYTES||(file.sha256!==null&&!HASH.test(file.sha256)))||model.files.reduce((sum,file)=>sum+file.bytes,0)!==model.bytes||model.bytes>MAX_MODEL_BYTES||modelIdentity(model.repository,model.revision,model.files)!==model.id)throw new Error('Invalid model package metadata');
  const split=model.files[0].path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
  if(model.files.length>1&&(!split||Number(split[3])!==model.files.length||model.files.some((file,i)=>file.path!==split[1]+'-'+String(i+1).padStart(5,'0')+'-of-'+split[3]+'.gguf')))throw new Error('Incomplete GGUF shards');
}
function publicError(error:unknown,workspace:Workspace):string{return String(error instanceof Error?error.message:error).replaceAll(workspace.root,'<workspace>').slice(0,300);}
export function configurationFor(model:LocalModel,hardware:HardwareSnapshot,profile:PerformanceProfile,repository:string|null,revision:string|null,managed=true,contextLimit?:number,temperature=0.3):ModelConfiguration{
  if(model.embeddingOnly)return {context:Math.min(512,model.contextLength),temperature:0,chatTemplate:'embedding GGUF',stopTokens:[],settings:null,repository,revision,ollamaModelfile:null};
  let settings=null;
  const recommended=recommendInference(hardware,profile);
  try{settings=inferenceSettings(model,hardware,profile,recommended.preferredBackend,contextLimit);}catch{try{settings=inferenceSettings(model,hardware,profile,'CPU',contextLimit);}catch{/* unavailable */}}
  const context=settings?.context??Math.min(model.contextLength,recommended.contextTokens,contextLimit??model.contextLength);
  const stopTokens=model.stopTokens??[];
  const ollamaModelfile=managed?['FROM ./model.gguf','PARAMETER num_ctx '+context,'PARAMETER temperature '+temperature,...stopTokens.map(token=>'PARAMETER stop '+JSON.stringify(token))].join('\n')+'\n':null;
  return {context,temperature,chatTemplate:'embedded GGUF',stopTokens,settings,repository,revision,ollamaModelfile};
}

export class ModelHub {
  private online=false;
  private jobs:ModelJob[]=[];
  private installed:ManagedModel[]=[];
  private discovered:ManagedModel[]=[];
  private selected:string|null=null;
  private initialized=false;
  private error:string|null=null;
  private candidates=new Map<string,HubModel>();
  private active:{id:string;controller:AbortController;work:Promise<void>}|null=null;
  private metadata:AbortController|null=null;
  private metadataDone:Promise<void>|null=null;
  private importing=false;
  private importController:AbortController|null=null;
  private importWork:Promise<ModelHubStatus>|null=null;
  private refreshWork:Promise<ModelHubStatus>|null=null;
  private refreshVerifies=false;
  private readonly pendingVerification=new Set<string>();
  private refreshController:AbortController|null=null;
  private readonly workspace:Workspace;
  private readonly hardware:()=>HardwareSnapshot;
  private readonly profile:()=>PerformanceProfile;
  private readonly transport:HubTransport;
  private readonly administrator?:()=>ModelAdministration;
  constructor(workspace:Workspace,hardware:()=>HardwareSnapshot,profile:()=>PerformanceProfile,transport:HubTransport=new HuggingFaceTransport(),administrator?:()=>ModelAdministration){
    this.workspace=workspace;this.hardware=hardware;this.profile=profile;this.transport=transport;this.administrator=administrator;
  }
  private personal():void{
    if(this.workspace.deploymentProfile!=='personal')throw new Error('Institutional model administration requires an approved administrator');
    this.workspace.assertPresent();
  }
  canImportOffline():boolean{
    const context=this.administrator?.();
    return this.workspace.deploymentProfile==='institutional'&&Boolean(context&&institutionalAvailability(context).allowed&&context.session?.role==='administrator'&&context.approvedModelSha256.length);
  }
  private initialize():void{
    if(this.workspace.deploymentProfile==='institutional'&&!this.canImportOffline())throw new Error('Institutional model administration requires an approved administrator');
    this.workspace.assertPresent();
    if(this.initialized)return;
    this.workspace.createDirectory(ROOT);
    const file=this.workspace.resolve(INDEX,true);
    if(fs.existsSync(file)){
      if(fs.statSync(file).size>4*1024**2)throw new Error('Model registry exceeds limit');
      const record=JSON.parse(fs.readFileSync(file,'utf8')) as Registry;
      if(!Array.isArray(record.jobs)||!Array.isArray(record.installed)||record.jobs.length>100||record.installed.length>100)throw new Error('Invalid model registry');
      this.jobs=record.jobs.map(job=>{
        validateCandidate(job.model);
        if(job.id!==job.model.id)throw new Error('Invalid job identity');
        const registered=record.installed.some(item=>item.id===job.id);
        if(!registered)for(let i=0;i<job.model.files.length;i++){
          const staged=this.staging(job.id,i),partial=this.partial(job.id,i);
          const final=this.finalPath(job.id,job.model.files.length>1?i:undefined);
          for(const source of [staged,final])if(fs.existsSync(this.workspace.resolve(source,true))){
            if(fs.existsSync(this.workspace.resolve(partial,true)))throw new Error('Conflicting interrupted model files require recovery');
            fs.renameSync(this.workspace.resolve(source),this.workspace.resolve(partial,true));
          }
        }
        const received=registered?job.model.bytes:this.received(job.model);
        return {...job,state:registered?'complete':'paused',received,remaining:job.model.bytes-received,speed:null,eta:null,error:null};
      });
      this.installed=record.installed.filter(item=>{
        if(!validId(item.id)||!Array.isArray(item.files)||item.files.length<1||item.files.length>64||!item.model||item.model.relativePath!==this.finalPath(item.id,item.files.length>1?0:undefined)||item.files.some(file=>!HASH.test(file.sha256??'')))throw new Error('Invalid installed model record');
        item.inferenceEvidence=Array.isArray(item.inferenceEvidence)?item.inferenceEvidence.filter(value=>value&&['ollama','llama.cpp','llamafile'].includes(value.engine)&&['CPU','CUDA','Vulkan','Metal'].includes(value.backend)&&typeof value.runtimeVersion==='string'&&value.runtimeVersion.length<=64&&value.sha256===item.model?.sha256&&typeof value.validatedAt==='string'&&Number.isFinite(Date.parse(value.validatedAt))).slice(-12):[];
        return item.files.every((_,i)=>fs.existsSync(this.workspace.resolve(this.finalPath(item.id,item.files.length>1?i:undefined),true)));
      });
      for(const job of this.jobs){const item=this.installed.find(model=>model.id===job.id);if(item){item.license??=job.model.license;job.state='complete';job.received=job.model.bytes;job.remaining=0;}}
      for(const job of this.jobs)if(job.state==='complete'&&!this.installed.some(item=>item.id===job.id)){job.state='error';job.received=this.received(job.model);job.remaining=job.model.bytes-job.received;job.error='Registered model files are missing';}
      this.selected=typeof record.selected==='string'&&record.selected.length<=260?record.selected:null;
    }
    for(const item of this.installed)this.pendingVerification.add(item.id);
    this.initialized=true;
  }
  private save():void{this.workspace.atomicWrite(INDEX,JSON.stringify({jobs:this.jobs,installed:this.installed,selected:this.selected}));}
  private folder(id:string):string{if(!validId(id))throw new Error('Invalid model identity');return ROOT+'/'+id;}
  private partial(id:string,index=0):string{return this.folder(id)+'/'+(index===0?'model':'part-'+index)+'.partial';}
  private staging(id:string,index=0):string{return this.folder(id)+'/'+(index===0?'model':'part-'+index)+'.gguf';}
  private finalPath(id:string,index?:number):string{if(!validId(id))throw new Error('Invalid model identity');return 'models/hub-'+id+(index===undefined?'/model.gguf':'/shards/part-'+index+'.gguf');}
  private received(model:HubModel):number{return model.files.reduce((sum,file,i)=>sum+this.partialSize(model.id,file.bytes,i),0);}
  private partialSize(id:string,limit:number,index=0):number{
    const file=this.workspace.resolve(this.partial(id,index),true);
    if(!fs.existsSync(file))return 0;
    const stat=fs.lstatSync(file);if(!stat.isFile()||stat.size>limit)throw new Error('Invalid partial model file');
    return stat.size;
  }
  private removeFile(relative:string):void{
    const target=this.workspace.resolve(relative,true);
    if(fs.existsSync(target)){if(!fs.lstatSync(target).isFile())throw new Error('Invalid model file');fs.unlinkSync(target);}
  }
  async refresh(verifyContent=true):Promise<ModelHubStatus>{
    if(typeof verifyContent!=='boolean')throw new Error('Invalid model verification request');
    if(this.workspace.deploymentProfile==='institutional'&&!this.canImportOffline())return this.status();
    this.initialize();
    if(this.active||this.importing)return this.status();
    if(this.refreshWork){if(verifyContent&&!this.refreshVerifies){await this.refreshWork;return this.refresh(true);}return this.refreshWork;}
    this.refreshVerifies=verifyContent;
    const controller=new AbortController();this.refreshController=controller;
    const work=this.refreshInstalled(controller.signal,verifyContent);this.refreshWork=work;
    try{await work;}finally{this.refreshWork=null;this.refreshController=null;}
    return this.status();
  }
  private async refreshInstalled(signal:AbortSignal,verifyContent:boolean):Promise<ModelHubStatus>{
    const found=await discoverModels(this.workspace);
    const installedPaths=new Set(this.installed.map(item=>item.model?.relativePath));
    this.discovered=found.models.filter(model=>!installedPaths.has(model.relativePath)).map(model=>({
      id:model.relativePath,name:model.name,files:[{path:model.relativePath,bytes:model.sizeBytes,sha256:null}],model,
      integrity:'unverified',configuration:configurationFor(model,this.hardware(),this.profile(),null,null,false),
      blocked:'Existing model discovered; verify by importing to managed storage'
    }));
    // Detect absence and structural damage without presenting stale registered entries as usable.
    for(const item of this.installed){
      try{
        let first:LocalModel|undefined;
        for(let i=0;i<item.files.length;i++){
          signal.throwIfAborted();
          const relative=this.finalPath(item.id,item.files.length>1?i:undefined);
          const discovered=!verifyContent&&item.files.length===1?found.models.find(model=>model.relativePath===relative):undefined;
          const actual=discovered??await inspectModel(this.workspace,relative,verifyContent,signal,item.files.length>1?{index:i,count:item.files.length,first}:undefined);
          if(!first)first=actual;
          if((verifyContent&&actual.sha256!==item.files[i].sha256)||actual.sizeBytes!==item.files[i].bytes)throw new Error('Model integrity mismatch');
        }
        if(verifyContent){this.pendingVerification.delete(item.id);item.blocked=item.files.length>1?'Split GGUF validated; inference adapter supports single-file models only':null;}
      }catch{if(signal.aborted)throw new Error('Model library refresh interrupted');this.pendingVerification.add(item.id);item.blocked='Model file missing or integrity verification failed';}
    }
    return this.status();
  }
  status():ModelHubStatus{
    const institutional=this.workspace.deploymentProfile==='institutional';
    if(institutional&&!this.canImportOffline())return {online:false,institutional:true,storage:null,jobs:[],installed:[],selected:null,error:null,canImportOffline:false};
    this.initialize();
    let storage=null;try{storage=this.workspace.availableBytes();}catch{/* disconnected */}
    return {online:!institutional&&this.online,institutional,storage,jobs:institutional?[]:this.jobs.map(job=>({...job})),installed:[...this.installed.map(item=>({...item,integrityPending:this.pendingVerification.has(item.id)})),...this.discovered],selected:institutional?null:this.selected,error:this.error,libraryBusy:this.importing||this.refreshWork!==null,canImportOffline:institutional&&this.canImportOffline()&&!this.importing&&!this.refreshWork};
  }
  isBusy():boolean{return !!(this.active||this.metadata||this.importing||this.refreshWork);}
  authorizeOnline():ModelHubStatus{
    this.personal();
    if(process.env.POCKET_STRICT_OFFLINE==='1'||(this.transport instanceof HuggingFaceTransport&&!this.transport.onlineCapable))throw new Error('Strict offline launch: online access is disabled / Mode strictement hors ligne');
    this.initialize();this.online=true;return this.status();
  }
  async revokeOnline():Promise<ModelHubStatus>{this.personal();this.online=false;this.metadata?.abort();await this.metadataDone;if(this.active)await this.pause(this.active.id);return this.status();}
  private async query<T>(operation:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    this.personal();this.initialize();if(!this.online)throw new Error('Authorize online model access first');
    if(this.metadata)throw new Error('A model search is already running');
    const controller=new AbortController();this.metadata=controller;
    let done!:()=>void;this.metadataDone=new Promise<void>(resolve=>{done=resolve;});
    const timer=setTimeout(()=>controller.abort(),30000);
    try{return await operation(controller.signal);}finally{clearTimeout(timer);this.metadata=null;this.metadataDone=null;done();}
  }
  async search(input:unknown):Promise<{repository:string;gated:boolean}[]>{
    if(typeof input!=='string'||input.trim().length<2||input.length>120||/[\x00-\x1f]/.test(input))throw new Error('Enter a public model name');
    return this.query(async signal=>{
      const result=await this.transport.search(input.trim(),signal);signal.throwIfAborted();
      if(!Array.isArray(result))throw new Error('Invalid search response');
      return result.slice(0,30).flatMap(item=>{try{return [{repository:repositoryId(item.id??item.modelId),gated:Boolean(item.gated||item.private)}];}catch{return [];}});
    });
  }
  async inspect(input:unknown):Promise<HubModel[]>{
    const selection=repositorySelection(input),repo=selection.repository;
    return this.query(async signal=>{
      const data=await this.transport.inspect(repo,signal,selection.revision);signal.throwIfAborted();
      const result=parseRepository(data,repo).filter(model=>(!selection.revision||selection.revision==='main'||model.revision.toLowerCase()===selection.revision.toLowerCase())&&(!selection.file||model.files.some(file=>file.path===selection.file)));
      if(!result.length)throw new Error('No compatible GGUF file metadata found at the selected revision');
      this.candidates.clear();for(const model of result)this.candidates.set(model.id,model);
      return result;
    });
  }
  download(id:unknown):ModelHubStatus{
    this.personal();this.initialize();if(!this.online)throw new Error('Authorize online model access first');
    if(!validId(id)||this.active||this.importing||this.refreshWork)throw new Error('A model transfer is already active or selection is invalid');
    if(this.installed.some(item=>item.id===id)||this.jobs.some(job=>job.id===id))throw new Error('Model already installed or queued');
    const model=this.candidates.get(id);if(!model)throw new Error('Inspect model metadata first');validateCandidate(model);
    if(model.files.every(file=>file.sha256!==null)&&this.installed.some(item=>item.files.length===model.files.length&&item.files.every((file,i)=>file.sha256===model.files[i].sha256)))throw new Error('Model with identical published checksum already installed');
    if(this.jobs.length>=100||this.installed.length>=100)throw new Error('Model library limit reached');
    if(this.workspace.availableBytes()<model.bytes+PDFREE)throw new Error('Insufficient portable storage');
    const job:ModelJob={id,model,state:'paused',received:0,remaining:model.bytes,speed:null,eta:null,error:null};
    this.workspace.createDirectory(this.folder(id));this.jobs.push(job);this.save();return this.resume(id);
  }
  resume(id:unknown):ModelHubStatus{
    this.personal();this.initialize();if(!this.online||this.active||this.importing||this.refreshWork)throw new Error('Online authorization and an idle transfer manager are required');
    const job=this.jobs.find(item=>item.id===id);if(!job||job.state==='complete')throw new Error('No resumable model download');
    validateCandidate(job.model);
    const received=this.received(job.model);
    if(this.workspace.availableBytes()<job.model.bytes-received+PDFREE)throw new Error('Insufficient portable storage');
    job.received=received;job.remaining=job.model.bytes-received;job.error=null;job.speed=null;job.eta=null;job.state='downloading';
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),60*60*1000);
    const work=this.transfer(job,controller.signal).catch(error=>{
      job.state=controller.signal.aborted?'paused':'error';job.error=controller.signal.aborted?null:publicError(error,this.workspace);
      try{job.received=this.received(job.model);job.remaining=job.model.bytes-job.received;}catch{/* disconnected media */}
    }).finally(()=>{clearTimeout(timeout);job.speed=null;job.eta=null;this.active=null;try{this.save();}catch{/* media unavailable */}});
    this.active={id:job.id,controller,work};
    return this.status();
  }
  private async transfer(job:ModelJob,signal:AbortSignal):Promise<void>{
    for(let index=0;index<job.model.files.length;index++)await this.transferFile(job,index,signal);
    signal.throwIfAborted();job.state='verifying';job.received=job.model.bytes;job.remaining=0;
    const inspected:LocalModel[]=[];
    try{
      for(let index=0;index<job.model.files.length;index++){
        const file=job.model.files[index],staged=this.staging(job.id,index),relative=this.partial(job.id,index);
        this.removeFile(staged);
        fs.renameSync(this.workspace.resolve(relative),this.workspace.resolve(staged,true));
        const shard=job.model.files.length>1?{index,count:job.model.files.length,first:inspected[0]}:undefined;
        const model=await inspectModel(this.workspace,staged,true,signal,shard);
        if(model.sizeBytes!==file.bytes||(file.sha256&&model.sha256!==file.sha256))throw new Error('Downloaded model SHA-256 or size mismatch');
        inspected.push(model);
      }
      signal.throwIfAborted();
      const files=job.model.files.map((file,i)=>({...file,sha256:inspected[i].sha256}));
      const publisher=job.model.files.every(file=>file.sha256!==null);
      if(inspected.length===1)this.register(job.id,inspected[0],job.model.repository,job.model.revision,publisher,files,job.model.license);
      else this.registerSplit(job.id,job.model.bytes,job.model.repository,job.model.revision,publisher,inspected,files,job.model.license);
      job.state='complete';
    }catch(error){
      for(let i=0;i<job.model.files.length;i++){
        const staged=this.staging(job.id,i),relative=this.partial(job.id,i);
        if(signal.aborted&&fs.existsSync(this.workspace.resolve(staged,true)))fs.renameSync(this.workspace.resolve(staged),this.workspace.resolve(relative,true));
        else if(!signal.aborted){this.removeFile(staged);this.removeFile(relative);}
      }
      throw error;
    }
  }
  private async transferFile(job:ModelJob,index:number,signal:AbortSignal):Promise<void>{
    const file=job.model.files[index],relative=this.partial(job.id,index);
    let offset=this.partialSize(job.id,file.bytes,index);
    const previous=job.model.files.slice(0,index).reduce((sum,part)=>sum+part.bytes,0);
    // Without a publisher hash, restarting avoids combining unverifiable partial bytes.
    if(offset&&!file.sha256){this.removeFile(relative);offset=0;}
    if(offset<file.bytes){
      let request=await this.transport.open(job.model,file,offset,signal);
      if(offset&&request.status===416&&request.headers.get('content-range')==='bytes */'+file.bytes){
        await request.body?.cancel();this.removeFile(relative);offset=0;
        request=await this.transport.open(job.model,file,0,signal);
      }
      try{
        if(request.status===206){
          if(request.headers.get('content-range')!==`bytes ${offset}-${file.bytes-1}/${file.bytes}`)throw new Error('Invalid resumed Content-Range');
        }else if(request.status===200){if(offset){this.removeFile(relative);offset=0;}}
        else throw new Error('Model download failed (HTTP '+request.status+')');
        const length=request.headers.get('content-length');
        if(length!==null&&Number(length)!==file.bytes-offset)throw new Error('Unexpected model download size');
        if(!request.body)throw new Error('Missing model response');
        const handle=await fs.promises.open(this.workspace.resolve(relative,true),offset?'a':'wx',0o600);
        const reader=request.body.getReader();let received=offset;const started=Date.now();
        job.received=previous+received;job.remaining=job.model.bytes-job.received;
        try{
          for(;;){
            signal.throwIfAborted();this.workspace.assertPresent();
            const next=await reader.read();if(next.done)break;
            if(received+next.value.length>file.bytes)throw new Error('Downloaded model exceeds expected size');
            let written=0;while(written<next.value.length){const result=await handle.write(next.value,written,next.value.length-written);if(result.bytesWritten<=0)throw new Error('Model write failed');written+=result.bytesWritten;}
            received+=next.value.length;job.received=previous+received;job.remaining=job.model.bytes-job.received;
            const elapsed=(Date.now()-started)/1000;job.speed=elapsed>0?(received-offset)/elapsed:null;job.eta=job.speed?job.remaining/job.speed:null;
          }
          if(received!==file.bytes)throw new Error('Interrupted model download');
        }finally{await reader.cancel().catch(()=>{});reader.releaseLock();try{await handle.sync();}finally{await handle.close();}}
      }finally{await request.body?.cancel().catch(()=>{});}
    }
  }
  private registerSplit(id:string,bytes:number,repository:string|null,revision:string|null,publisher:boolean,inspected:LocalModel[],files:ManagedModel['files'],license:string|null):void{
    const first=inspected[0],names=new Set<string>();
    for(const shard of inspected)for(const name of shard.shard?.tensorNames??[]){if(names.has(name))throw new Error('Duplicate tensor across GGUF shards');names.add(name);}
    if(names.size!==first.shard?.totalTensors)throw new Error('Missing tensors across GGUF shards');
    const directory='models/hub-'+id,shards=directory+'/shards';
    this.workspace.createDirectory(directory);this.workspace.createDirectory(shards);
    const final=this.finalPath(id,0);
    const model={...first,id:final,relativePath:final,sizeBytes:bytes,parameters:inspected.reduce((sum,part)=>sum+part.parameters,0),sha256:null,shard:undefined};
    const configuration=configurationFor(model,this.hardware(),this.profile(),repository,revision,false);
    const record:ManagedModel={id,name:model.name,files,model,configuration,integrity:publisher?'publisher-verified':'local-sha256',blocked:'Split GGUF validated; inference adapter supports single-file models only',license};
    for(let i=0;i<files.length;i++)if(fs.existsSync(this.workspace.resolve(this.finalPath(id,i),true)))throw new Error('Model destination already exists');
    this.workspace.atomicWrite(directory+'/model.json',JSON.stringify(record));
    for(let i=0;i<files.length;i++)fs.renameSync(this.workspace.resolve(this.staging(id,i)),this.workspace.resolve(this.finalPath(id,i),true));
    this.workspace.flushDirectory(shards);this.installed.push(record);this.save();
  }
  private register(id:string,model:LocalModel,repository:string|null,revision:string|null,publisher:boolean,files:ManagedModel['files'],license:string|null=null):void{
    const final=this.finalPath(id);const directory=final.split('/').slice(0,-1).join('/');
    this.workspace.createDirectory(directory);
    if(fs.existsSync(this.workspace.resolve(final,true)))throw new Error('Model destination already exists');
    const configuration=configurationFor(model,this.hardware(),this.profile(),repository,revision);
    const actual={...model,id:final,relativePath:final};
    const record:ManagedModel={id,name:model.name,model:actual,files,integrity:publisher?'publisher-verified':'local-sha256',configuration,blocked:null,license};
    this.workspace.atomicWrite(directory+'/model.json',JSON.stringify({model:actual,configuration,integrity:record.integrity}));
    if(configuration.ollamaModelfile)this.workspace.atomicWrite(directory+'/Modelfile',configuration.ollamaModelfile);
    fs.renameSync(this.workspace.resolve(model.relativePath),this.workspace.resolve(final,true));
    this.workspace.flushDirectory(directory);
    this.installed.push(record);this.save();
  }
  async pause(id:unknown):Promise<ModelHubStatus>{
    this.initialize();const active=this.active;if(active&&active.id===id){active.controller.abort();await active.work;}return this.status();
  }
  async cancel(id:unknown):Promise<ModelHubStatus>{
    this.initialize();if(!validId(id))throw new Error('Invalid download identity');
    await this.pause(id);
    const job=this.jobs.find(item=>item.id===id);if(!job||job.state==='complete')throw new Error('No cancellable download');
    for(let i=0;i<job.model.files.length;i++){this.removeFile(this.partial(id,i));this.removeFile(this.staging(id,i));}this.jobs=this.jobs.filter(item=>item.id!==id);this.save();return this.status();
  }
  async importLocal(input:string|string[]):Promise<ModelHubStatus>{
    this.initialize();
    const sources=typeof input==='string'?[input]:[...input];sources.sort((a,b)=>a.localeCompare(b));
    if(this.active||this.importing||this.refreshWork||this.installed.length>=100||!sources.length||sources.length>64||sources.some(source=>!path.isAbsolute(source)||!source.toLowerCase().endsWith('.gguf')||(process.platform==='win32'&&source.startsWith('\\\\'))))throw new Error('Invalid local GGUF selection');
    if(sources.length>1){const split=path.basename(sources[0]).match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);if(!split||Number(split[3])!==sources.length||sources.some((source,i)=>path.basename(source)!==split[1]+'-'+String(i+1).padStart(5,'0')+'-of-'+split[3]+'.gguf'||path.dirname(source)!==path.dirname(sources[0])))throw new Error('Select all required GGUF shards from the same folder');}
    const stats=sources.map(source=>{
      for(let current=source;;current=path.dirname(current)){if(fs.lstatSync(current).isSymbolicLink())throw new Error('Linked model sources are denied');if(path.dirname(current)===current)break;}
      const stat=fs.lstatSync(source);if(!stat.isFile()||stat.nlink!==1||stat.size<24||stat.size>MAX_MODEL_BYTES)throw new Error('Invalid local GGUF file');return stat;
    });
    const bytes=stats.reduce((sum,stat)=>sum+stat.size,0);if(bytes>MAX_MODEL_BYTES||this.workspace.availableBytes()<bytes+PDFREE)throw new Error('Insufficient portable storage');
    const id=randomUUID().replaceAll('-','');this.workspace.createDirectory(this.folder(id));this.importing=true;
    const controller=new AbortController();this.importController=controller;
    const work=this.copyImport(id,sources,stats,bytes,controller.signal);this.importWork=work;
    try{return await work;}finally{this.importing=false;this.importController=null;this.importWork=null;}
  }
  private async copyImport(id:string,sources:string[],stats:fs.Stats[],bytes:number,signal:AbortSignal):Promise<ModelHubStatus>{
    const inspected:LocalModel[]=[];
    try{
      for(let index=0;index<sources.length;index++){
        const source=sources[index],stat=stats[index],staged=this.staging(id,index);
        const input=await fs.promises.open(source,'r');let output:Awaited<ReturnType<typeof fs.promises.open>>|undefined;
        try{
          const opened=await input.stat();if(opened.size!==stat.size||opened.ino!==stat.ino||opened.mtimeMs!==stat.mtimeMs)throw new Error('Model source changed');
          output=await fs.promises.open(this.workspace.resolve(staged,true),'wx',0o600);
          const buffer=Buffer.alloc(1024**2);let position=0;
          while(position<stat.size){signal.throwIfAborted();this.workspace.assertPresent();const read=await input.read(buffer,0,Math.min(buffer.length,stat.size-position),position);if(!read.bytesRead)throw new Error('Source changed during import');let written=0;while(written<read.bytesRead){const result=await output.write(buffer,written,read.bytesRead-written);if(!result.bytesWritten)throw new Error('Model write failed');written+=result.bytesWritten;}position+=read.bytesRead;}
          await output.sync();const after=await input.stat();if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ino!==stat.ino)throw new Error('Source changed during import');
        }finally{try{await output?.close();}finally{await input.close();}}
        const shard=sources.length>1?{index,count:sources.length,first:inspected[0]}:undefined;
        inspected.push(await inspectModel(this.workspace,staged,true,signal,shard));
      }
      const files=inspected.map((model,i)=>({path:path.basename(sources[i]),bytes:model.sizeBytes,sha256:model.sha256}));
      if(this.workspace.deploymentProfile==='institutional'){
        const context=this.administrator?.();if(!this.canImportOffline()||!context||files.some(file=>!file.sha256||!context.approvedModelSha256.includes(file.sha256)))throw new Error('Model SHA-256 is outside the approved institutional inventory');
      }
      if(this.installed.some(item=>item.files.length===files.length&&item.files.every((file,i)=>file.sha256===files[i].sha256)))throw new Error('A model with this SHA-256 is already installed');
      signal.throwIfAborted();
      if(inspected.length===1)this.register(id,inspected[0],null,null,false,files);
      else this.registerSplit(id,bytes,null,null,false,inspected,files,null);
      return this.status();
    }finally{for(let i=0;i<sources.length;i++)this.removeFile(this.staging(id,i));}
  }
  remove(id:unknown,activeModel:string|null):ModelHubStatus{
    this.personal();this.initialize();if(this.active||this.importing||this.refreshWork||!validId(id))throw new Error('Only idle managed models can be removed');
    const item=this.installed.find(model=>model.id===id);if(!item||item.model?.relativePath===activeModel)throw new Error('Unload the active model before removal');
    for(let i=0;i<item.files.length;i++)this.removeFile(this.finalPath(id,item.files.length>1?i:undefined));const directory='models/hub-'+id;
    this.removeFile(directory+'/model.json');this.removeFile(directory+'/Modelfile');
    this.installed=this.installed.filter(model=>model.id!==id);this.jobs=this.jobs.filter(job=>job.id!==id);if(this.selected===item.model?.relativePath)this.selected=null;this.save();return this.status();
  }
  async select(id:unknown):Promise<ModelHubStatus>{
    this.personal();this.initialize();if(typeof id!=='string'||id.length>260)throw new Error('Invalid model selection');
    const item=[...this.installed,...this.discovered].find(model=>model.id===id);
    if(!item?.model||item.model.embeddingOnly||item.files.length>1||(validId(item.id)&&item.blocked))throw new Error('Model is not available to the single-file chat inference adapter');
    const model=await inspectModel(this.workspace,item.model.relativePath,true);
    if(item.model.sha256&&model.sha256!==item.model.sha256)throw new Error('Installed model integrity mismatch');
    if(!validId(item.id)){item.model=model;item.integrity='local-sha256';item.blocked=null;item.configuration=configurationFor(model,this.hardware(),this.profile(),null,null,false);}
    this.pendingVerification.delete(item.id);this.selected=model.relativePath;this.save();return this.status();
  }
  expectedDigest(relativePath:string):string|null{
    this.initialize();
    const item=this.installed.find(model=>model.model?.relativePath===relativePath);
    if(item?.files.length===1&&item.model?.sha256)return item.model.sha256;
    if(/^models\/hub-[a-f0-9]{32}\//.test(relativePath))throw new Error('Managed model registration or integrity record is unavailable');
    return null;
  }
  embeddingCandidate():import('../contracts/inference.ts').EmbeddingModelReference|null{
    if(this.workspace.deploymentProfile!=='personal')return null;
    this.initialize();
    const model=this.installed.find(item=>!item.blocked&&item.files.length===1&&item.model?.embeddingOnly&&item.model.sha256&&item.model.sizeBytes<=512*1024**2)?.model;
    return model?.sha256?{relativePath:model.relativePath,sha256:model.sha256}:null;
  }
  recordInferenceValidation(result:InferenceStatus):void{
    this.personal();this.initialize();
    const model=result.activeModel,backend=result.settings?.backend,engine=result.engine;
    if(result.generation!=='complete'||!result.response.trim()||!model?.sha256||!backend||!engine||!['cpu','gpu'].includes(result.acceleration))return;
    const item=this.installed.find(entry=>entry.model?.relativePath===model.relativePath&&entry.model.sha256===model.sha256&&!entry.blocked);
    const runtime=result.runtimeCandidates.find(candidate=>candidate.backend===backend&&candidate.verified);
    if(!item||!runtime)return;
    const evidence={engine,backend,runtimeVersion:runtime.version,sha256:model.sha256,validatedAt:new Date().toISOString()};
    const previous=item.inferenceEvidence??[];
    item.inferenceEvidence=[...previous.filter(value=>value.engine!==engine||value.backend!==backend||value.runtimeVersion!==runtime.version),evidence].slice(-12);
    try{this.save();}catch(error){item.inferenceEvidence=previous;this.error=publicError(error,this.workspace);}
  }
  recordLoadVerification(result:InferenceStatus):void{
    if(result.state!=='ready'||!result.activeModel?.sha256)return;
    const item=this.installed.find(entry=>entry.model?.relativePath===result.activeModel?.relativePath&&entry.model?.sha256===result.activeModel?.sha256);
    if(item)this.pendingVerification.delete(item.id);
  }
  configuration(relativePath:string):{context:number;temperature:number}|undefined{
    const configuration=this.installed.find(item=>item.model?.relativePath===relativePath)?.configuration;
    if(!configuration)return undefined;
    if(!Number.isSafeInteger(configuration.context)||configuration.context<256||!Number.isFinite(configuration.temperature)||configuration.temperature<0||configuration.temperature>2)throw new Error('Invalid saved model configuration');
    return {context:configuration.context,temperature:configuration.temperature};
  }
  configure(id:unknown,context:unknown,temperature:unknown):ModelHubStatus{
    this.personal();this.initialize();
    if(this.active||this.importing||this.refreshWork||!validId(id)||typeof context!=='number'||!Number.isSafeInteger(context)||context<256||typeof temperature!=='number'||!Number.isFinite(temperature)||temperature<0||temperature>2)throw new Error('Invalid model configuration');
    const item=this.installed.find(model=>model.id===id);
    if(!item?.model||item.model.embeddingOnly||item.files.length!==1||item.blocked||context>item.model.contextLength||context>recommendInference(this.hardware(),this.profile()).contextTokens)throw new Error('Context exceeds the proposed measured hardware budget or model is not a chat model');
    const configuration=configurationFor(item.model,this.hardware(),this.profile(),item.configuration.repository,item.configuration.revision,true,context,temperature);
    if(!configuration.settings)throw new Error('Model configuration exceeds available memory');
    const directory='models/hub-'+item.id;
    this.workspace.atomicWrite(directory+'/model.json',JSON.stringify({...item,configuration}));
    if(configuration.ollamaModelfile)this.workspace.atomicWrite(directory+'/Modelfile',configuration.ollamaModelfile);
    item.configuration=configuration;this.save();return this.status();
  }
  async shutdown():Promise<void>{this.online=false;this.metadata?.abort();this.importController?.abort();this.refreshController?.abort();if(this.active){const active=this.active;active.controller.abort();await active.work;}await this.metadataDone;await this.importWork?.catch(()=>{});await this.refreshWork?.catch(()=>{});}
}
