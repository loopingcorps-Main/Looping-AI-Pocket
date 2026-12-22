import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {setImmediate as yieldEventLoop} from 'node:timers/promises';
import {CLEANUP_CATEGORIES,type CleanupCategory,type CleanupGroup,type CleanupPreview,type CleanupStatus} from '../contracts/privacy-cleanup.ts';
import type {Workspace} from './workspace.ts';

const MAX_ENTRIES=4096;
const MAX_DEPTH=24;
const MAX_FILE_BYTES=128*1024**2;
const MAX_CATEGORY_HASH_BYTES=512*1024**2;
const PLAN_LIFETIME=5*60_000;
const PROTECTED_PAYLOAD=/\.(?:gguf|ggml|safetensors|onnx|pdf|docx?|xlsx?|pptx?|pem|key|pfx|p12)$/i;
const ROOTS:Record<Exclude<CleanupCategory,'renderer-session'>,readonly string[]>={
  'engine-cache':['cache/llama','cache/ollama'],
  'engine-temp':['temp/llama','temp/ollama'],
  'technical-logs':['logs/diagnostics.jsonl','logs/ollama/server.log'],
  'crash-reports':['runtime/crash/completed']
};
interface Identity {device:bigint;inode:bigint;size:bigint;modified:bigint;changed:bigint}
interface Candidate {relative:string;identity:Identity;parents:Identity[];sha256:string}
interface StoredPlan {preview:CleanupPreview;files:Candidate[];expires:number}
export interface MemorySessionCleanup {
  cacheSize():Promise<number|null>;
  clear():Promise<void>;
}
const identify=(stat:fs.BigIntStats):Identity=>({device:stat.dev,inode:stat.ino,size:stat.size,modified:stat.mtimeNs,changed:stat.ctimeNs});
const same=(a:Identity,b:Identity)=>a.device===b.device&&a.inode===b.inode&&a.size===b.size&&a.modified===b.modified&&a.changed===b.changed;
// Directory sizes and modification dates can change as earlier approved files are removed.
const sameDirectory=(a:Identity,b:Identity)=>a.device===b.device&&a.inode===b.inode;
const initial=():CleanupStatus=>({state:'idle',totalFiles:0,processedFiles:0,removedFiles:0,removedBytes:0,skippedFiles:0,blockedAtPreview:0,session:'not-selected',sessionCacheBefore:null,sessionCacheAfter:null,issues:[],error:null});

