import {createHash} from 'node:crypto';
import type {HubFile,HubModel} from '../contracts/model-hub.ts';

const HOST='https://huggingface.co';
export const MAX_MODEL_BYTES=256*1024**3;
const SHA=/^[a-f0-9]{64}$/i;
const REV=/^[a-f0-9]{40}$/i;
const REPO=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
export function repositoryId(input:unknown):string{
  if(typeof input!=='string'||input.length>500)throw new Error('Invalid model repository');
  let value=input.trim();
  if(value.startsWith('https://')){
    const url=new URL(value);
    if(url.origin!==HOST||url.username||url.password||url.search||url.hash)throw new Error('Only Hugging Face model URLs are supported');
    const parts=url.pathname.split('/').filter(Boolean);
    value=parts.slice(0,2).join('/');
    if(parts.length>2&&!['tree','resolve','blob'].includes(parts[2]))throw new Error('Invalid Hugging Face model URL');
  }
  if(!REPO.test(value)||value.includes('..')||value.includes('--')||value.endsWith('.'))throw new Error('Invalid model repository');
  return value;
}
export function repositorySelection(input:unknown):{repository:string;revision:string|null;file:string|null}{
  const repository=repositoryId(input);
  if(typeof input!=='string'||!input.trim().startsWith('https://'))return {repository,revision:null,file:null};
  const parts=new URL(input.trim()).pathname.split('/').filter(Boolean);
  if(parts.length<=2)return {repository,revision:null,file:null};
  const revision=parts[3];if(!revision||!(REV.test(revision)||revision==='main'))throw new Error('Use a repository URL with main or an exact commit revision');
  const file=parts[2]==='tree'?null:parts.slice(4).join('/');
  if(file!==null&&!safeFile(file))throw new Error('Only GGUF file URLs are supported');
  return {repository,revision,file};
}
export function safeFile(value:unknown):value is string{
  return typeof value==='string'&&value.length<=240&&value.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}$/.test(part)&&!part.endsWith('.')&&!part.includes('..')&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))&&/\.gguf$/i.test(value);
}
export function modelIdentity(repository:string,revision:string,files:HubFile[]):string{
  return createHash('sha256').update(JSON.stringify([repository,revision,files])).digest('hex').slice(0,32);
}
export function parseRepository(input:unknown,requested:string):HubModel[]{
  if(!input||typeof input!=='object')throw new Error('Invalid repository metadata');
  const data=input as Record<string,any>;
  if(repositoryId(data.id??data.modelId).toLowerCase()!==requested.toLowerCase()||!REV.test(data.sha??''))throw new Error('Repository identity or revision missing');
  if(data.private||data.gated)throw new Error('Gated or private models require an approved offline import');
  if(!Array.isArray(data.siblings)||data.siblings.length>10000)throw new Error('Missing GGUF file inventory');
  const architecture=typeof data.gguf?.architecture==='string'?data.gguf.architecture:typeof data.config?.model_type==='string'?data.config.model_type:null;
  const license=typeof data.cardData?.license==='string'?data.cardData.license.slice(0,100):Array.isArray(data.tags)?data.tags.find((tag:unknown)=>typeof tag==='string'&&tag.startsWith('license:'))?.slice(8,108)??null:null;
  const files:HubFile[]=data.siblings.flatMap((file:any)=>{
    const bytes=file?.lfs?.size??file?.size;
    if(!safeFile(file?.rfilename)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>MAX_MODEL_BYTES)return [];
    return [{path:file.rfilename,bytes,sha256:typeof file.lfs?.sha256==='string'&&SHA.test(file.lfs.sha256)?file.lfs.sha256.toLowerCase():null}];
  });
  const groups=new Map<string,HubFile[]>();
  for(const file of files){
    if(/(?:mmproj|\.imatrix)/i.test(file.path))continue;
    const split=file.path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    const key=split?split[1]+'-of-'+split[3]:file.path;
    const group=groups.get(key)??[];group.push(file);groups.set(key,group);
  }
  return [...groups.entries()].slice(0,100).map(([name,group])=>{
    group.sort((a,b)=>a.path.localeCompare(b.path));
    const split=group[0].path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    const count=split?Number(split[3]):1;
    const complete=count>0&&count<=64&&group.length===count&&(!split||group.every((f,i)=>f.path===split[1]+'-'+String(i+1).padStart(5,'0')+'-of-'+split[3]+'.gguf'));
    const unique=new Set(group.map(file=>file.path.toLowerCase())).size===group.length;
    const bytes=group.reduce((sum,file)=>sum+file.bytes,0);
    const quantization=name.match(/(?:IQ[1-4]_[A-Z0-9_]+|Q[2-8](?:_[A-Z0-9]+)+|F16|F32|BF16)/i)?.[0]?.toUpperCase()??'Unknown';
    const blocked=!complete||!unique?'Incomplete or duplicate GGUF shards':bytes>MAX_MODEL_BYTES?'Model exceeds supported size':architecture&&['bert','nomic-bert'].includes(architecture)&&(group.length!==1||bytes>512*1024**2)?'Embedding GGUF must be a single file of at most 512 MiB':architecture&&!['qwen2','llama','bert','nomic-bert'].includes(architecture)?'Unsupported architecture':null;
    return {id:modelIdentity(requested,data.sha,group),repository:requested,revision:data.sha,architecture,license,quantization,files:group,bytes,blocked};
  });
}
export interface HubTransport {
  search(query:string,signal:AbortSignal):Promise<unknown>;
  inspect(repo:string,signal:AbortSignal,revision?:string|null):Promise<unknown>;
  open(model:HubModel,file:HubFile,offset:number,signal:AbortSignal):Promise<Response>;
}
async function boundedJson(response:Response):Promise<unknown>{
  if(!response.ok)throw new Error('Hugging Face request failed (HTTP '+response.status+')');
  if(!response.body)throw new Error('Missing Hugging Face response');
  const reader=response.body.getReader(),chunks:Buffer[]=[];let size=0;
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>8*1024**2)throw new Error('Model metadata exceeds limit');chunks.push(Buffer.from(part.value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export class HuggingFaceTransport implements HubTransport{
  private readonly request:typeof fetch;
  readonly onlineCapable:boolean;
  constructor(request?:typeof fetch){this.onlineCapable=typeof request==='function';this.request=request??(async()=>{throw new Error('Offline / Hors ligne');});}
  async search(query:string,signal:AbortSignal):Promise<unknown>{
    const url=new URL(HOST+'/api/models');url.searchParams.set('search',query);url.searchParams.set('filter','gguf');url.searchParams.set('limit','30');
    return boundedJson(await this.request(url,{signal,redirect:'error',credentials:'omit'}));
  }
  async inspect(repo:string,signal:AbortSignal,revision?:string|null):Promise<unknown>{
    if(revision&&revision!=='main'&&!REV.test(revision))throw new Error('Invalid model revision');
    const url=HOST+'/api/models/'+repositoryId(repo)+(revision?'/revision/'+revision:'')+'?blobs=true';
    return boundedJson(await this.request(url,{signal,redirect:'error',credentials:'omit'}));
  }
  async open(model:HubModel,file:HubFile,offset:number,signal:AbortSignal):Promise<Response>{
    if(!REV.test(model.revision)||!safeFile(file.path))throw new Error('Invalid pinned model file');
    let url=new URL(HOST+'/'+repositoryId(model.repository)+'/resolve/'+model.revision+'/'+file.path.split('/').map(encodeURIComponent).join('/'));
    for(let i=0;i<5;i++){
      const response=await this.request(url,{signal,redirect:'manual',credentials:'omit',headers:{'Accept-Encoding':'identity',...(offset?{Range:'bytes='+offset+'-'}:{})}});
      if(response.status<300||response.status>=400||response.status===304)return response;
      const next=response.headers.get('location');await response.body?.cancel();
      if(!next)throw new Error('Missing model asset redirect');
      url=new URL(next,url);
      if(url.protocol!=='https:'||url.username||url.password||url.port||!['huggingface.co','cdn-lfs.huggingface.co','cdn-lfs-us-1.huggingface.co','cdn-lfs-eu-1.huggingface.co','cdn-lfs.hf.co','cdn-lfs-us-1.hf.co','cdn-lfs-eu-1.hf.co','cas-bridge.xethub.hf.co','us.aws.cdn.hf.co'].includes(url.hostname))throw new Error('Unapproved asset redirect');
    }
    throw new Error('Too many download redirects');
  }
}
