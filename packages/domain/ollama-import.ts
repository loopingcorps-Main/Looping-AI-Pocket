import fs from 'node:fs';
import path from 'node:path';
import {inspectModel} from './gguf.ts';
import type {Workspace} from './workspace.ts';
import type {EngineMessage,InferenceSettings,InferenceTimings,LocalModel} from '../contracts/inference.ts';

// This service is usable only through an application-owned, isolated, trusted local
// transport. The public Ollama localhost API is unauthenticated, so the desktop
// does not construct one until native isolation/authorization has been accepted.
export interface OwnedOllamaTransport {
  blobExists(digest:string,signal:AbortSignal):Promise<boolean>;
  uploadBlob(digest:string,absoluteVerifiedFile:string,signal:AbortSignal):Promise<void>;
  request(route:'/api/create'|'/api/show'|'/api/chat'|'/api/embed'|'/api/ps'|'/api/tags',body:unknown,signal:AbortSignal):Promise<unknown>;
  stream(route:'/api/chat',body:unknown,signal:AbortSignal):Promise<AsyncIterable<Uint8Array>>;
}
export type OllamaImportPlan={
  name:string;
  digest:string;
  parameters:{num_ctx:number;temperature:number;stop:string[]};
  model:LocalModel;
};
export function parseGeneratedModelfile(text:string,model:LocalModel):OllamaImportPlan['parameters']{
  if(Buffer.byteLength(text)>32768)throw new Error('Invalid generated Modelfile size');
  const lines=text.trimEnd().split(/\r?\n/);
  if(lines[0]!=='FROM ./model.gguf')throw new Error('Modelfile must reference the managed local GGUF');
  let context:number|null=null,temperature:number|null=null;const stop:string[]=[];
  for(const line of lines.slice(1)){
    const match=line.match(/^PARAMETER (num_ctx|temperature|stop) (.+)$/);
    if(!match)throw new Error('Unexpected Modelfile directive');
    if(match[1]==='num_ctx'&&context===null)context=Number(match[2]);
    else if(match[1]==='temperature'&&temperature===null)temperature=Number(match[2]);
    else if(match[1]==='stop'){const token=JSON.parse(match[2]);if(typeof token!=='string'||!token||token.length>256||stop.includes(token))throw new Error('Invalid Modelfile stop token');stop.push(token);}
    else throw new Error('Duplicate Modelfile setting');
  }
  if(context===null||!Number.isSafeInteger(context)||context<256||context>Math.min(model.contextLength,32768)||temperature===null||!Number.isFinite(temperature)||temperature<0||temperature>2||JSON.stringify(stop)!==JSON.stringify(model.stopTokens??[]))throw new Error('Modelfile configuration differs from supported GGUF settings');
  return {num_ctx:context,temperature,stop};
}
function asObject(input:unknown):Record<string,unknown>{if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid local Ollama response');return input as Record<string,unknown>;}
export async function importManagedOllamaModel(workspace:Workspace,relativePath:string,expectedDigest:string,transport:OwnedOllamaTransport,signal:AbortSignal):Promise<OllamaImportPlan>{
  if(workspace.deploymentProfile!=='personal')throw new Error('Institutional inference remains locked');
  if(!/^models\/hub-[a-f0-9]{32}\/model\.gguf$/.test(relativePath)||!/^[a-f0-9]{64}$/.test(expectedDigest))throw new Error('A verified managed single-file model is required');
  if(!fs.existsSync(workspace.resolve(relativePath,true)))throw new Error('Managed GGUF missing from USB / Fichier GGUF absent de la clé USB');
  const model=await inspectModel(workspace,relativePath,true,signal);
  if(model.sha256!==expectedDigest)throw new Error('Managed GGUF integrity mismatch / Intégrité GGUF incorrecte');
  if(model.embeddingOnly)throw new Error('An embedding model cannot be loaded for chat');
  const file=workspace.resolve(path.posix.dirname(relativePath)+'/Modelfile');
  if(fs.statSync(file).size>32768)throw new Error('Modelfile exceeds bound');
  const parameters=parseGeneratedModelfile(fs.readFileSync(file,'utf8'),model);
  // Ollama 0.40 treats :local as a source qualifier, not a regular lookup tag.
  const digest='sha256:'+expectedDigest,name='pocket-'+expectedDigest.slice(0,32)+':verified';
  if(!await transport.blobExists(digest,signal)){
    // Ollama's storage is content-addressed. One additional blob may be required by
    // its own model registry; do not duplicate it on a repeat import.
    if(workspace.availableBytes()<model.sizeBytes+128*1024**2)throw new Error('Insufficient portable storage for Ollama blob');
    await transport.uploadBlob(digest,workspace.resolve(relativePath),signal);
    if(!await transport.blobExists(digest,signal))throw new Error('Ollama blob was not registered');
  }
  const created=asObject(await transport.request('/api/create',{model:name,files:{'model.gguf':digest},parameters,stream:false},signal));
  if(created.status!=='success')throw new Error('Ollama model registration failed');
  const shown=asObject(await transport.request('/api/show',{model:name},signal));
  // Registration must produce a template. The Go template derived by Ollama is
  // independently validated by actual multilingual inference, never by text similarity.
  if(typeof shown.template!=='string'||!shown.template.trim())throw new Error('Ollama did not resolve a chat template');
  if(typeof shown.parameters!=='string')throw new Error('Ollama did not report expected model parameters');
  const reported=shown.parameters,reportedContext=reported.match(/^\s*num_ctx\s+(\d+)\s*$/m),reportedTemperature=reported.match(/^\s*temperature\s+([\d.]+)\s*$/m);
  if(Number(reportedContext?.[1])!==parameters.num_ctx||Number(reportedTemperature?.[1])!==parameters.temperature||parameters.stop.some(token=>!reported.includes(JSON.stringify(token))))throw new Error('Ollama reported model parameters differ from the generated Modelfile');
  const registry=asObject(await transport.request('/api/tags',undefined,signal));
  if(!Array.isArray(registry.models)||!registry.models.some(item=>item&&typeof item==='object'&&(item.model===name||item.name===name)))throw new Error('Ollama model is not listed after creation');
  return {model,name,digest,parameters};
}
function runnerOptions(plan:OllamaImportPlan,gpuLayers:number,settings?:InferenceSettings){
  return {num_ctx:settings?.context??plan.parameters.num_ctx,temperature:plan.parameters.temperature,num_gpu:gpuLayers,...settings?{num_thread:settings.threads,...settings.profile==='low-memory'?{num_batch:64}:{} }:{}};
}
export async function ollamaLoad(transport:OwnedOllamaTransport,plan:OllamaImportPlan,signal:AbortSignal,gpuLayers=0,settings?:InferenceSettings):Promise<{sizeVram:number|null;size:number|null}>{
  const result=asObject(await transport.request('/api/chat',{model:plan.name,messages:[],stream:false,keep_alive:'5m',options:runnerOptions(plan,gpuLayers,settings)},signal));
  if(result.done!==true)throw new Error('Ollama model load did not complete');
  const ps=asObject(await transport.request('/api/ps',undefined,signal));
  const loaded=Array.isArray(ps.models)?ps.models.find(item=>item&&typeof item==='object'&&(item.name===plan.name||item.model===plan.name)):null;
  if(!loaded)throw new Error('Ollama model not loaded');
  return {sizeVram:typeof loaded.size_vram==='number'&&Number.isFinite(loaded.size_vram)&&loaded.size_vram>=0?loaded.size_vram:null,size:typeof loaded.size==='number'&&Number.isFinite(loaded.size)&&loaded.size>=0?loaded.size:null};
}
export async function ollamaUnload(transport:OwnedOllamaTransport,plan:OllamaImportPlan,signal:AbortSignal):Promise<void>{
  const result=asObject(await transport.request('/api/chat',{model:plan.name,messages:[],stream:false,keep_alive:0},signal));
  if(result.done!==true)throw new Error('Ollama unload did not complete');
  const ps=asObject(await transport.request('/api/ps',undefined,signal));
  if(!Array.isArray(ps.models)||ps.models.some(item=>item&&typeof item==='object'&&(item.name===plan.name||item.model===plan.name)))throw new Error('Ollama model still loaded');
}
export async function readOllamaStream(source:AsyncIterable<Uint8Array>,onDelta:(text:string)=>void,onTimings:(timings:InferenceTimings)=>void):Promise<void>{
  let buffer='',length=0;const decoder=new TextDecoder('utf-8',{fatal:true});
  const parse=(line:string):boolean=>{
    const data=asObject(JSON.parse(line));if(data.error)throw new Error('Ollama returned an inference error');
    const message=data.message as Record<string,unknown>|undefined;
    if(typeof message?.content==='string'){length+=message.content.length;if(length>128*1024)throw new Error('Ollama response exceeds limit');onDelta(message.content);}
    if(data.done===true){
      const value=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:null;
      const tokens=value(data.eval_count),duration=value(data.eval_duration),promptDuration=value(data.prompt_eval_duration);
      onTimings({promptTokens:value(data.prompt_eval_count),generatedTokens:tokens,promptMs:promptDuration===null?null:promptDuration/1e6,generationMs:duration===null?null:duration/1e6,tokensPerSecond:tokens!==null&&duration!==null&&duration>0?tokens/(duration/1e9):null});return true;
    }return false;
  };
  for await(const bytes of source){
    buffer+=decoder.decode(bytes,{stream:true});let newline:number;
    while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline).trim();buffer=buffer.slice(newline+1);if(line.length>256*1024)throw new Error('Ollama event exceeds limit');if(line&&parse(line))return;}
    if(buffer.length>256*1024)throw new Error('Ollama event exceeds limit');
  }
  buffer+=decoder.decode();if(buffer.trim()&&parse(buffer.trim()))return;
  throw new Error('Ollama stream ended without completion');
}
export function ollamaChat(transport:OwnedOllamaTransport,plan:OllamaImportPlan,messages:EngineMessage[],signal:AbortSignal,maxTokens=256,gpuLayers=0,settings?:InferenceSettings):Promise<AsyncIterable<Uint8Array>>{
  if(!messages.length||messages.at(-1)?.role!=='user'||messages.some(message=>!['system','user','assistant'].includes(message.role)||typeof message.content!=='string')||messages.reduce((sum,message)=>sum+Buffer.byteLength(message.content),0)>24000||!Number.isInteger(maxTokens)||maxTokens<1||maxTokens>512)throw new Error('Invalid local conversation');
  return transport.stream('/api/chat',{model:plan.name,messages,stream:true,keep_alive:'5m',options:{...runnerOptions(plan,gpuLayers,settings),stop:plan.parameters.stop,num_predict:maxTokens}},signal);
}

