import fs from 'node:fs';
import { createHash } from 'node:crypto';
import type { LocalModel } from '../contracts/inference.ts';
import type { Workspace } from './workspace.ts';

const MAX_HEADER = 32 * 1024 ** 2;
const MAX_MODELS = 128;
const decoder = new TextDecoder('utf-8', { fatal: true });
const scalarSizes: Record<number, number> = { 0:1,1:1,2:2,3:2,4:4,5:4,6:4,7:1,10:8,11:8,12:8 };
// Block length and byte size for the GGML weight types accepted in this increment.
const tensorTypes: Record<number, [number, number]> = { 0:[1,4],1:[1,2],2:[32,18],3:[32,20],6:[32,22],7:[32,24],8:[32,34],10:[256,84],11:[256,110],12:[256,144],13:[256,176],14:[256,210] };
const quantization: Record<number, string> = { 0:'F32',1:'F16',2:'Q4_0',3:'Q4_1',7:'Q8_0',8:'Q5_0',9:'Q5_1',10:'Q2_K',11:'Q3_K_S',12:'Q3_K_M',13:'Q3_K_L',14:'Q4_K_S',15:'Q4_K_M',16:'Q5_K_S',17:'Q5_K_M',18:'Q6_K' };
const embeddingArchitectures = new Set(['bert','nomic-bert']);
const supportedArchitecture = new Set(['qwen2','llama',...embeddingArchitectures]);

class Reader {
  private readonly buffer: Buffer;
  position = 0;
  constructor(buffer: Buffer) { this.buffer = buffer; }
  take(length: number): Buffer {
    if (!Number.isSafeInteger(length) || length < 0 || this.position + length > this.buffer.length) throw new Error('GGUF metadata exceeds bounded header or is truncated');
    const result = this.buffer.subarray(this.position, this.position + length);
    this.position += length; return result;
  }
  u32(): number { return this.take(4).readUInt32LE(); }
  u64(): number { const value = this.take(8).readBigUInt64LE(); if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('GGUF integer exceeds supported range'); return Number(value); }
  string(read = true): string { const length = this.u64(); if (length > 1024 * 1024) throw new Error('GGUF string exceeds bound'); const bytes = this.take(length); return read ? decoder.decode(bytes) : ''; }
  value(type: number, retain: boolean): unknown {
    if (type === 8) return this.string(retain);
    if (type === 9) {
      const item = this.u32(), count = this.u64();
      if (count > 500000 || item === 9) throw new Error('Unsupported GGUF array size or nesting');
      if (item === 8) { for (let i = 0; i < count; i++) this.string(false); }
      else if (scalarSizes[item]) this.take(count * scalarSizes[item]);
      else throw new Error('Unsupported GGUF array type');
      return undefined;
    }
    const size = scalarSizes[type]; if (!size) throw new Error('Unsupported GGUF metadata type');
    const bytes = this.take(size); if (!retain) return undefined;
    switch (type) {
      case 0: return bytes.readUInt8(); case 1: return bytes.readInt8(); case 2: return bytes.readUInt16LE(); case 3: return bytes.readInt16LE();
      case 4: return bytes.readUInt32LE(); case 5: return bytes.readInt32LE(); case 6: return bytes.readFloatLE(); case 7: return bytes.readUInt8() === 1;
      case 10: { const n = bytes.readBigUInt64LE(); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('GGUF integer exceeds supported range'); return Number(n); }
      case 11: { const n = bytes.readBigInt64LE(); if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('GGUF integer exceeds supported range'); return Number(n); }
      case 12: return bytes.readDoubleLE();
    }
  }
}
function product(values: number[]): number {
  let result = 1;
  for (const value of values) { result *= value; if (!Number.isSafeInteger(result) || result <= 0) throw new Error('Invalid GGUF tensor dimensions'); }
  return result;
}
function integer(value: unknown, minimum: number, maximum: number, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error('Invalid GGUF ' + name);
  return value;
}
function label(value: unknown, fallback: string): string { return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g,'').slice(0,160) || fallback : fallback; }

