import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

export interface OwnedProcess { child:ChildProcess; closed:Promise<void>; done:boolean; failed:string|null; log:string; stopping:boolean }
export const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export function spawnOwnedProcess(executable:string,args:string[],directory:string,environment:NodeJS.ProcessEnv,onClose:(record:OwnedProcess,code:number|null,signal:NodeJS.Signals|null)=>void):OwnedProcess {
  const child=spawn(executable,args,{cwd:directory,env:environment,windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false});
  let complete!:()=>void;
  const record:OwnedProcess={child,closed:new Promise<void>(resolve=>{complete=resolve;}),done:false,failed:null,log:'',stopping:false};
  const capture=(chunk:Buffer)=>{record.log=(record.log+chunk.toString('utf8')).slice(-128*1024);if(environment.LLAMA_API_KEY)record.log=record.log.replaceAll(environment.LLAMA_API_KEY,'[redacted]');};
  child.stdout?.on('data',capture);child.stderr?.on('data',capture);
  child.on('error',error=>{record.failed=error.message;});
  child.once('close',(code,signal)=>{record.done=true;complete();onClose(record,code,signal);});
  return record;
}
async function waitForClose(record:OwnedProcess,ms:number):Promise<void>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([record.closed,new Promise<void>(resolve=>{timer=setTimeout(resolve,ms);})]);}finally{if(timer)clearTimeout(timer);}
}
export async function stopOwnedProcess(record:OwnedProcess):Promise<void>{
  record.stopping=true;
  if(!record.done){record.child.kill();await waitForClose(record,3000);}
  if(!record.done){record.child.kill('SIGKILL');await waitForClose(record,3000);}
  if(!record.done)throw new Error('Owned engine process did not exit');
}
export async function awaitOwnedReadiness(record:OwnedProcess,timeoutMs:number,signal:AbortSignal,check:()=>Promise<boolean>):Promise<void>{
  const deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    signal.throwIfAborted();if(record.failed||record.done)throw new Error(record.failed??(record.child.exitCode!==null&&(record.child.exitCode>>>0)===0xC0E90002?'Windows blocked an engine dependency (0xC0E90002)':`Engine exited before readiness (${record.child.exitCode??record.child.signalCode??'unknown'}): ${record.log.slice(-1200)}`));
    if(await check()){if(record.done)throw new Error('Engine exited during readiness');return;}
    await sleep(100);
  }
  throw new Error('Engine startup timed out');
}
