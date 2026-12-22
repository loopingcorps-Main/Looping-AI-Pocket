import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Workspace} from './workspace.ts';
import type {VerifiedSlot,UpdateTarget} from './update-package.ts';
import {verifySlot} from './update-package.ts';
import type {InstallationState,UpdateSlots} from './update-manager.ts';
import {sleep,spawnOwnedProcess,stopOwnedProcess} from './engine-process.ts';
import {desktopPortableEnvironment} from './portable-environment.ts';

export const MANAGED_RESTART_EXIT=82;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIRECTORY='updates/handshake';
export interface ManagedLaunch {slot:VerifiedSlot;runId:string}
export interface ManagedProcess {pid:number;alive():boolean;closed:Promise<{code:number|null;signal:string|null}>;stop():Promise<void>}
export type ManagedSpawner=(launch:ManagedLaunch)=>ManagedProcess;
export interface HealthReceipt {schemaVersion:1;workspaceId:string;runId:string;slotId:string;version:string;pid:number}

function receiptPath(runId:string,suffix:'health'|'ack'):string{
  if(!UUID.test(runId))throw new Error('Invalid managed run identity');return DIRECTORY+'/'+runId+'.'+suffix+'.json';
}
function boundedRead(workspace:Workspace,relative:string):unknown|null{
  const target=workspace.resolve(relative,true);if(!fs.existsSync(target))return null;
  const stat=fs.lstatSync(workspace.resolve(relative));if(!stat.isFile()||stat.size>4096)throw new Error('Invalid managed handshake record');
  return JSON.parse(fs.readFileSync(target,'utf8'));
}
function expectedReceipt(workspace:Workspace,launch:ManagedLaunch,pid:number):HealthReceipt{
  return {schemaVersion:1,workspaceId:workspace.id,runId:launch.runId,slotId:launch.slot.id,version:launch.slot.version,pid};
}
function matches(value:unknown,expected:HealthReceipt):boolean{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const fields=value as Record<string,unknown>;return Object.keys(fields).length===Object.keys(expected).length&&Object.entries(expected).every(([key,item])=>fields[key]===item);
}
export function publishManagedHealth(workspace:Workspace,launch:ManagedLaunch,pid:number):void{
  workspace.createDirectory(DIRECTORY);workspace.atomicWrite(receiptPath(launch.runId,'health'),JSON.stringify(expectedReceipt(workspace,launch,pid)));
}
export async function awaitManagedAcknowledgement(workspace:Workspace,launch:ManagedLaunch,pid:number,timeout=120000):Promise<void>{
  const deadline=Date.now()+timeout,expected=expectedReceipt(workspace,launch,pid);
  while(Date.now()<deadline){const ack=boundedRead(workspace,receiptPath(launch.runId,'ack'));if(ack!==null){if(!matches(ack,expected))throw new Error('Managed restart acknowledgement mismatch');return;}await sleep(100);}
  throw new Error('Managed restart acknowledgement timed out');
}
export function managedChildLaunch(workspace:Workspace,target:UpdateTarget,key:string|null,version:string,executable:string,environment:NodeJS.ProcessEnv):ManagedLaunch|null{
  if(environment.POCKET_MANAGED_CHILD!=='1')return null;
  if(target.profile!=='personal'||!(['win32','win32-browser'].includes(target.platform)&&target.arch==='x64'||target.platform==='darwin-browser'&&['arm64','x64'].includes(target.arch)))throw new Error('Managed Personal restart is unavailable on this target');
  const runId=environment.POCKET_MANAGED_RUN_ID,slotId=environment.POCKET_MANAGED_SLOT_ID;
  if(!runId||!slotId||!UUID.test(runId)||!UUID.test(slotId)||environment.POCKET_MANAGED_VERSION!==version)throw new Error('Invalid managed child identity');
  const slot=verifySlot(workspace,slotId,key,target),expected=workspace.resolve(slot.entrypoint);
  const normalize=(value:string)=>process.platform==='win32'?path.resolve(value).toLowerCase():path.resolve(value);
  if(slot.version!==version||normalize(executable)!==normalize(expected))throw new Error('Managed child does not match the verified application slot');
  return {runId,slot};
}
export function spawnManagedApplication(workspace:Workspace,launch:ManagedLaunch):ManagedProcess{
  const executable=workspace.resolve(launch.slot.entrypoint),env=desktopPortableEnvironment(workspace,process.env);
  delete env.POCKET_MANAGED_BOOTSTRAP;
  env.POCKET_MANAGED_CHILD='1';env.POCKET_MANAGED_RUN_ID=launch.runId;env.POCKET_MANAGED_SLOT_ID=launch.slot.id;env.POCKET_MANAGED_VERSION=launch.slot.version;
  // The owner explicitly approved the official local-only Ollama runtime for Personal development.
  if(workspace.deploymentProfile==='personal')env.POCKET_OLLAMA_PERSONAL_TEST='1';else delete env.POCKET_OLLAMA_PERSONAL_TEST;
  const args=['--user-data-dir='+workspace.resolve('runtime/profile'),'--disk-cache-dir='+workspace.resolve('cache/chromium'),'--disable-background-networking','--disable-http-cache','--disable-component-update'];
  let resolveExit!:(value:{code:number|null;signal:string|null})=>void;
  const closed=new Promise<{code:number|null;signal:string|null}>(resolve=>{resolveExit=resolve;});
  const record=spawnOwnedProcess(executable,args,workspace.root,env,(_record,code,signal)=>resolveExit({code,signal}));
  if(!record.child.pid)throw new Error('Managed application process could not start');
  return {pid:record.child.pid,alive:()=>!record.done,closed,stop:()=>stopOwnedProcess(record)};
}