export interface ShardInspection {index:number;count:number;first?:LocalModel}
export function parseGguf(header: Buffer, size: number, relativePath: string, shard?:ShardInspection): LocalModel {
  const reader = new Reader(header);
  if (reader.take(4).toString('ascii') !== 'GGUF' || reader.u32() !== 3) throw new Error('Only little-endian GGUF version 3 is supported');
  const tensors = integer(reader.u64(),shard?.index===0?0:1,10000,'tensor count'), count = integer(reader.u64(),1,4096,'metadata count');
  const metadata = new Map<string, unknown>(); const keys = new Set<string>(); let tokenArrayPosition:number|null=null;
  for (let i=0;i<count;i++) {
    const key=reader.string(); if (!/^[a-zA-Z0-9_.-]{1,65535}$/.test(key) || keys.has(key)) throw new Error('Invalid or duplicate GGUF metadata key'); keys.add(key);
    const retain = key === 'tokenizer.chat_template' || /^tokenizer\.ggml\.(eos|eot|eom)_token_id$/.test(key) || key.startsWith('general.') || key.startsWith('split.') || /\.(context_length|block_count|embedding_length|head_count|head_count_kv|key_length|value_length)$/.test(key);
    const type=reader.u32(); if(key==='tokenizer.ggml.tokens'&&type===9)tokenArrayPosition=reader.position;
    const value = reader.value(type, retain); if (retain) metadata.set(key,value);
  }
  const architecture = metadata.get('general.architecture')??shard?.first?.architecture;
  if (typeof architecture !== 'string' || !supportedArchitecture.has(architecture)) throw new Error('Unsupported GGUF model architecture');
  const splitCount=integer(metadata.get('split.count')??1,0,64,'split count');
  if (!shard&&splitCount>1) throw new Error('Split GGUF models require the full shard set');
  let shardInfo:LocalModel['shard'];
  if(shard){
    if(splitCount!==shard.count||metadata.get('split.no')!==shard.index||shard.count<2||shard.index<0||shard.index>=shard.count||(shard.index>0&&!shard.first))throw new Error('GGUF shard index or count mismatch');
    const totalTensors=integer(metadata.get('split.tensors.count'),1,640000,'split tensor count');
    if(shard.first?.shard&&shard.first.shard.totalTensors!==totalTensors)throw new Error('GGUF shard tensor count mismatch');
    if(shard.first&&architecture!==shard.first.architecture)throw new Error('GGUF shard architecture mismatch');
    shardInfo={index:shard.index,count:shard.count,totalTensors,tensorNames:[]};
  }
  const type=metadata.get('general.file_type');
  const quant=type===undefined&&shard?.first?shard.first.quantization:quantization[integer(type,0,255,'file type')];
  if (!quant) throw new Error('Unsupported GGUF quantization');
  if(shard?.first&&quant!==shard.first.quantization)throw new Error('GGUF shard quantization mismatch');
  const alignment = integer(metadata.get('general.alignment') ?? 32,8,4096,'alignment');
  if ((alignment & (alignment-1)) !== 0) throw new Error('Invalid GGUF alignment');
  const dimensions: { offset: number; bytes: number }[] = []; const names = new Set<string>(); let parameters=0;
  for(let i=0;i<tensors;i++) {
    const name=reader.string(); if (!name || names.has(name)) throw new Error('Duplicate GGUF tensor'); names.add(name);
    const dimensionCount=integer(reader.u32(),1,4,'dimension count'); const shape=Array.from({length:dimensionCount},()=>reader.u64());
    const elements=product(shape); const layout=tensorTypes[reader.u32()]; const offset=reader.u64();
    if (!layout || shape[0] % layout[0] !== 0 || offset % alignment !== 0) throw new Error('Unsupported GGUF tensor type or alignment');
    const bytes=elements/layout[0]*layout[1]; if (!Number.isSafeInteger(bytes)) throw new Error('GGUF tensor exceeds supported size');
    parameters+=elements; if(!Number.isSafeInteger(parameters)) throw new Error('GGUF parameter count overflow');
    dimensions.push({offset,bytes});
  }
  const dataStart=Math.ceil(reader.position/alignment)*alignment; let end=0;
  for (const tensor of dimensions.sort((a,b)=>a.offset-b.offset)) {
    if (tensor.offset < end || tensor.bytes > size-dataStart-tensor.offset) throw new Error('Overlapping or truncated GGUF tensor data');
    end=tensor.offset+tensor.bytes;
  }
  if(shardInfo)shardInfo.tensorNames=[...names];
  if(shard?.first)return {...shard.first,id:relativePath,relativePath,sizeBytes:size,parameters,sha256:null,shard:shardInfo};
  const get=(key: string)=>metadata.get(`${architecture}.${key}`);
  const contextLength=integer(get('context_length'),128,2097152,'context length');
  const layers=integer(get('block_count'),1,512,'layer count');
  const heads=integer(get('attention.head_count'),1,512,'attention heads');
  const kvHeads=integer(get('attention.head_count_kv')??heads,1,heads,'KV heads');
  const embedding=integer(get('embedding_length'),1,65536,'embedding length');
  const keyLength=integer(get('attention.key_length')??embedding/heads,1,4096,'key length');
  const valueLength=integer(get('attention.value_length')??embedding/heads,1,4096,'value length');
  const chatTemplate=typeof metadata.get('tokenizer.chat_template') === 'string' && Boolean(metadata.get('tokenizer.chat_template'));
  const embeddingOnly=embeddingArchitectures.has(architecture);
  if(embeddingOnly&&(shard||size>512*1024**2))throw new Error('Embedding GGUF must be a single file of at most 512 MiB');
  if (!chatTemplate&&!embeddingOnly) throw new Error('Instruct GGUF chat template is required for Phase 03');
  const stopTokens:string[]=[];
  if(tokenArrayPosition!==null){
    const ids=new Set(['eos','eot','eom'].map(name=>metadata.get('tokenizer.ggml.'+name+'_token_id')).filter((value):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0));
    const tokens=new Reader(header);tokens.position=tokenArrayPosition;
    if(tokens.u32()===8){const count=tokens.u64();for(let i=0;i<count;i++){const token=tokens.string(ids.has(i));if(ids.has(i)&&token&&token.length<=256&&!stopTokens.includes(token))stopTokens.push(token);}}
  }
  return {id:relativePath,relativePath,name:label(metadata.get('general.name'),relativePath.split('/').at(-1)??'GGUF'),architecture,quantization:quant,sizeBytes:size,parameters,contextLength,layers,kvHeads,keyLength,valueLength,chatTemplate,...(embeddingOnly?{embeddingOnly:true}:{}),...(chatTemplate?{templateText:String(metadata.get('tokenizer.chat_template'))}:{}),stopTokens,sha256:null,...(shardInfo?{shard:shardInfo}:{})};
}

