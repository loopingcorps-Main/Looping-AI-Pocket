import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import type {Workspace} from './workspace.ts';
import type {BackendId} from '../contracts/hardware.ts';
import type {RuntimeCandidate} from '../contracts/inference.ts';
import {OLLAMA_PORTABLE_PIN as pin,PINNED_OLLAMA_FILES} from '../contracts/pinned-ollama.ts';
import {MAC_OLLAMA_FILES} from '../contracts/pinned-mac-runtime.ts';
import type {OllamaSupervisor} from './ollama-engine.ts';
import {PersonalDevelopmentOllamaTransport} from './ollama-transport.ts';
import {spawnOwnedProcess,stopOwnedProcess,awaitOwnedReadiness} from './engine-process.ts';
import type {OwnedProcess} from './engine-process.ts';
export const CPU_RUNTIME_DIRECTORY='engines/ollama/win32-x64-cpu';
export function cpuRuntimeFiles(files:Readonly<Record<string,string>>){return Object.fromEntries(Object.entries(files).filter(([name])=>!/^lib\/ollama\/(?:cuda_v12|cuda_v13|vulkan)\//.test(name)));}

export function macRuntimeMount(workspace:Workspace):string{
  if(process.platform!=='darwin'||!['arm64','x64'].includes(process.arch))throw new Error('Unsupported Mac architecture');
  const mount=path.join(workspace.root,'runtime','mac-mount-'+process.arch);
  workspace.assertPresent();const stat=fs.lstatSync(mount);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(mount)!==mount||stat.dev===fs.statSync(workspace.root).dev)throw new Error('Verified Mac runtime disk image is not mounted');
  return mount;
}
async function verifyMacOllama(workspace:Workspace,signal:AbortSignal){
  const directory=path.join(macRuntimeMount(workspace),'ollama');
  if(fs.lstatSync(directory).isSymbolicLink()||fs.realpathSync(directory)!==directory)throw new Error('Mac runtime directory rejected');
  const seen=new Set<string>();
  async function visit(folder:string,relative=''){
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      signal.throwIfAborted();const name=relative?relative+'/'+entry.name:entry.name,absolute=path.join(folder,entry.name),pinEntry=MAC_OLLAMA_FILES[name];
      if(entry.isDirectory()&&!entry.isSymbolicLink()){await visit(absolute,name);continue;}
      if(!pinEntry)throw new Error('Unapproved Mac runtime file: '+name);
      if('link' in pinEntry){if(!entry.isSymbolicLink()||fs.readlinkSync(absolute)!==pinEntry.link||!fs.realpathSync(absolute).startsWith(directory+path.sep))throw new Error('Mac runtime link mismatch: '+name);}
      else{const before=fs.lstatSync(absolute);if(!entry.isFile()||before.nlink!==1||before.size!==pinEntry.size)throw new Error('Mac runtime file mismatch: '+name);const hash=createHash('sha256');for await(const bytes of fs.createReadStream(absolute,{signal}))hash.update(bytes);const after=fs.lstatSync(absolute);if(hash.digest('hex')!==pinEntry.sha256||before.ino!==after.ino||before.mtimeMs!==after.mtimeMs)throw new Error('Mac runtime digest mismatch: '+name);}
      seen.add(name);
    }
  }
  await visit(directory);
  // AppleDouble metadata may be consumed by the native tar extractor; executable
  // and library bytes and all symbolic links must still match the upstream archive.
  if(Object.keys(MAC_OLLAMA_FILES).some(name=>!path.posix.basename(name).startsWith('._')&&!seen.has(name)))throw new Error('Incomplete Mac runtime inventory');
  return {directory,executable:path.join(directory,'ollama')};
}
export function portableOllamaCandidates(workspace:Workspace,ownerApproved:boolean):RuntimeCandidate[]{
  if(!ownerApproved||workspace.deploymentProfile!=='personal')return [];
  if(process.platform==='darwin'&&['arm64','x64'].includes(process.arch)){
    const relativeExecutable='runtime/mac-mount-'+process.arch+'/ollama/ollama';let installed=false;
    try{installed=fs.lstatSync(path.join(macRuntimeMount(workspace),'ollama','ollama')).isFile();}catch{}
    return [{backend:'CPU',version:pin.version,relativeExecutable,installed,verified:false}];
  }
  if(process.platform!=='win32'||process.arch!=='x64')return [];
  const relativeExecutable=pin.directory+'/'+pin.executable;
  let installed=false;
  try{installed=Boolean(PINNED_OLLAMA_FILES)&&fs.lstatSync(workspace.resolve(relativeExecutable)).isFile();}catch{/* unavailable */}
  let cpuInstalled=false;try{cpuInstalled=fs.lstatSync(workspace.resolve(CPU_RUNTIME_DIRECTORY+'/'+pin.executable)).isFile();}catch{}
  return (['CPU','CUDA'] as const).map(backend=>({backend,version:pin.version,relativeExecutable:backend==='CPU'&&cpuInstalled?CPU_RUNTIME_DIRECTORY+'/'+pin.executable:relativeExecutable,installed:backend==='CPU'?(cpuInstalled||installed):installed,verified:false}));
}
export async function verifyPortableOllama(workspace:Workspace,signal:AbortSignal,backend?:BackendId):Promise<{directory:string;executable:string}>{
  signal.throwIfAborted();
  if(process.platform==='darwin')return verifyMacOllama(workspace,signal);
  if(process.platform!=='win32'||process.arch!=='x64'||!PINNED_OLLAMA_FILES)throw new Error('Official portable Ollama archive has not been verified and staged');
  // A separately staged CPU-only subset contains no accelerator DLLs at all.
  // Hash each file in the actual selected runtime; never skip a file that may execute.
  const cpuOnly=backend==='CPU'&&fs.existsSync(workspace.resolve(CPU_RUNTIME_DIRECTORY,true));
  const relativeDirectory=cpuOnly?CPU_RUNTIME_DIRECTORY:pin.directory;
  const files:Readonly<Record<string,string>>=cpuOnly?cpuRuntimeFiles(PINNED_OLLAMA_FILES):PINNED_OLLAMA_FILES;
  if(!fs.existsSync(workspace.resolve(relativeDirectory,true)))throw new Error('Missing portable Ollama runtime: '+relativeDirectory);
  const directory=workspace.resolve(relativeDirectory);
  const seen=new Set<string>();
  function inventory(relative:string){
    for(const entry of fs.readdirSync(workspace.resolve(relativeDirectory+(relative?'/'+relative:'')),{withFileTypes:true})){
      const child=(relative?relative+'/':'')+entry.name;
      workspace.resolve(relativeDirectory+'/'+child);
      if(entry.isDirectory()&&!entry.isSymbolicLink())inventory(child);
      else if(entry.isFile()&&Object.hasOwn(files,child))seen.add(child);
      else throw new Error('Unexpected Ollama runtime entry: '+child);
    }
  }
  inventory('');
  if(seen.size!==Object.keys(files).length||!seen.has(pin.executable))throw new Error('Incomplete Ollama runtime inventory');
  for(const [relative,expected] of Object.entries(files)){
    const target=workspace.resolve(relativeDirectory+'/'+relative),before=fs.statSync(target),hash=createHash('sha256');
    for await(const bytes of fs.createReadStream(target,{signal}))hash.update(bytes);
    const after=fs.statSync(workspace.resolve(relativeDirectory+'/'+relative));
    if(hash.digest('hex')!==expected||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new Error('Ollama runtime digest mismatch: '+relative);
  }
  return {directory,executable:workspace.resolve(relativeDirectory+'/'+pin.executable)};
}
export async function allocateLoopbackPort():Promise<number>{
  const server=net.createServer();
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Unable to allocate local port');
  const port=address.port;await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}
export function portableOllamaEnvironment(workspace:Workspace,directory:string,port:number,backend:BackendId):NodeJS.ProcessEnv{
  if(workspace.deploymentProfile!=='personal'||!['CPU','CUDA'].includes(backend)||!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid approved development server configuration');
  for(const item of ['runtime/ollama/profile','models/ollama-store','cache/ollama','cache/ollama/cuda','temp/ollama','logs/ollama'])workspace.createDirectory(item);
  const home=workspace.resolve('runtime/ollama/profile'),temp=workspace.resolve('temp/ollama'),system=process.env.SystemRoot;
  const env:NodeJS.ProcessEnv={
    HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp,TMPDIR:temp,XDG_CACHE_HOME:workspace.resolve('cache/ollama'),XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_STATE_HOME:home,CUDA_CACHE_PATH:workspace.resolve('cache/ollama/cuda'),
    OLLAMA_MODELS:workspace.resolve('models/ollama-store'),OLLAMA_HOST:'127.0.0.1:'+port,OLLAMA_NO_CLOUD:'1',OLLAMA_CREATE_REMOTE:'false',OLLAMA_NOHISTORY:'true',
    OLLAMA_DEBUG_LOG_REQUESTS:'false',OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_MAX_QUEUE:'4',OLLAMA_KEEP_ALIVE:'5m',OLLAMA_VULKAN:'false',OLLAMA_NOPRUNE:'true',
    PATH:directory
  };
  if(system){env.SystemRoot=system;env.WINDIR=system;env.PATH=directory+path.delimiter+path.join(system,'System32');}
  if(process.platform==='darwin')env.PATH=directory+path.delimiter+'/usr/bin'+path.delimiter+'/bin';
  if(backend==='CPU'){if(process.platform==='win32')env.OLLAMA_LLM_LIBRARY='cpu';env.CUDA_VISIBLE_DEVICES='-1';env.HIP_VISIBLE_DEVICES='-1';env.ROCR_VISIBLE_DEVICES='-1';}
  return env;
}
export function ownedOllamaReady(log:string,port:number):boolean{
  return log.includes('Listening on 127.0.0.1:'+port+' (version '+pin.version+')')&&(/OLLAMA_NO_CLOUD:true/i.test(log)||/cloud disabled:\s*true/i.test(log));
}
export function redactPortableOllamaLog(log:string,root:string):string{
  return log.replaceAll(root.replaceAll('\\','\\\\'),'<workspace>').replaceAll(root,'<workspace>')
    .replace(/ssh-ed25519 [A-Za-z0-9+/=]+/g,'[local public key redacted]');
}
export class PortableOllamaSupervisor implements OllamaSupervisor{
  readonly accessMode='personal-loopback' as const;
  private readonly workspace:Workspace;
  private readonly approved:boolean;
  private record:OwnedProcess|null=null;
  private readonly verified=new Set<BackendId>();
  constructor(workspace:Workspace,ownerApproved:boolean){this.workspace=workspace;this.approved=ownerApproved;}
  candidates():RuntimeCandidate[]{return portableOllamaCandidates(this.workspace,this.approved).map(item=>({...item,verified:item.installed&&this.verified.has(item.backend)}));}
  isAlive():boolean{return Boolean(this.record&&!this.record.done);}
  observedOffloadedLayers():number|null{
    const matches=[...(this.record?.log??'').matchAll(/offloaded\s+(\d+)\s*\/\s*(\d+)\s+layers\s+to\s+GPU/gi)];
    const match=matches.at(-1);if(!match)return null;
    const count=Number(match[1]),total=Number(match[2]);return count>=0&&count<=total?count:null;
  }
  async start(signal:AbortSignal,backend:BackendId='CPU'):Promise<{transport:PersonalDevelopmentOllamaTransport;pid:number}>{
    if(!this.approved||this.workspace.deploymentProfile!=='personal'||this.record)throw new Error('Portable Ollama Personal development approval and idle supervisor required');
    const runtime=await verifyPortableOllama(this.workspace,signal,backend);this.verified.add(backend);
    const port=await allocateLoopbackPort();signal.throwIfAborted();
    const environment=portableOllamaEnvironment(this.workspace,runtime.directory,port,backend);
    this.workspace.resolve('logs/ollama/server.log',true);
    const record=spawnOwnedProcess(runtime.executable,['serve'],runtime.directory,environment,(closed,code,termination)=>{
      // Avoid persisting raw runner output, which may contain a prompt, path or document fragment.
      try{
        const outcome={version:pin.version,backend,exit:code,signal:termination,stopping:closed.stopping};
        this.workspace.atomicWrite('logs/ollama/server.log',JSON.stringify(outcome)+'\n');
      }catch{/* disconnected drive: never fall back to the host */}
    });
    this.record=record;
    const transport=new PersonalDevelopmentOllamaTransport(port,this.approved);
    try{
      await awaitOwnedReadiness(record,60000,signal,async()=>{
        if(!ownedOllamaReady(record.log,port))return false;
        try{await transport.verifyServer(pin.version,AbortSignal.any([signal,AbortSignal.timeout(1500)]));return true;}catch{return false;}
      });
      if(!record.child.pid)throw new Error('Owned server PID unavailable');
      return {transport,pid:record.child.pid};
    }catch(error){await this.stop();throw error;}
  }
  async stop():Promise<void>{
    const record=this.record;if(!record)return;
    record.stopping=true;
    if(!record.done&&record.child.pid&&process.platform==='win32'&&process.env.SystemRoot){
      // Target only the still-owned foreground process and its runner descendants.
      const executable=path.join(process.env.SystemRoot,'System32','taskkill.exe');
      const pid=record.child.pid;
      const child=spawn(executable,['/PID',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore',shell:false});
      await new Promise<void>(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},4000);child.once('error',()=>{clearTimeout(timer);resolve();});child.once('close',()=>{clearTimeout(timer);resolve();});});
    }
    await stopOwnedProcess(record);this.record=null;
  }
}
