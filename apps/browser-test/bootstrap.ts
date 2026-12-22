import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Workspace} from '../../packages/domain/workspace';
import {UpdateSlots,APPROVED_RELEASE_PUBLIC_KEY} from '../../packages/domain/update-manager';
import {ManagedUpdateSupervisor,type ManagedLaunch,type ManagedProcess} from '../../packages/domain/update-supervisor';
import {desktopPortableEnvironment} from '../../packages/domain/portable-environment';
import {macRuntimeMount} from '../../packages/domain/ollama-portable';
import {MAC_NODE_SHA256} from '../../packages/contracts/pinned-mac-runtime';

const root=process.argv[2];if(!root||!path.isAbsolute(root)||!process.argv.includes('--owner-approved-personal-test'))throw new Error('Approved Personal USB required');
const ws=new Workspace(root);if(ws.deploymentProfile!=='personal'||!ws.integrity())throw new Error('Invalid portable Personal workspace');
const mac=process.platform==='darwin',node=mac?path.join(macRuntimeMount(ws),'node','bin','node'):ws.resolve('runtime/node-win-x64/node.exe');
const normalize=(filename:string)=>mac?path.resolve(filename):path.resolve(filename).toLowerCase();
if(normalize(process.execPath)!==normalize(node))throw new Error('Use the verified portable Node runtime');
const target={platform:mac?'darwin-browser':'win32-browser',arch:process.arch,profile:'personal' as const,dataSchema:1 as const};
const slots=new UpdateSlots(ws,target,APPROVED_RELEASE_PUBLIC_KEY);
ws.createDirectory('runtime/browser-test');const lockPath=ws.resolve('runtime/browser-test/session.lock',true);
const lock=fs.openSync(lockPath,'wx',0o600);fs.writeFileSync(lock,String(process.pid));fs.closeSync(lock);
function spawnBrowser(launch:ManagedLaunch):ManagedProcess{
  const environment=desktopPortableEnvironment(ws,process.env);environment.POCKET_MANAGED_CHILD='1';environment.POCKET_MANAGED_RUN_ID=launch.runId;environment.POCKET_MANAGED_SLOT_ID=launch.slot.id;environment.POCKET_MANAGED_VERSION=launch.slot.version;
  const child=spawn(node,[ws.resolve(launch.slot.entrypoint),root,'--owner-approved-personal-test'],{cwd:root,env:environment,windowsHide:true,shell:false,stdio:['ignore','inherit','inherit','ipc']});
  let live=true;const closed=new Promise<{code:number|null;signal:string|null}>(resolve=>child.once('close',(code,signal)=>{live=false;resolve({code,signal});}));child.on('error',error=>console.error('Managed browser startup:',error.message));
  if(!child.pid)throw new Error('Verified browser child could not start');
  return {pid:child.pid,alive:()=>live,closed,stop:async()=>{if(live&&child.connected)child.send({shutdown:true});let timer:ReturnType<typeof setTimeout>|undefined;await Promise.race([closed,new Promise(resolve=>timer=setTimeout(resolve,10000))]);if(timer)clearTimeout(timer);if(live){child.kill();await closed;}}};
}
const supervisor=new ManagedUpdateSupervisor(ws,slots,spawnBrowser,180000);
function release(){try{if(fs.readFileSync(ws.resolve('runtime/browser-test/session.lock'),'utf8')===String(process.pid))fs.unlinkSync(lockPath);}catch{}}
async function run(){try{
  const hash=createHash('sha256');for await(const bytes of fs.createReadStream(node))hash.update(bytes);
  const expected=mac?MAC_NODE_SHA256[process.arch as 'arm64'|'x64']:'48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e';
  if(hash.digest('hex')!==expected)throw new Error('Portable Node binary integrity mismatch');
  process.exitCode=await supervisor.run();
}catch(error){console.error(error instanceof Error?error.message:error);await supervisor.shutdown().catch(()=>{});process.exitCode=1;}finally{release();}}
process.on('SIGINT',()=>void supervisor.shutdown());process.on('SIGTERM',()=>void supervisor.shutdown());void run();
