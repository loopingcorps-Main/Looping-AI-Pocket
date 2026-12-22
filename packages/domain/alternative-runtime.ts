import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {RuntimeCandidate} from '../contracts/inference.ts';
import type {Workspace} from './workspace.ts';

// Exact official Mozilla AI mirror artifact, verified against published LFS SHA-256.
export const LLAMAFILE_PIN={
  version:'0.10.7-thin',
  revision:'63665790973b3c12a799a450b1b9570be72f1eba',
  repository:'mozilla-ai/llamafile_0.10',
  file:'llamafile-0.10.7-thin',
  bytes:47128540,
  sha256:'ee84f603ad131458cb4c9be6c272286660ddff0b5dde09b19c132cd0f95a1e47',
  directory:'engines/llamafile/win32-x64',
  executable:'llamafile.exe'
} as const;
export function llamafileCandidates(workspace:Workspace,verified=false):RuntimeCandidate[]{
  if(process.platform!=='win32'||process.arch!=='x64')return [];
  const relativeExecutable=LLAMAFILE_PIN.directory+'/'+LLAMAFILE_PIN.executable;
  let installed=false;
  try{const stat=fs.lstatSync(workspace.resolve(relativeExecutable));installed=stat.isFile()&&stat.size===LLAMAFILE_PIN.bytes;}catch{/* absent */}
  return [{backend:'CPU',version:LLAMAFILE_PIN.version,relativeExecutable,installed,verified:installed&&verified}];
}
export async function verifyLlamafile(workspace:Workspace,signal?:AbortSignal):Promise<{executable:string;directory:string}>{
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('No verified llamafile package for this platform');
  const directory=workspace.resolve(LLAMAFILE_PIN.directory),executable=workspace.resolve(LLAMAFILE_PIN.directory+'/'+LLAMAFILE_PIN.executable);
  const entries=fs.readdirSync(directory,{withFileTypes:true});
  if(entries.length!==1||entries[0].name!==LLAMAFILE_PIN.executable||!entries[0].isFile())throw new Error('Unexpected llamafile runtime files');
  const before=fs.lstatSync(executable),hash=createHash('sha256');
  if(before.size!==LLAMAFILE_PIN.bytes)throw new Error('Unexpected llamafile runtime size');
  for await(const chunk of fs.createReadStream(executable,{signal}))hash.update(chunk);
  const after=fs.lstatSync(workspace.resolve(LLAMAFILE_PIN.directory+'/'+LLAMAFILE_PIN.executable));
  if(hash.digest('hex')!==LLAMAFILE_PIN.sha256||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new Error('Llamafile runtime SHA-256 mismatch');
  return {directory,executable};
}