/** Only the already verified local model is eligible; never pull a model or use a remote endpoint. */
export async function ollamaEmbed(transport:OwnedOllamaTransport,plan:OllamaImportPlan,input:string[],signal:AbortSignal,settings?:InferenceSettings):Promise<number[][]>{
  if(!input.length||input.length>8||input.some(text=>typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>2048))throw new Error('Invalid bounded embedding input');
  const result=asObject(await transport.request('/api/embed',{model:plan.name,input,truncate:false,keep_alive:'5m',options:runnerOptions(plan,settings?.gpuLayers??0,settings)},signal));
  const vectors=result.embeddings;
  if(!Array.isArray(vectors)||vectors.length!==input.length)throw new Error('Invalid local embedding response');
  const dimension=Array.isArray(vectors[0])?vectors[0].length:0;
  if(dimension<8||dimension>4096||vectors.some(vector=>!Array.isArray(vector)||vector.length!==dimension||vector.some(value=>typeof value!=='number'||!Number.isFinite(value))||!vector.some(value=>value!==0)))throw new Error('Invalid local embedding vectors');
  return vectors as number[][];
}

export async function importManagedEmbeddingModel(workspace:Workspace,reference:{relativePath:string;sha256:string},transport:OwnedOllamaTransport,signal:AbortSignal):Promise<OllamaImportPlan>{
  if(workspace.deploymentProfile!=='personal'||!/^models\/hub-[a-f0-9]{32}\/model\.gguf$/.test(reference.relativePath)||!/^[a-f0-9]{64}$/.test(reference.sha256))throw new Error('A registered local embedding GGUF is required');
  const model=await inspectModel(workspace,reference.relativePath,true,signal);
  if(!model.embeddingOnly||model.sha256!==reference.sha256||model.sizeBytes>512*1024**2)throw new Error('Embedding GGUF integrity or architecture mismatch');
  const digest='sha256:'+reference.sha256,name='pocket-embed-'+reference.sha256.slice(0,32)+':verified';
  const parameters={num_ctx:Math.min(512,model.contextLength),temperature:0,stop:[]};
  if(!await transport.blobExists(digest,signal)){
    if(workspace.availableBytes()<model.sizeBytes+128*1024**2)throw new Error('Insufficient portable space for embedding model');
    await transport.uploadBlob(digest,workspace.resolve(reference.relativePath),signal);
    if(!await transport.blobExists(digest,signal))throw new Error('Embedding model blob unavailable');
  }
  const created=asObject(await transport.request('/api/create',{model:name,files:{'model.gguf':digest},parameters,stream:false},signal));
  if(created.status!=='success')throw new Error('Embedding model registration failed');
  return {model,name,digest,parameters};
}
