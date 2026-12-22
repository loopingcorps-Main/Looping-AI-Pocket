import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import type {Workspace} from './workspace.ts';

export const SESSION_LOCK='runtime/browser-test/session.lock';
interface LeaseRecord {version:1;workspaceId:string;pid:number;childPid:number|null;token:string}
interface LockSnapshot {raw:string;pid:number;childPid:number|null;token:string|null;ino:number;mtime:number}
export interface BrowserSessionLease {setChild(pid:number|null):void;release():void;recovered:boolean}
const validPid=(pid:unknown):pid is number=>typeof pid==='number'&&Number.isSafeInteger(pid)&&pid>0&&pid<=0xffffffff;
function alive(pid:number):boolean{
  try{process.kill(pid,0);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return false;return true;}
}
function readLock(workspace:Workspace):LockSnapshot{
  const file=workspace.resolve(SESSION_LOCK),stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.nlink>1||stat.size>1024)throw new Error('Pocket session lock is invalid. Close all Pocket windows before requesting recovery.');
  const raw=fs.readFileSync(file,'utf8').trim();
  if(/^\d+$/.test(raw)&&validPid(Number(raw)))return {raw,pid:Number(raw),childPid:null,token:null,ino:stat.ino,mtime:stat.mtimeMs};
  try{
    const value=JSON.parse(raw) as LeaseRecord;
    if(value.version!==1||value.workspaceId!==workspace.id||!validPid(value.pid)||(value.childPid!==null&&!validPid(value.childPid))||typeof value.token!=='string'||! /^[a-f0-9-]{36}$/.test(value.token))throw new Error('Invalid lock');
    return {raw,pid:value.pid,childPid:value.childPid,token:value.token,ino:stat.ino,mtime:stat.mtimeMs};
  }catch{throw new Error('Pocket session lock is incomplete or invalid. Close every Pocket process before requesting recovery.');}
}
function sameLock(a:LockSnapshot,b:LockSnapshot):boolean{return a.raw===b.raw&&a.ino===b.ino&&a.mtime===b.mtime;}