export class ManagedUpdateSupervisor {
  private readonly workspace:Workspace;
  private readonly slots:UpdateSlots;
  private readonly spawn:ManagedSpawner;
  private readonly timeout:number;
  private child:ManagedProcess|null=null;
  constructor(workspace:Workspace,slots:UpdateSlots,spawn:ManagedSpawner,timeout=120000){this.workspace=workspace;this.slots=slots;this.spawn=spawn;this.timeout=timeout;}
  private result(state:string,version:string,detail:string){
    this.workspace.atomicWrite(this.slots.recordPath('last-result.json'),JSON.stringify({schemaVersion:1,state,version,detail,at:new Date().toISOString()}));
  }
  private async ready(launch:ManagedLaunch,child:ManagedProcess):Promise<void>{
    const deadline=Date.now()+this.timeout,expected=expectedReceipt(this.workspace,launch,child.pid);
    while(Date.now()<deadline){
      if(!child.alive())throw new Error('Application exited before health validation');
      const value=boundedRead(this.workspace,receiptPath(launch.runId,'health'));
      if(value!==null){if(!matches(value,expected))throw new Error('Application health receipt did not match the owned process');return;}
      await sleep(100);
    }
    throw new Error('Application health validation timed out');
  }
  private removeHandshake(runId:string){
    for(const kind of ['health','ack'] as const)try{const file=this.workspace.resolve(receiptPath(runId,kind),true);if(fs.existsSync(file))fs.unlinkSync(this.workspace.resolve(receiptPath(runId,kind)));}catch{/* preserve evidence on storage failure */}
  }
  async run(requiredStagedId?:string):Promise<number>{
    const recovered=this.slots.recoverForLaunch();let slot=recovered.slot;
    let trial:{runId:string;state:InstallationState;previous:VerifiedSlot;kind:'install'|'restore'}|null=null;
    let recovery=recovered.recovery;
    if(requiredStagedId){
      const runId=randomUUID();this.slots.queueChange(requiredStagedId,'install',runId);
      const pending=this.slots.pendingForRun(runId);if(!pending)throw new Error('Required verified update is unavailable');
      trial={runId,state:pending.state,previous:pending.previous,kind:pending.kind};slot=pending.candidate;
    }
    this.workspace.createDirectory(DIRECTORY);
    for(let transitions=0;transitions<8;transitions++){
      const launch={slot,runId:randomUUID()};let child:ManagedProcess|null=null;
      try{
        child=this.child=this.spawn(launch);await this.ready(launch,child);
        if(trial){this.slots.commitQueued(trial.runId,slot.id);this.result(trial.kind==='restore'?'restored':'installed',slot.version,'Owned application health verified');}
        else if(recovery){this.result('recovered',slot.version,recovery);recovery=null;}
        this.workspace.atomicWrite(receiptPath(launch.runId,'ack'),JSON.stringify(expectedReceipt(this.workspace,launch,child.pid)));
      }catch(error){
        if(child)await child.stop();this.child=null;this.removeHandshake(launch.runId);
        if(!trial)throw error;
        this.slots.restoreStable(trial.state);this.result('rolled-back',trial.previous.version,'Candidate startup failed: '+(error instanceof Error?error.message:'Unknown error'));slot=trial.previous;trial=null;continue;
      }
      // Acknowledged process is now the only interactive application. Wait for its clean exit.
      trial=null;
      const exit=await child!.closed;this.child=null;this.removeHandshake(launch.runId);
      if(exit.code!==MANAGED_RESTART_EXIT){this.slots.clearPendingForRun(launch.runId);return exit.code??1;}
      const pending=this.slots.pendingForRun(launch.runId);
      if(!pending)throw new Error('Application requested restart without a matching verified update');
      trial={runId:launch.runId,state:pending.state,previous:pending.previous,kind:pending.kind};slot=pending.candidate;
    }
    throw new Error('Managed restart limit reached; reopen the portable launcher');
  }
  async shutdown():Promise<void>{if(this.child)await this.child.stop();}
}