export class PrivacyCleanupManager {
  private readonly workspace:Workspace;
  private readonly idle:()=>boolean;
  private readonly session?:MemorySessionCleanup;
  private plan:StoredPlan|null=null;
  private result=initial();
  private active:Promise<CleanupStatus>|null=null;
  private scanning:Promise<CleanupPreview>|null=null;
  private cancelRequested=false;
  private closed=false;
  constructor(workspace:Workspace,idle:()=>boolean,session?:MemorySessionCleanup){this.workspace=workspace;this.idle=idle;this.session=session;}
  private allowed(){if(this.workspace.deploymentProfile!=='personal')throw new Error('Institutional privacy cleanup is locked');if(this.closed)throw new Error('Privacy cleanup is closing');this.workspace.assertPresent();}
  isRunning():boolean{return this.active!==null;}
  status():CleanupStatus{this.allowed();return structuredClone(this.result);}
  private parents(relative:string):Identity[]{
    const parts=relative.split('/');parts.pop();
    return parts.map((_,index)=>{
      const stat=fs.lstatSync(this.workspace.resolve(parts.slice(0,index+1).join('/')),{bigint:true});
      if(!stat.isDirectory())throw new Error('Cleanup parent is no longer a directory');
      return identify(stat);
    });
  }
  private async fingerprint(relative:string,identity:Identity):Promise<string>{
    const handle=await fs.promises.open(this.workspace.resolve(relative),'r');
    try{
      const before=await handle.stat({bigint:true});
      if(!before.isFile()||before.nlink!==1n||!same(identify(before),identity))throw new Error('File changed before verification');
      const hash=createHash('sha256'),buffer=Buffer.alloc(Math.min(1024*1024,Number(identity.size)||1));
      let remaining=Number(identity.size);
      while(remaining>0){const result=await handle.read(buffer,0,Math.min(buffer.length,remaining),null);if(!result.bytesRead)throw new Error('File changed during verification');hash.update(buffer.subarray(0,result.bytesRead));remaining-=result.bytesRead;}
      const after=await handle.stat({bigint:true});
      if(after.nlink!==1n||!same(identify(after),identity))throw new Error('File changed during verification');
      return hash.digest('hex');
    }finally{await handle.close();}
  }
  private async scan(category:Exclude<CleanupCategory,'renderer-session'>):Promise<{group:CleanupGroup;candidates:Candidate[]}>{
    const group:CleanupGroup={id:category,files:0,bytes:0,blocked:0,paths:[],limited:false};
    const candidates:Candidate[]=[];
    let inspected=0,hashBytes=0;
    const walk=async(relative:string,depth:number):Promise<void>=>{
      this.allowed();
      if(++inspected>MAX_ENTRIES||depth>MAX_DEPTH){group.limited=true;return;}
      try{
        const target=this.workspace.resolve(relative,true);
        let stat:fs.BigIntStats;
        try{stat=fs.lstatSync(target,{bigint:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
        if(stat.isDirectory()&&category!=='technical-logs'){
          const dir=fs.opendirSync(target);
          try{for(let entry=dir.readSync();entry&&!group.limited;entry=dir.readSync())await walk(relative+'/'+entry.name,depth+1);}finally{dir.closeSync();}
          return;
        }
        if(!stat.isFile()||stat.nlink!==1n||stat.size>BigInt(Number.MAX_SAFE_INTEGER)){group.blocked++;return;}
        if(category==='crash-reports'&&!/\.dmp$/i.test(relative))return;
        if(PROTECTED_PAYLOAD.test(relative)||/(?:^|\/)(?:id_ed25519|id_rsa|pocket\.manifest\.json)$/i.test(relative)){group.blocked++;return;}
        if(stat.size>BigInt(MAX_FILE_BYTES)||hashBytes+Number(stat.size)>MAX_CATEGORY_HASH_BYTES){group.blocked++;return;}
        const identity=identify(stat),parents=this.parents(relative);
        hashBytes+=Number(stat.size);const sha256=await this.fingerprint(relative,identity);
        candidates.push({relative,identity,parents,sha256});group.files++;group.bytes=(group.bytes??0)+Number(stat.size);
        if(group.paths.length<100)group.paths.push(relative);
      }catch{group.blocked++;}
    };
    for(const root of ROOTS[category]){if(group.limited)break;await walk(root,0);}
    // A bounded scan must either enumerate the selected category completely or exclude it.
    if(group.limited){group.blocked+=candidates.length;group.files=0;group.bytes=0;group.paths=[];return {group,candidates:[]};}
    return {group,candidates};
  }
  async preview(categories:unknown):Promise<CleanupPreview>{
    this.allowed();if(this.active||this.scanning)throw new Error('Privacy cleanup inspection or execution is running');
    this.plan=null;
    if(!Array.isArray(categories)||!categories.length||categories.length>CLEANUP_CATEGORIES.length||new Set(categories).size!==categories.length||categories.some(category=>!CLEANUP_CATEGORIES.includes(category as CleanupCategory)))throw new Error('Invalid cleanup categories');
    const scanning=this.prepare(categories as CleanupCategory[]);this.scanning=scanning;
    try{return await scanning;}finally{this.scanning=null;}
  }
  private async prepare(categories:CleanupCategory[]):Promise<CleanupPreview>{
    const groups:CleanupGroup[]=[],files:Candidate[]=[];
    for(const category of categories){
      if(category==='renderer-session'){
        if(!this.session)throw new Error('Renderer session cleanup is unavailable');
        const bytes=await this.session.cacheSize();groups.push({id:category,files:0,bytes,blocked:0,paths:[],limited:false});
      }else{const scanned=await this.scan(category);groups.push(scanned.group);files.push(...scanned.candidates);}
    }
    this.allowed();if(this.active)throw new Error('Privacy cleanup is running');
    const expires=Date.now()+PLAN_LIFETIME;
    const preview:CleanupPreview={id:randomUUID(),expiresAt:new Date(expires).toISOString(),groups,files:files.length,bytes:files.reduce((sum,file)=>sum+Number(file.identity.size),0),blocked:groups.reduce((sum,group)=>sum+group.blocked,0),session:categories.includes('renderer-session')};
    this.plan={preview,files,expires};return structuredClone(preview);
  }
  approvalPreview(id:unknown):CleanupPreview{
    this.allowed();if(this.active||!this.idle())throw new Error('Pause active tasks and unload the local model before cleaning');
    if(!this.plan||id!==this.plan.preview.id||Date.now()>this.plan.expires)throw new Error('Cleanup preview expired or changed; inspect again');
    return structuredClone(this.plan.preview);
  }
  async execute(id:unknown):Promise<CleanupStatus>{
    this.approvalPreview(id);
    const plan=this.plan!;this.plan=null;this.cancelRequested=false;
    this.result={...initial(),state:'running',totalFiles:plan.files.length,blockedAtPreview:plan.preview.blocked,session:plan.preview.session?'pending':'not-selected',sessionCacheBefore:plan.preview.groups.find(group=>group.id==='renderer-session')?.bytes??null};
    const work=this.clean(plan);this.active=work;
    try{return await work;}finally{this.active=null;}
  }
  private issue(relative:string,reason:string){if(this.result.issues.length<100)this.result.issues.push({path:relative,reason});}
  private async clean(plan:StoredPlan):Promise<CleanupStatus>{
    // Yield before starting so the caller can observe the active operation and cancel it.
    await yieldEventLoop();
    try{
      for(const candidate of plan.files){
        if(this.cancelRequested)break;
        this.workspace.assertPresent();if(!this.idle())throw new Error('A new task became active during cleanup');
        try{
          if(await this.fingerprint(candidate.relative,candidate.identity)!==candidate.sha256)throw new Error('File content changed after preview');
          if(this.cancelRequested)break;
          if(!this.idle())throw new Error('A new task became active during cleanup');
          const path=this.workspace.resolve(candidate.relative),stat=fs.lstatSync(path,{bigint:true});const parents=this.parents(candidate.relative);
          if(!stat.isFile()||stat.nlink!==1n||!same(identify(stat),candidate.identity)||parents.length!==candidate.parents.length||parents.some((parent,index)=>!sameDirectory(parent,candidate.parents[index])))throw new Error('File or parent changed after preview');
          fs.unlinkSync(path);this.result.removedFiles++;this.result.removedBytes+=Number(candidate.identity.size);
        }catch(error){this.result.skippedFiles++;this.issue(candidate.relative,(error as NodeJS.ErrnoException).code??'Changed, inaccessible or unsafe');}
        this.result.processedFiles++;
        if(this.result.processedFiles%16===0)await yieldEventLoop();
      }
      if(plan.preview.session&&!this.cancelRequested){
        this.workspace.assertPresent();if(!this.idle())throw new Error('A new task became active during cleanup');
        try{await this.session!.clear();this.result.sessionCacheAfter=await this.session!.cacheSize();this.result.session='cleared';}
        catch{this.result.session='failed';this.issue('renderer-session','Session cleanup failed');}
      }
      this.result.state=this.cancelRequested?'cancelled':this.result.skippedFiles||this.result.blockedAtPreview||this.result.session==='failed'?'partial':'complete';
    }catch(error){this.result.state='failed';this.result.error=error instanceof Error?error.message:'Cleanup failed';}
    return structuredClone(this.result);
  }
  async cancel():Promise<CleanupStatus>{this.allowed();this.cancelRequested=true;return this.active?await this.active:structuredClone(this.result);}
  async shutdown():Promise<void>{this.closed=true;this.plan=null;this.cancelRequested=true;if(this.scanning)await this.scanning.catch(()=>{});if(this.active)await this.active;}
}