export async function inspectModel(workspace: Workspace, relativePath: string, hash = false, signal?: AbortSignal, shard?:ShardInspection): Promise<LocalModel> {
  if (!relativePath.startsWith('models/') || !relativePath.toLowerCase().endsWith('.gguf')) throw new Error('Select a GGUF inside the model directory');
  const target=workspace.resolve(relativePath); const before=fs.lstatSync(target);
  if(!before.isFile()||before.size<24||!Number.isSafeInteger(before.size)) throw new Error('Invalid GGUF model file');
  const handle=await fs.promises.open(target,'r');
  try {
    const header=Buffer.alloc(Math.min(before.size,MAX_HEADER)); const {bytesRead}=await handle.read(header,0,header.length,0);
    const result=parseGguf(header.subarray(0,bytesRead),before.size,relativePath,shard);
    if(hash) {
      const digest=createHash('sha256'); const buffer=Buffer.alloc(1024**2); let position=0;
      while(position<before.size) {signal?.throwIfAborted(); const {bytesRead:n}=await handle.read(buffer,0,Math.min(buffer.length,before.size-position),position); if(!n) throw new Error('GGUF changed during verification'); digest.update(buffer.subarray(0,n)); position+=n;}
      result.sha256=digest.digest('hex');
    }
    const after=await handle.stat(); const current=fs.lstatSync(workspace.resolve(relativePath));
    if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino||current.ino!==before.ino||current.size!==before.size||current.mtimeMs!==before.mtimeMs) throw new Error('GGUF changed during verification');
    return result;
  } finally {await handle.close();}
}

export async function discoverModels(workspace: Workspace): Promise<{ models: LocalModel[]; rejectedModels: {name:string;reason:string}[] }> {
  const models:LocalModel[]=[];const rejectedModels:{name:string;reason:string}[]=[];
  const root=workspace.resolve('models',true); if(!fs.existsSync(root))return {models,rejectedModels};
  // Scan the root and one nested directory, prioritizing the bounded managed model library.
  const candidates:string[]=[];
  const entries=fs.readdirSync(root,{withFileTypes:true}).filter(entry=>entry.name!=='.model-hub').sort((a,b)=>Number(b.name.startsWith('hub-'))-Number(a.name.startsWith('hub-')));
  for(const entry of entries.slice(0,256)) {
    if(entry.isDirectory()&&!entry.isSymbolicLink()) {try{for(const child of fs.readdirSync(workspace.resolve(`models/${entry.name}`),{withFileTypes:true}).slice(0,128)) if(child.name.toLowerCase().endsWith('.gguf'))candidates.push(`models/${entry.name}/${child.name}`);}catch{/* unsafe directory */}}
    else if(entry.name.toLowerCase().endsWith('.gguf'))candidates.push(`models/${entry.name}`);
    if(candidates.length>=MAX_MODELS)break;
  }
  for(const relative of candidates.slice(0,MAX_MODELS)) {try{models.push(await inspectModel(workspace,relative));}catch(error){rejectedModels.push({name:relative,reason:(error as Error).message.replaceAll(workspace.root,'<workspace>')});}}
  return {models,rejectedModels};
}