// Only invoked during stale-lock recovery. Collect no command lines and return no process inventory.
export function portableRuntimeIsIdle(workspace:Workspace):boolean{
  try{
    if(process.platform==='win32'){
      if(!process.env.SystemRoot)return false;
      const powershell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
      const command="$ErrorActionPreference='Stop'; $root=[IO.Path]::GetFullPath($env:POCKET_LEASE_ROOT).TrimEnd('\\')+'\\'; $current=[int]$env:POCKET_LEASE_PID; $other=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $current -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) }); if($other.Count -eq 0){[Console]::Write('CLEAR')}else{[Console]::Write('BUSY')}";
      return execFileSync(powershell,['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:12000,encoding:'utf8',env:{...process.env,POCKET_LEASE_ROOT:workspace.root,POCKET_LEASE_PID:String(process.pid)},stdio:['ignore','pipe','ignore']}).trim()==='CLEAR';
    }
    if(process.platform==='darwin'){
      const output=execFileSync('/bin/ps',['-ww','-axo','pid=,comm='],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']});
      const prefix=workspace.root.endsWith(path.sep)?workspace.root:workspace.root+path.sep;
      for(const line of output.split('\n')){const row=/^\s*(\d+)\s+(.+)$/.exec(line);if(!row||Number(row[1])===process.pid)continue;const command=row[2].trim();if(command.startsWith(prefix))return false;if(!path.isAbsolute(command)&&/^(node|ollama|llama-server|llamafile)$/i.test(path.basename(command)))return false;}
      return true;
    }
    return false;
  }catch{return false;}
}

export function acquireBrowserSession(workspace:Workspace,isIdle:()=>boolean=()=>portableRuntimeIsIdle(workspace)):BrowserSessionLease{
  workspace.createDirectory('runtime/browser-test');
  const record:LeaseRecord={version:1,workspaceId:workspace.id,pid:process.pid,childPid:null,token:randomUUID()};
  const create=()=>{
    const file=workspace.resolve(SESSION_LOCK,true),fd=fs.openSync(file,'wx',0o600);let complete=false;
    try{fs.writeFileSync(fd,JSON.stringify(record));fs.fsyncSync(fd);complete=true;}
    finally{fs.closeSync(fd);if(!complete)try{fs.unlinkSync(workspace.resolve(SESSION_LOCK));}catch{/* disconnected storage */}}
  };
  let recovered=false;
  try{create();}catch(error){
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    const previous=readLock(workspace);
    if(alive(previous.pid)||(previous.childPid!==null&&alive(previous.childPid)))throw new Error('Pocket is already running. Return to its open window, or use Close and prepare to eject before starting another session.');
    const fingerprint=createHash('sha256').update(previous.raw+'\0'+previous.ino+'\0'+previous.mtime).digest('hex').slice(0,24);
    let guardRelative='runtime/browser-test/recovery-'+fingerprint+'.lock';
    let guard:number|undefined;
    // A dead recovery claimant is bypassed using a deterministic successor claim.
    // Never remove or replace another claimant while recovering the same old lease.
    for(let attempt=0;attempt<8;attempt++){
      try{guard=fs.openSync(workspace.resolve(guardRelative,true),'wx',0o600);break;}catch(cause){
        if((cause as NodeJS.ErrnoException).code!=='EEXIST')throw cause;
        const claim=workspace.resolve(guardRelative),stat=fs.lstatSync(claim);
        if(!stat.isFile()||stat.nlink>1||stat.size>32)throw new Error('Invalid Pocket recovery claim. Close Pocket processes before requesting recovery.');
        const previousClaim=fs.readFileSync(claim,'utf8').trim();
        if(!/^\d+$/.test(previousClaim)||!validPid(Number(previousClaim))||alive(Number(previousClaim)))throw new Error('Another Pocket startup is checking this expired session. Wait a moment and open Pocket again.');
        const nextFingerprint=createHash('sha256').update(guardRelative+'\0'+previousClaim+'\0'+stat.ino+'\0'+stat.mtimeMs).digest('hex').slice(0,24);
        guardRelative='runtime/browser-test/recovery-'+nextFingerprint+'.lock';
      }
    }
    if(guard===undefined)throw new Error('Pocket recovery was interrupted repeatedly. Close Pocket processes before requesting recovery.');
    try{
      fs.writeFileSync(guard,String(process.pid));fs.fsyncSync(guard);fs.closeSync(guard);guard=undefined;
      if(!sameLock(previous,readLock(workspace))||alive(previous.pid)||(previous.childPid!==null&&alive(previous.childPid)))throw new Error('The Pocket session changed during recovery. Reopen Pocket.');
      if(!isIdle())throw new Error('Pocket could not confirm that its previous USB runtime processes have stopped. Close Pocket normally or restart the computer, then retry.');
      if(!sameLock(previous,readLock(workspace)))throw new Error('The Pocket session changed during recovery. Reopen Pocket.');
      const archive='runtime/browser-test/session.stale-'+randomUUID()+'.lock';
      fs.renameSync(workspace.resolve(SESSION_LOCK),workspace.resolve(archive,true));
      try{create();}catch(cause){if((cause as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Pocket has already been started by another launcher. Return to its window.');throw cause;}
      recovered=true;
    }finally{
      if(guard!==undefined)fs.closeSync(guard);
      try{fs.unlinkSync(workspace.resolve(guardRelative));}catch{/* preserve interrupted recovery evidence */}
    }
  }
  const owns=()=>{const current=readLock(workspace);return current.pid===record.pid&&current.token===record.token;};
  return {recovered,setChild(pid){if(pid!==null&&!validPid(pid))throw new Error('Invalid Pocket child process ID');if(!owns())throw new Error('Pocket session ownership changed');record.childPid=pid;workspace.atomicWrite(SESSION_LOCK,JSON.stringify(record));},release(){try{if(owns()&&(record.childPid===null||!alive(record.childPid)))fs.unlinkSync(workspace.resolve(SESSION_LOCK));}catch{/* Unplugged or replaced workspace; next launch checks ownership. */}}};
}
