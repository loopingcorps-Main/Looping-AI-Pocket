import {createHash} from 'node:crypto';
import fs from 'node:fs';
import type {DocumentSource} from '../contracts/documents.ts';
import type {Workspace} from './workspace.ts';

export interface EmbeddingSession {key:string;embed(input:string[],role:'query'|'document'):Promise<number[][]>}
const tooLarge=(error:unknown)=>error instanceof Error&&/(?:HTTP\s+413\b|failed\s*\(413\)|status\s+413\b)/i.test(error.message);
export type EmbeddingProvider=<T>(work:(session:EmbeddingSession)=>Promise<T>,signal?:AbortSignal)=>Promise<T>;
const CHUNKS_PER_REQUEST=64, CACHE_ENTRIES=128, CACHE_BYTES=4*1024**2, BATCH=8;
type Cache={version:1;model:string;sha256:string;entries:Record<string,string>};
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const identity=(source:DocumentSource)=>hash(JSON.stringify([source.locator,source.text]));
function unit(vector:number[]):number[]{
  if(!Array.isArray(vector)||vector.length<8||vector.length>4096||vector.some(n=>typeof n!=='number'||!Number.isFinite(n)))throw new Error('Invalid embedding vector');
  const norm=Math.hypot(...vector);if(!norm||!Number.isFinite(norm))throw new Error('Invalid embedding magnitude');return vector.map(n=>n/norm);
}
function encode(vector:number[]):string{
  const bytes=Buffer.alloc(vector.length*4);vector.forEach((n,i)=>bytes.writeFloatLE(n,i*4));return bytes.toString('base64');
}
function decode(value:string,dimensions:number):number[]|null{
  if(typeof value!=='string'||value.length>22000||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return null;
  const bytes=Buffer.from(value,'base64');if(bytes.length!==dimensions*4)return null;
  try{return unit(Array.from({length:dimensions},(_,i)=>bytes.readFloatLE(i*4)));}catch{return null;}
}
function readCache(workspace:Workspace,relative:string,model:string,sha256:string):Cache{
  const empty:Cache={version:1,model,sha256,entries:{}};
  const target=workspace.resolve(relative,true);if(!fs.existsSync(target))return empty;
  const bytes=workspace.readProtectedFile(relative,CACHE_BYTES);
  try{
    const saved=JSON.parse(bytes.toString('utf8')) as Cache;
    if(saved.version!==1||saved.model!==model||saved.sha256!==sha256||!saved.entries||typeof saved.entries!=='object'||Array.isArray(saved.entries))return empty;
    const entries=Object.entries(saved.entries);if(entries.length>CACHE_ENTRIES||entries.some(([k,v])=>!/^[a-f0-9]{64}$/.test(k)||typeof v!=='string'||v.length>22000))return empty;
    return saved;
  }catch{return empty;}finally{bytes.fill(0);}
}

/** Rerank actual excerpts, not generated summaries. Existing lexical ranking is
 * retained for unindexed excerpts and is the fallback on errors. Cache is per
 * project/file, tied to the current source digest and embedding model identity. */
export async function semanticRank(workspace:Workspace,folder:string,query:string,candidates:DocumentSource[],lexical:(source:DocumentSource)=>number,session:EmbeddingSession,signal?:AbortSignal,onProgress?:(progress:{queryEmbedded?:boolean;vectorsCreated?:number;vectorsCached?:number;vectorsPlanned?:number;embeddingRetries?:number;vectorsSkipped?:number})=>void):Promise<{ranked:DocumentSource[];limited:boolean;skipped?:number}>{
  if(!workspace.isProtectedStorageUnlocked())throw new Error('Unlock encrypted storage for semantic retrieval');
  if(!/^projects\/[^/]+$/.test(folder)||!/^ollama-embedding-v1:[a-f0-9]{64}$/.test(session.key))throw new Error('Invalid semantic index scope');
  if(!candidates.length||!query.trim())return {ranked:candidates,limited:false};
  const check=()=>{signal?.throwIfAborted();workspace.assertPresent();if(!workspace.isProtectedStorageUnlocked())throw new Error('Protected storage locked');};
  check();
  const queryText=Buffer.byteLength(query)<=1900?query:query.slice(0,475);
  const vectors=await session.embed([queryText],'query');if(vectors.length!==1)throw new Error('Invalid semantic query response');
  const queryVector=unit(vectors[0]);check();onProgress?.({queryEmbedded:true});
  const groups=new Map<string,DocumentSource[]>();
  for(const source of candidates){if(!/^[a-f0-9-]{36}$/.test(source.fileId)||!/^[a-f0-9]{64}$/.test(source.sha256))throw new Error('Invalid source identity');const group=groups.get(source.fileId)??[];group.push(source);groups.set(source.fileId,group);}
  const cached=new Map<DocumentSource,number[]>(),pending:DocumentSource[]=[];
  const records=new Map<string,{cache:Cache;relative:string;dirty:boolean}>();
  const perFile=Math.max(1,Math.floor(CHUNKS_PER_REQUEST/groups.size));
  for(const [id,group] of groups){
    check();const relative=folder+'/Conversations/.semantic-'+id+'.json';
    const cache=readCache(workspace,relative,session.key,group[0].sha256);records.set(id,{cache,relative,dirty:false});
    const missing:DocumentSource[]=[];
    for(const source of group){const vector=decode(cache.entries[identity(source)],queryVector.length);if(vector)cached.set(source,vector);else missing.push(source);}
    // Keep highly lexical results, and sample the rest across the document
    // instead of treating an arbitrary prefix as the complete semantic index.
    const top=Math.ceil(perFile/2),selected=new Set(missing.slice(0,top));
    const remaining=missing.slice(top),slots=perFile-selected.size;
    for(let i=0;i<slots&&remaining.length;i++)selected.add(remaining[Math.floor(i*remaining.length/slots)]);
    pending.push(...selected);
  }
  onProgress?.({vectorsCached:cached.size,vectorsPlanned:pending.length,vectorsCreated:0});
  let completed=0,skipped=0,retries=0;
  const report=()=>onProgress?.({vectorsCreated:completed,vectorsSkipped:skipped,embeddingRetries:retries});
  const persist=()=>{
    check();
    for(const {cache,relative,dirty} of records.values())if(dirty){
      check();cache.entries=Object.fromEntries(Object.entries(cache.entries).slice(-CACHE_ENTRIES));
      const bytes=Buffer.from(JSON.stringify(cache));try{if(bytes.length>CACHE_BYTES)throw new Error('Semantic cache size limit');workspace.writeProtectedFile(relative,bytes);}finally{bytes.fill(0);}
    }
  };
  // Reduce batch size for HTTP 413. Isolate a rejected passage; split only that
  // passage into smaller pieces and combine actual validated vectors. Keep the
  // original quoted passage intact; do not change or truncate source evidence.
  const invoke=async(input:string[],depth=0):Promise<(number[]|null)[]>=>{
    check();
    try{
      const output=await session.embed(input,'document');check();
      if(output.length!==input.length)throw new Error('Invalid semantic batch response');
      return output.map(vector=>{const v=unit(vector);if(v.length!==queryVector.length)throw new Error('Embedding dimensions changed');return v;});
    }catch(error){
      check();if(!tooLarge(error))throw error;
      retries++;report();
      if(input.length>1){const mid=Math.ceil(input.length/2);return [...await invoke(input.slice(0,mid),depth),...await invoke(input.slice(mid),depth)];}
      const chars=Array.from(input[0]);
      if(depth>=3||chars.length<24)return [null];
      const mid=Math.ceil(chars.length/2);
      const left=chars.slice(0,mid).join('').trim(),right=chars.slice(mid).join('').trim();
      if(!left||!right)return [null];
      const [a]=await invoke([left],depth+1),[b]=await invoke([right],depth+1);
      // An incomplete split must not be reported as a vector for the whole passage.
      if(!a||!b)return [null];
      const combined=a.map((n,i)=>n+b[i]);if(!Math.hypot(...combined))return [null];return [unit(combined)];
    }
  };
  try{
    for(let i=0;i<pending.length;i+=BATCH){
      check();const batch=pending.slice(i,i+BATCH),vectors=await invoke(batch.map(source=>source.text));
      for(let j=0;j<batch.length;j++){
        const source=batch[j],vector=vectors[j];
        if(!vector){skipped++;continue;}
        cached.set(source,vector);const record=records.get(source.fileId)!;
        record.cache.entries[identity(source)]=encode(vector);record.dirty=true;completed++;
      }
      report();
    }
  }catch(error){
    // Preserve validated vectors even if a later request fails. No writes after
    // cancellation, vault lock or workspace disconnection.
    if(!signal?.aborted&&workspace.isProtectedStorageUnlocked())try{persist();}catch{/* preserve the engine's original error */}
    throw error;
  }
  persist();
  if(!cached.size)throw new Error('Ollama /api/embed failed (413): no passage accepted');
  const maxLexical=candidates.reduce((max,source)=>Math.max(max,lexical(source)),1);
  const scores=new Map(candidates.map(source=>{
    const vector=cached.get(source),similarity=vector?vector.reduce((sum,n,i)=>sum+n*queryVector[i],0):0;
    return [source,0.6*(lexical(source)/maxLexical)+0.4*Math.max(0,similarity)] as const;
  }));
  return {ranked:[...candidates].sort((a,b)=>scores.get(b)!-scores.get(a)!),limited:cached.size<candidates.length,skipped};
}
