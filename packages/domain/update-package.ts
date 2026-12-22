import fs from 'node:fs';
import path from 'node:path';
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {UPDATE_REPOSITORY} from '../contracts/updates.ts';
import type {DeploymentProfile} from '../contracts/deployment.ts';
import {Workspace,resolveRelative} from './workspace.ts';

export const UPDATE_MAGIC=Buffer.from('POCKETUPD1','ascii');
export const SIGNATURE_CONTEXT=Buffer.from('Looping AI Pocket update manifest v1\0','utf8');
export const MAX_UPDATE_BYTES=2*1024**3;
const MAX_MANIFEST=1024**2;
const MAX_FILES=2048;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const shaPattern=/^[a-f0-9]{64}$/;
export type UpdateTarget={platform:string;arch:string;profile:DeploymentProfile;dataSchema:1};
export interface UpdateFile { path:string;size:number;sha256:string;executable:boolean }
export interface UpdateManifest extends UpdateTarget {schemaVersion:1;repository:string;version:string;entrypoint:string;files:UpdateFile[]}
export interface VerifiedSlot {id:string;version:string;entrypoint:string}
export function parseVersion(value:unknown):number[]{
  if(typeof value!=='string'||!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(value))throw new Error('Invalid release version');
  return value.split('.').map(Number);
}
export function compareVersions(left:string,right:string):number{
  const a=parseVersion(left),b=parseVersion(right);
  for(let index=0;index<3;index++)if(a[index]!==b[index])return Math.sign(a[index]-b[index]);
  return 0;
}
export function supportsUpdateTarget(target:UpdateTarget):boolean{
  return (['win32','win32-browser'].includes(target.platform)&&target.arch==='x64'&&target.profile==='personal')||(target.platform==='darwin-browser'&&['arm64','x64'].includes(target.arch)&&target.profile==='personal')||(target.platform==='darwin'&&target.arch==='arm64'&&['personal','institutional'].includes(target.profile));
}
export function updateRecordPath(target:UpdateTarget,name:string):string{return 'updates/'+(target.platform==='win32-browser'?'browser-':target.platform==='darwin-browser'?'browser-darwin-'+target.arch+'-':'')+name;}
function expectedEntrypoint(target:UpdateTarget):string{
  if(target.platform==='win32'&&target.arch==='x64'&&target.profile==='personal')return 'electron.exe';
  if(target.platform==='win32-browser'&&target.arch==='x64'&&target.profile==='personal')return 'server.cjs';
  if(target.platform==='darwin-browser'&&supportsUpdateTarget(target))return 'server.cjs';
  if(supportsUpdateTarget(target)&&target.platform==='darwin')return 'Contents/MacOS/Electron';
  throw new Error('Unsupported update target');
}
export function validateManifest(value:unknown,target:UpdateTarget):UpdateManifest{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid update manifest');
  const v=value as Record<string,unknown>;
  const keys=['schemaVersion','repository','version','platform','arch','profile','dataSchema','entrypoint','files'];
  if(Object.keys(v).length!==keys.length||Object.keys(v).some(key=>!keys.includes(key))||v.schemaVersion!==1||v.repository!==UPDATE_REPOSITORY||v.platform!==target.platform||v.arch!==target.arch||v.profile!==target.profile||v.dataSchema!==target.dataSchema||v.entrypoint!==expectedEntrypoint(target))throw new Error('Incompatible update manifest');
  parseVersion(v.version);
  if(!Array.isArray(v.files)||v.files.length<1||v.files.length>MAX_FILES)throw new Error('Invalid update file list');
  const names=new Set<string>(),directories=new Map<string,string>();let total=0;
  for(const file of v.files){
    if(!file||typeof file!=='object'||Object.keys(file).length!==4||typeof file.path!=='string'||file.path.length>512||typeof file.size!=='number'||!Number.isSafeInteger(file.size)||file.size<0||file.size>MAX_UPDATE_BYTES||typeof file.sha256!=='string'||!shaPattern.test(file.sha256)||typeof file.executable!=='boolean')throw new Error('Invalid update file entry');
    resolveRelative(path.resolve('update-payload-validation'),'payload/'+file.path);
    const key=file.path.normalize('NFC').toLowerCase();
    if(names.has(key)||directories.has(key))throw new Error('Colliding update file paths');
    const parts=file.path.split('/');
    for(let i=1;i<parts.length;i++){
      const directory=parts.slice(0,i).join('/'),folded=directory.normalize('NFC').toLowerCase();
      if(names.has(folded)||(directories.has(folded)&&directories.get(folded)!==directory))throw new Error('Colliding update directory paths');
      directories.set(folded,directory);
    }
    names.add(key);total+=file.size;
    if(total>MAX_UPDATE_BYTES)throw new Error('Update payload exceeds size limit');
  }
  const entry=v.files.find(file=>file.path===v.entrypoint);
  if(!entry||!entry.executable||!entry.size)throw new Error('Update entrypoint missing');
  if(['win32-browser','darwin-browser'].includes(target.platform)){
    const expected=['server.cjs','bridge.js','renderer.js','renderer.css','index.html','document-worker.cjs','pdf-assets.zip','browser-version.json'];
    const files=v.files as UpdateFile[];
    if(files.length!==expected.length||!expected.every(name=>files.some(file=>file.path===name)))throw new Error('Unexpected browser application payload');
  }
  return v as unknown as UpdateManifest;
}
function verifyHeader(bytes:Buffer,signature:Buffer,key:string|null,target:UpdateTarget):UpdateManifest{
  if(!key)throw new Error('No approved release verification key configured');
  const publicKey=createPublicKey(key);
  if(publicKey.asymmetricKeyType!=='ed25519'||signature.length!==64||!verify(null,Buffer.concat([SIGNATURE_CONTEXT,bytes]),publicKey,signature))throw new Error('Update signature verification failed');
  return validateManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),target);
}
function readExact(fd:number,length:number):Buffer{
  const buffer=Buffer.alloc(length);let position=0;
  while(position<length){const amount=fs.readSync(fd,buffer,position,length-position,null);if(!amount)throw new Error('Truncated update package');position+=amount;}
  return buffer;
}
function writeAll(fd:number,bytes:Buffer):void{
  let position=0;while(position<bytes.length){const amount=fs.writeSync(fd,bytes,position,bytes.length-position);if(amount<=0)throw new Error('Update write failed');position+=amount;}
}
function writeExclusive(workspace:Workspace,relative:string,bytes:Buffer):void{
  const fd=fs.openSync(workspace.resolve(relative,true),'wx',0o600);
  try{writeAll(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function hashFile(workspace:Workspace,relative:string,expectedSize:number):string{
  const absolute=workspace.resolve(relative),before=fs.lstatSync(absolute);
  if(!before.isFile()||before.size!==expectedSize)throw new Error('Invalid update file size');
  const fd=fs.openSync(absolute,'r');
  try{
    const opened=fs.fstatSync(fd);
    if(opened.ino!==before.ino||opened.dev!==before.dev||opened.size!==before.size)throw new Error('Update file changed before verification');
    const hash=createHash('sha256'),buffer=Buffer.alloc(1024**2);let remaining=expectedSize;
    while(remaining){const count=fs.readSync(fd,buffer,0,Math.min(buffer.length,remaining),null);if(!count)throw new Error('Truncated update file');hash.update(buffer.subarray(0,count));remaining-=count;}
    const after=fs.fstatSync(fd);if(after.size!==opened.size||after.mtimeMs!==opened.mtimeMs)throw new Error('Update file changed during verification');
    return hash.digest('hex');
  }finally{fs.closeSync(fd);}
}
export function verifySlot(workspace:Workspace,id:string,key:string|null,target:UpdateTarget):VerifiedSlot{
  if(!UUID.test(id))throw new Error('Invalid update slot');
  const slot='updates/slots/'+id;
  const manifestFile=workspace.resolve(slot+'/manifest.json'),signatureFile=workspace.resolve(slot+'/manifest.sig');
  if(fs.statSync(manifestFile).size>MAX_MANIFEST||fs.statSync(signatureFile).size!==64)throw new Error('Invalid signed update metadata');
  const manifest=verifyHeader(fs.readFileSync(manifestFile),fs.readFileSync(signatureFile),key,target);
  const expected=new Map(manifest.files.map(file=>[file.path,file]));
  const dirs=new Set<string>();
  for(const file of manifest.files){const parts=file.path.split('/');for(let index=1;index<parts.length;index++)dirs.add(parts.slice(0,index).join('/'));}
  function visit(relative:string):void{
    for(const entry of fs.readdirSync(workspace.resolve(slot+'/payload'+(relative?'/'+relative:'')),{withFileTypes:true})){
      const child=relative?relative+'/'+entry.name:entry.name;
      if(entry.isDirectory()&&!entry.isSymbolicLink()&&dirs.has(child))visit(child);
      else{
        const file=expected.get(child);
        if(!entry.isFile()||!file||hashFile(workspace,slot+'/payload/'+child,file.size)!==file.sha256)throw new Error('Update slot integrity failed');
        if(process.platform!=='win32'&&target.platform!=='darwin-browser'&&file.executable&&!(fs.statSync(workspace.resolve(slot+'/payload/'+child)).mode&0o100))throw new Error('Missing executable permission');
        expected.delete(child);
      }
    }
  }
  visit('');
  if(expected.size)throw new Error('Missing update files');
  return {id,version:manifest.version,entrypoint:slot+'/payload/'+manifest.entrypoint};
}
export function stageUpdatePackage(workspace:Workspace,relative:string,key:string|null,target:UpdateTarget,expectedVersion?:string):VerifiedSlot{
  if(!relative.startsWith('updates/downloads/'))throw new Error('Update package must be staged inside workspace');
  const filename=workspace.resolve(relative),stat=fs.lstatSync(filename);
  if(!stat.isFile()||stat.size>MAX_UPDATE_BYTES+MAX_MANIFEST+128)throw new Error('Invalid update package size');
  const input=fs.openSync(filename,'r');
  try{
    if(!readExact(input,UPDATE_MAGIC.length).equals(UPDATE_MAGIC))throw new Error('Invalid update package format');
    const length=readExact(input,4).readUInt32LE();
    if(length<1||length>MAX_MANIFEST)throw new Error('Invalid update manifest length');
    const manifestBytes=readExact(input,length),signature=readExact(input,64);
    const manifest=verifyHeader(manifestBytes,signature,key,target);
    if(expectedVersion!==undefined&&manifest.version!==expectedVersion)throw new Error('Release and signed package version mismatch');
    const payloadBytes=manifest.files.reduce((sum,file)=>sum+file.size,0);
    if(stat.size!==UPDATE_MAGIC.length+4+length+64+payloadBytes)throw new Error('Update package length mismatch');
    if(workspace.availableBytes()<payloadBytes+128*1024**2)throw new Error('Insufficient space to stage update');
    const id=randomUUID(),slot='updates/slots/'+id;
    workspace.createDirectory('updates/slots');fs.mkdirSync(workspace.resolve(slot,true));
    workspace.createDirectory(slot+'/payload');
    // Interrupted payloads remain unreachable inert slots. Only a verified return value can be selected.
    for(const file of manifest.files){
      const relativeFile=slot+'/payload/'+file.path;
      workspace.createDirectory(relativeFile.split('/').slice(0,-1).join('/'));
      const output=fs.openSync(workspace.resolve(relativeFile,true),'wx',file.executable?0o700:0o600);
      try{
        let remaining=file.size;const hash=createHash('sha256');
        while(remaining){const bytes=readExact(input,Math.min(remaining,1024**2));hash.update(bytes);writeAll(output,bytes);remaining-=bytes.length;}
        if(hash.digest('hex')!==file.sha256)throw new Error('Update payload hash mismatch');
        fs.fsyncSync(output);
      }finally{fs.closeSync(output);}
    }
    const end=Buffer.alloc(1);if(fs.readSync(input,end,0,1,null)!==0)throw new Error('Unexpected update package data');
    writeExclusive(workspace,slot+'/manifest.json',manifestBytes);
    writeExclusive(workspace,slot+'/manifest.sig',signature);
    return verifySlot(workspace,id,key,target);
  }finally{fs.closeSync(input);}
}
