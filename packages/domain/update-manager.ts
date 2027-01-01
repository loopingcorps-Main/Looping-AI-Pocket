import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {UPDATE_REPOSITORY} from '../contracts/updates.ts';
import {PERSONAL_UPDATE_PUBLIC_KEY} from '../contracts/personal-update-trust.ts';
import type {UpdateCandidate,UpdateStatus} from '../contracts/updates.ts';
import {Workspace} from './workspace.ts';
import {institutionalAvailability} from './institutional-policy.ts';
import type {InstitutionalContext} from './institutional-policy.ts';
import {compareVersions,parseVersion,stageUpdatePackage,verifySlot,MAX_UPDATE_BYTES,supportsUpdateTarget,updateRecordPath} from './update-package.ts';
import type {UpdateTarget,VerifiedSlot} from './update-package.ts';

// Supplied only in an owner-approved build after a separate authenticated key enrollment.
// Workspace config, GitHub metadata and renderer IPC cannot establish trust.
export const APPROVED_RELEASE_PUBLIC_KEY:string|null=PERSONAL_UPDATE_PUBLIC_KEY;
const RELEASE_API='https://api.github.com/repos/'+UPDATE_REPOSITORY+'/releases';
const MAX_PACKAGE=MAX_UPDATE_BYTES+1024**2+128;
const HEADER={'User-Agent':'Looping-AI-Pocket-Update-Manager','Accept':'application/vnd.github+json'};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function chooseCandidate(data:unknown,current:string,target:UpdateTarget):UpdateCandidate|null{
  if(!Array.isArray(data))throw new Error('Invalid GitHub release response');
  if(!supportsUpdateTarget(target))return null;
  let best:UpdateCandidate|null=null;
  for(const release of data){
    if(!release||typeof release!=='object'||release.draft!==false||release.prerelease!==false||typeof release.tag_name!=='string'||!Array.isArray(release.assets))continue;
    const version=release.tag_name.replace(/^v/,'');
    try{parseVersion(version);}catch{continue;}
    if(compareVersions(version,current)<=0||(best&&compareVersions(version,best.version)<=0))continue;
    const name='Looping-AI-Pocket-'+version+'-'+target.platform+'-'+target.arch+'-'+target.profile+'.pocket-update';
    const url='https://github.com/'+UPDATE_REPOSITORY+'/releases/download/'+release.tag_name+'/'+name;
    const asset=release.assets.find((item:unknown)=>{
      if(!item||typeof item!=='object')return false;
      const a=item as Record<string,unknown>;
      return a.name===name&&a.state==='uploaded'&&a.browser_download_url===url&&typeof a.size==='number'&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=MAX_PACKAGE&&typeof a.digest==='string'&&/^sha256:[a-f0-9]{64}$/.test(a.digest);
    });
    if(asset)best={version,tag:release.tag_name,name,size:asset.size,sha256:asset.digest.slice(7),releaseNotes:typeof release.body==='string'?release.body.slice(0,16000):'',url};
  }
  return best;
}
export interface ReleaseTransport {
  releases(signal:AbortSignal):Promise<unknown>;
  asset(candidate:UpdateCandidate,signal:AbortSignal):Promise<AsyncIterable<Uint8Array>>;
}
async function readBounded(response:Response,limit:number):Promise<Buffer>{
  if(!response.body)throw new Error('Missing release response');
  const stream=response.body.getReader(),chunks:Buffer[]=[];let size=0;
  try{
    for(;;){const next=await stream.read();if(next.done)break;size+=next.value.byteLength;if(size>limit)throw new Error('Release response exceeds limit');chunks.push(Buffer.from(next.value));}
    return Buffer.concat(chunks,size);
  }finally{await stream.cancel().catch(()=>{});stream.releaseLock();}
}
export class GitHubReleaseTransport implements ReleaseTransport {
  private readonly request:typeof fetch;
  readonly onlineCapable:boolean;
  constructor(request?:typeof fetch){this.onlineCapable=typeof request==='function';this.request=request??(async()=>{throw new Error('Offline / Hors ligne');});}
  async releases(signal:AbortSignal):Promise<unknown>{
    const releases:unknown[]=[];
    for(let page=1;page<=5;page++){
      const response=await this.request(RELEASE_API+'?per_page=100&page='+page,{headers:HEADER,redirect:'error',signal,credentials:'omit'});
      if(!response.ok)throw new Error('GitHub update check failed (HTTP '+response.status+')');
      const data=JSON.parse((await readBounded(response,4*1024**2)).toString('utf8'));
      if(!Array.isArray(data)||data.length>100)throw new Error('Invalid GitHub release page');
      releases.push(...data);
      if(data.length<100)return releases;
    }
    throw new Error('Release listing exceeds supported limit');
  }
  async asset(candidate:UpdateCandidate,signal:AbortSignal):Promise<AsyncIterable<Uint8Array>>{
    const expected='https://github.com/'+UPDATE_REPOSITORY+'/releases/download/'+candidate.tag+'/'+candidate.name;
    if(candidate.url!==expected)throw new Error('Unapproved update URL');
    let destination=new URL(expected);
    for(let hop=0;hop<=3;hop++){
      const response=await this.request(destination,{headers:{'User-Agent':HEADER['User-Agent'],Accept:'application/octet-stream'},redirect:'manual',signal,credentials:'omit'});
      if(response.status>=300&&response.status<400){
        const location=response.headers.get('location');await response.body?.cancel();
        if(!location)throw new Error('Missing release redirect');
        destination=new URL(location,destination);
        if(destination.protocol!=='https:'||destination.username||destination.password||destination.port||!['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(destination.hostname))throw new Error('Unapproved release redirect');
        continue;
      }
      if(response.status!==200||!response.body){await response.body?.cancel();throw new Error('Update download failed (HTTP '+response.status+')');}
      const length=response.headers.get('content-length');
      if(length!==null&&Number(length)!==candidate.size){await response.body.cancel();throw new Error('Unexpected release size');}
      const reader=response.body.getReader();
      return (async function*(){try{for(;;){const next=await reader.read();if(next.done)break;yield next.value;}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}})();
    }
    throw new Error('Too many release redirects');
  }
}
function writeAll(fd:number,bytes:Uint8Array):void{
  let position=0;while(position<bytes.length){const count=fs.writeSync(fd,bytes,position,bytes.length-position);if(count<=0)throw new Error('Update storage write failed');position+=count;}
}
export class UpdateManager {
  private readonly workspace:Workspace;
  private current:string;
  private previousVersion:string|null=null;
  private readonly activation?:{slots:UpdateSlots;supervisor:ActivationSupervisor}|{slots:UpdateSlots;runId:string};
  private readonly target:UpdateTarget;
  private readonly key:string|null;
  private readonly transport:ReleaseTransport;
  private online=false;
  private candidate:UpdateCandidate|null=null;
  private phase:UpdateStatus['phase']='idle';
  private bytes=0;
  private total:number|null=null;
  private message:string|null=null;
  private operation:AbortController|null=null;
  private activeWork:Promise<void>|null=null;
  private staged:VerifiedSlot|null=null;
  private lastResult:string|null=null;

  constructor(workspace:Workspace,current:string,target:UpdateTarget,key:string|null=target.profile==='personal'?APPROVED_RELEASE_PUBLIC_KEY:null,transport:ReleaseTransport=new GitHubReleaseTransport(),activation?:{slots:UpdateSlots;supervisor:ActivationSupervisor}|{slots:UpdateSlots;runId:string}){
    parseVersion(current);
    if(target.profile!==workspace.deploymentProfile)throw new Error('Update deployment mismatch');
    this.workspace=workspace;this.current=current;this.target=target;this.key=key;this.transport=transport;this.activation=activation;
    if(activation){const state=activation.slots.current();if(!key||state.active.version!==current||state.pending)throw new Error("Unverified or interrupted managed installation");this.previousVersion=state.previous?.version??null;}
    if(key&&fs.existsSync(this.workspace.resolve(updateRecordPath(target,'staged.json'),true))){
      try{
        const file=this.workspace.resolve(updateRecordPath(target,'staged.json'));if(fs.statSync(file).size>4096)throw new Error('Invalid staged update record');
        const record=JSON.parse(fs.readFileSync(file,'utf8'));
        const staged=verifySlot(this.workspace,record.id,key,target);
        if(compareVersions(staged.version,current)>0){this.staged=staged;this.phase='verified';this.message='Verified staged update recovered.';}
      }catch(error){this.phase='error';this.message='Previously staged update failed integrity verification.';}
    }
    if(activation&&fs.existsSync(this.workspace.resolve(updateRecordPath(target,'last-result.json'),true))){
      try{
        const file=this.workspace.resolve(updateRecordPath(target,'last-result.json'));if(fs.statSync(file).size<4096){
          const result=JSON.parse(fs.readFileSync(file,'utf8'));
          if(result.schemaVersion===1&&result.version===current&&['installed','restored','recovered','rolled-back'].includes(result.state))this.lastResult=result.state+' · '+result.version;
        }
      }catch{/* invalid historical status is not authoritative */}
    }
  }
  private remember(slot:VerifiedSlot):void{
    this.workspace.createDirectory('updates');this.workspace.atomicWrite(updateRecordPath(this.target,'staged.json'),JSON.stringify({id:slot.id}));this.staged=slot;
  }
  canImportOffline(context:Pick<InstitutionalContext,'session'|'emergencyStopped'|'governanceApproved'>):boolean{
    return this.target.profile==='institutional'&&Boolean(this.key)&&supportsUpdateTarget(this.target)&&!this.operation&&institutionalAvailability(context).allowed&&context.session?.role==='administrator';
  }
  status():UpdateStatus{
    const personal=this.target.profile==='personal';
    return {currentVersion:this.current,latestCompatibleVersion:this.candidate?.version??this.staged?.version??null,stagedVersion:this.staged?.version??null,releaseNotes:this.candidate?.releaseNotes??null,
      phase:this.phase,downloadedBytes:this.bytes,totalBytes:this.total,candidateBytes:this.candidate?.size??null,approvalIdentity:this.approvalIdentity(),message:this.message,onlineAuthorized:this.online,
      canCheck:personal&&this.online&&!this.operation,canDownload:personal&&this.online&&Boolean(this.key)&&Boolean(this.candidate)&&!this.operation&&this.candidate?.version!==this.staged?.version,
      canInstall:Boolean(this.activation&&this.staged&&compareVersions(this.staged.version,this.current)>0&&!this.operation&&this.phase!=='installing'&&this.phase!=='restoring'),canRestore:Boolean(this.activation&&this.previousVersion&&!this.operation&&this.phase!=='installing'&&this.phase!=='restoring'),canImportOffline:false,canImportLocal:personal&&!!this.key&&!this.operation&&this.phase!=='installing'&&this.phase!=='restoring',trustConfigured:!!this.key,managedRestart:!!this.activation,lastResult:this.lastResult,previousVersion:this.previousVersion};
  }
  isBusy():boolean{return this.operation!==null;}
  authorizeOnline():UpdateStatus{
    if(this.target.profile!=='personal')throw new Error('Institutional updates are permanently offline');
    if(process.env.POCKET_STRICT_OFFLINE==='1'||(this.transport instanceof GitHubReleaseTransport&&!this.transport.onlineCapable))throw new Error('Strict offline launch: online access is disabled / Mode strictement hors ligne');
    this.workspace.assertPresent();this.online=true;return this.status();
  }
  approvalIdentity():string{
    return JSON.stringify([this.candidate?.version,this.candidate?.sha256,this.staged?.id,this.previousVersion]);
  }
  async revokeOnline():Promise<UpdateStatus>{
    this.online=false;
    return this.cancel();
  }
  private requireOnline():void{
    if(this.target.profile!=='personal'||!this.online)throw new Error('Online update access requires Personal authorization');
    this.workspace.assertPresent();if(this.operation)throw new Error('Update operation already active');
  }
  private async perform(timeout:number,work:(signal:AbortSignal)=>Promise<void>):Promise<UpdateStatus>{
    const controller=new AbortController();this.operation=controller;this.message=null;
    const timer=setTimeout(()=>controller.abort(),timeout);
    this.activeWork=(async()=>{
      try{await work(controller.signal);}
      catch(error){this.phase='error';this.message=controller.signal.aborted?'Update operation interrupted. Try again.':(error instanceof Error?error.message:String(error)).slice(0,500);}
      finally{clearTimeout(timer);this.operation=null;this.activeWork=null;}
    })();
    await this.activeWork;return this.status();
  }
  async check():Promise<UpdateStatus>{
    this.requireOnline();this.phase='checking';this.bytes=0;this.total=null;this.candidate=null;
    return this.perform(30000,async signal=>{
      const data=await this.transport.releases(signal);signal.throwIfAborted();
      this.candidate=chooseCandidate(data,this.current,this.target);
      this.phase=this.candidate?'available':'no-update';
      if(this.candidate&&!this.key)this.message='Release verification key has not been approved. Installation is unavailable.';
    });
  }
  async download():Promise<UpdateStatus>{
    this.requireOnline();
    if(!this.key||!this.candidate)throw new Error('Verified release download is unavailable');
    const candidate=this.candidate;this.phase='downloading';this.bytes=0;this.total=candidate.size;
    return this.perform(15*60*1000,async signal=>{
      this.workspace.createDirectory('updates/downloads');
      if(this.workspace.availableBytes()<candidate.size*2+128*1024**2)throw new Error('Insufficient storage for update and staging');
      const partial='updates/downloads/'+randomUUID()+'.partial';
      const final=partial.replace(/\.partial$/,'.pocket-update');
      let fd:number|undefined,created=false;
      try{
        const stream=await this.transport.asset(candidate,signal);signal.throwIfAborted();
        fd=fs.openSync(this.workspace.resolve(partial,true),'wx',0o600);created=true;
        const digest=createHash('sha256');
        for await(const bytes of stream){signal.throwIfAborted();this.workspace.assertPresent();if(this.bytes+bytes.byteLength>candidate.size)throw new Error('Update download exceeds expected size');writeAll(fd,bytes);digest.update(bytes);this.bytes+=bytes.byteLength;}
        if(this.bytes!==candidate.size||digest.digest('hex')!==candidate.sha256)throw new Error('Update download integrity mismatch');
        fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
        signal.throwIfAborted();fs.renameSync(this.workspace.resolve(partial),this.workspace.resolve(final,true));created=false;
        this.remember(stageUpdatePackage(this.workspace,final,this.key,this.target,candidate.version));
        this.phase='verified';this.message='Package verified and staged. Installation requires validated portable restart support.';
      }finally{if(fd!==undefined)fs.closeSync(fd);if(created)try{fs.unlinkSync(this.workspace.resolve(partial));}catch{/* disconnected media */}}
    });
  }
  async install():Promise<UpdateStatus>{
    if(!this.activation||!this.staged||!this.status().canInstall)throw new Error('Installation requires validated portable restart support');
    const selected=this.staged;
    if('runId' in this.activation){this.activation.slots.queueChange(selected.id,'install',this.activation.runId);this.phase='installing';this.message='Verified update queued for supervised restart.';return this.status();}
    const {slots,supervisor}=this.activation;this.phase='installing';
    return this.perform(120000,async()=>{
      await slots.activate(selected.id,supervisor);
      const state=slots.current();this.current=state.active.version;this.previousVersion=state.previous?.version??null;
      this.staged=null;this.candidate=null;this.phase='installed';this.message='Updated version validated.';
    });
  }
  async restore():Promise<UpdateStatus>{
    if(!this.activation||!this.status().canRestore)throw new Error('No validated managed recovery version is available');
    if('runId' in this.activation){const previous=this.activation.slots.current().previous;if(!previous)throw new Error('Previous verified version unavailable');this.activation.slots.queueChange(previous.id,'restore',this.activation.runId);this.phase='restoring';this.message='Previous verified version queued for supervised restart.';return this.status();}
    const {slots,supervisor}=this.activation;this.phase='restoring';
    return this.perform(120000,async()=>{
      await slots.restore(supervisor);
      const state=slots.current();this.current=state.active.version;this.previousVersion=state.previous?.version??null;
      this.staged=null;this.candidate=null;this.total=null;this.bytes=0;this.phase='restored';this.message='Previous version validated.';
    });
  }
  async cancel():Promise<UpdateStatus>{
    if(this.phase!=='installing'&&this.phase!=='restoring')this.operation?.abort();
    await this.activeWork;return this.status();
  }
  async shutdown():Promise<void>{this.online=false;await this.cancel();}

  // Only a trusted administrator grant from a future authenticated institutional
  // session may call this. Never expose an approval boolean from the renderer.
  importOffline(absolute:string,context:Pick<InstitutionalContext,'session'|'emergencyStopped'|'governanceApproved'>):UpdateStatus{
    if(this.target.profile!=='institutional'||!institutionalAvailability(context).allowed||context.session?.role!=='administrator')throw new Error('Approved institutional administrator required');
    return this.importPackage(absolute);
  }
  importLocal(absolute:string):UpdateStatus{
    if(!this.status().canImportLocal)throw new Error('Personal local package import is unavailable');
    return this.importPackage(absolute);
  }
  private importPackage(absolute:string):UpdateStatus{
    if(!this.key)throw new Error('No approved release verification key configured');
    if(!path.isAbsolute(absolute)||this.operation)throw new Error('Invalid offline update selection');
    if(process.platform==='win32'&&absolute.startsWith('\\\\'))throw new Error('Network locations are not authorized');
    for(let current=absolute;;current=path.dirname(current)){if(fs.lstatSync(current).isSymbolicLink())throw new Error('Linked update source rejected');if(path.dirname(current)===current)break;}
    const stat=fs.lstatSync(absolute);if(!stat.isFile()||stat.nlink!==1||stat.size>MAX_PACKAGE||stat.size<1)throw new Error('Invalid offline update package');
    this.workspace.createDirectory('updates/downloads');
    if(this.workspace.availableBytes()<stat.size*2+128*1024**2)throw new Error('Insufficient storage for update and staging');
    const relative='updates/downloads/'+randomUUID()+'.pocket-update';
    const input=fs.openSync(absolute,'r');let copied=false,output:number|undefined;
    try{
      const before=fs.fstatSync(input);if(before.ino!==stat.ino||before.dev!==stat.dev||before.nlink!==1||before.size!==stat.size||before.mtimeMs!==stat.mtimeMs)throw new Error('Selected package changed before import');
      output=fs.openSync(this.workspace.resolve(relative,true),'wx',0o600);copied=true;
      const buffer=Buffer.alloc(1024**2);let remaining=before.size;
      while(remaining){const count=fs.readSync(input,buffer,0,Math.min(buffer.length,remaining),null);if(!count)throw new Error('Selected update truncated');writeAll(output,buffer.subarray(0,count));remaining-=count;}
      const after=fs.fstatSync(input);if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.nlink!==1)throw new Error('Selected update changed during import');
      fs.fsyncSync(output);fs.closeSync(output);output=undefined;
      const staged=stageUpdatePackage(this.workspace,relative,this.key,this.target);
      if(compareVersions(staged.version,this.current)<=0)throw new Error('Offline update must be newer');
      this.remember(staged);copied=false;
    }finally{fs.closeSync(input);if(output!==undefined)fs.closeSync(output);if(copied)try{fs.unlinkSync(this.workspace.resolve(relative));}catch{/* disconnected media */}}
    this.phase='verified';this.bytes=stat.size;this.total=stat.size;
    this.message='Offline package verified and staged.';
    return this.status();
  }
}

export interface InstallationState {schemaVersion:1;active:string;previous:string|null;pending:{candidate:string;kind:'install'|'restore';runId?:string}|null}
export interface ActivationSupervisor {
  drain():Promise<void>;
  startAndValidate(slot:VerifiedSlot):Promise<boolean>;
  restorePrevious(slot:VerifiedSlot):Promise<void>;
}
// Verified application slots and durable recovery pointer. Native end-to-end approval remains separate.
export class UpdateSlots {
  private busy=false;
  private readonly workspace:Workspace;
  private readonly target:UpdateTarget;
  private readonly key:string|null;
  constructor(workspace:Workspace,target:UpdateTarget,key:string|null){
    if(workspace.deploymentProfile!==target.profile)throw new Error('Update deployment mismatch');
    this.workspace=workspace;this.target=target;this.key=key;
    this.statePath=updateRecordPath(target,'installation.json');this.recoveryPath=updateRecordPath(target,'installation-recovery.json');
  }
  private statePath:string;
  private recoveryPath:string;
  recordPath(name:string):string{return updateRecordPath(this.target,name);}
  private read(relative=this.statePath):InstallationState{
    const file=this.workspace.resolve(relative);
    if(fs.statSync(file).size>4096)throw new Error('Invalid installation state');
    const value=JSON.parse(fs.readFileSync(file,'utf8')) as InstallationState;
    if(!value||value.schemaVersion!==1||typeof value.active!=='string'||!UUID.test(value.active)||(value.previous!==null&&(typeof value.previous!=='string'||!UUID.test(value.previous)||value.previous===value.active))||(value.pending!==null&&(!value.pending||typeof value.pending.candidate!=='string'||!UUID.test(value.pending.candidate)||value.pending.candidate===value.active||!['install','restore'].includes(value.pending.kind)||(value.pending.runId!==undefined&&!UUID.test(value.pending.runId)))))throw new Error('Invalid installation state');
    return value;
  }
  private save(state:InstallationState):void{this.workspace.atomicWrite(this.statePath,JSON.stringify(state));}
  private backup(state:InstallationState):void{this.workspace.atomicWrite(this.recoveryPath,JSON.stringify({...state,pending:null}));}
  initialize(verifiedId:string):void{
    this.workspace.createDirectory('updates');
    if(fs.existsSync(this.workspace.resolve(this.statePath,true)))throw new Error('Installation state already initialized');
    verifySlot(this.workspace,verifiedId,this.key,this.target);
    const state:InstallationState={schemaVersion:1,active:verifiedId,previous:null,pending:null};this.backup(state);this.save(state);
  }
  current():{active:VerifiedSlot;previous:VerifiedSlot|null;pending:boolean}{
    const state=this.read();
    return {active:verifySlot(this.workspace,state.active,this.key,this.target),previous:state.previous?verifySlot(this.workspace,state.previous,this.key,this.target):null,pending:state.pending!==null};
  }
  recoverInterrupted():void{
    this.recoverForLaunch();
  }
  recoverForLaunch():{slot:VerifiedSlot;recovery:string|null}{
    let state:InstallationState,recovery:string|null=null;
    try{state=this.read();}catch{state=this.read(this.recoveryPath);recovery='Recovered installation pointer from last verified recovery record';}
    let slot:VerifiedSlot;
    try{slot=verifySlot(this.workspace,state.active,this.key,this.target);}
    catch(error){
      if(!state.previous)throw error;
      slot=verifySlot(this.workspace,state.previous,this.key,this.target);state={schemaVersion:1,active:slot.id,previous:null,pending:null};recovery='Recovered previous verified version after active slot integrity failure';
    }
    if(state.previous){try{verifySlot(this.workspace,state.previous,this.key,this.target);}catch{state={...state,previous:null};recovery='Previous recovery slot failed integrity verification; active version retained';}}
    if(state.pending){state={...state,pending:null};recovery='Recovered last validated version after interrupted activation';}
    this.backup(state);this.save(state);
    return {slot,recovery};
  }
  queueChange(id:string,kind:'install'|'restore',runId:string):void{
    if(!UUID.test(runId))throw new Error('Invalid managed launcher session');
    const state=this.read();if(state.pending)throw new Error('Recover interrupted update before continuing');
    const previous=verifySlot(this.workspace,state.active,this.key,this.target),candidate=verifySlot(this.workspace,id,this.key,this.target);
    if(candidate.id===previous.id||(kind==='install'&&compareVersions(candidate.version,previous.version)<=0)||(kind==='restore'&&state.previous!==id))throw new Error('Invalid update version transition');
    this.backup(state);this.save({...state,pending:{candidate:id,kind,runId}});
  }
  pendingForRun(runId:string):{previous:VerifiedSlot;candidate:VerifiedSlot;state:InstallationState;kind:'install'|'restore'}|null{
    const state=this.read();if(!state.pending||state.pending.runId!==runId)return null;
    const previous=verifySlot(this.workspace,state.active,this.key,this.target),candidate=verifySlot(this.workspace,state.pending.candidate,this.key,this.target);
    if(state.pending.kind==='install'&&compareVersions(candidate.version,previous.version)<=0||state.pending.kind==='restore'&&state.previous!==candidate.id)throw new Error('Invalid pending version transition');
    return {previous,candidate,state,kind:state.pending.kind};
  }
  commitQueued(runId:string,candidateId:string):void{
    const pending=this.pendingForRun(runId);if(!pending||pending.candidate.id!==candidateId)throw new Error('Managed update request changed');
    this.backup(pending.state);this.save({schemaVersion:1,active:candidateId,previous:pending.previous.id,pending:null});
  }
  restoreStable(state:InstallationState):void{
    verifySlot(this.workspace,state.active,this.key,this.target);
    if(state.previous)verifySlot(this.workspace,state.previous,this.key,this.target);
    const stable={...state,pending:null};this.backup(stable);this.save(stable);
  }
  clearPendingForRun(runId:string):void{
    const state=this.read();if(state.pending?.runId===runId)this.restoreStable(state);
  }
  async activate(id:string,supervisor:ActivationSupervisor):Promise<void>{await this.change(id,'install',supervisor);}
  async restore(supervisor:ActivationSupervisor):Promise<void>{
    const state=this.read();if(!state.previous)throw new Error('No previous verified version');
    await this.change(state.previous,'restore',supervisor);
  }
  private async change(id:string,kind:'install'|'restore',supervisor:ActivationSupervisor):Promise<void>{
    if(this.busy)throw new Error('An update transaction is already active');
    this.busy=true;
    try{
      const state=this.read();
      if(state.pending)throw new Error('Recover interrupted update before continuing');
      const previous=verifySlot(this.workspace,state.active,this.key,this.target),candidate=verifySlot(this.workspace,id,this.key,this.target);
      if(candidate.id===previous.id||(kind==='install'&&compareVersions(candidate.version,previous.version)<=0)||(kind==='restore'&&state.previous!==id))throw new Error('Invalid update version transition');
      // The previous independently verified immutable slot is the recovery backup.
      await supervisor.drain();
      try{
        this.backup(state);this.save({...state,pending:{candidate:id,kind}});
        if(!await supervisor.startAndValidate(candidate))throw new Error('Updated application did not validate');
        verifySlot(this.workspace,id,this.key,this.target);
        this.save({schemaVersion:1,active:id,previous:previous.id,pending:null});
      }catch(error){
        // Commit never occurs before successful health validation.
        this.save({...state,pending:null});
        await supervisor.restorePrevious(previous);
        throw error;
      }
    }finally{this.busy=false;}
  }
}
