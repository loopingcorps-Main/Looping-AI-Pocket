import fs from 'node:fs';
import path from 'node:path';
import {createHash,createPrivateKey,sign} from 'node:crypto';
import {UPDATE_REPOSITORY} from '../packages/contracts/updates.ts';
import {UPDATE_MAGIC,SIGNATURE_CONTEXT,validateManifest} from '../packages/domain/update-package.ts';
import {loadPersonalUpdateKey} from './personal-update-key.mjs';

const [sourceArg,version,platform,arch,profile,keyPath]=process.argv.slice(2);
if(!sourceArg||!version||!platform||!arch||!profile||!keyPath)throw new Error('Usage: node --experimental-strip-types scripts/create-update-package.mjs <application-directory> <version> <platform> <arch> <profile> <approved-private-key-file>');
if(!['personal','institutional'].includes(profile))throw new Error('Unknown deployment profile');
const releaseRoot=path.resolve('release'),source=fs.realpathSync(sourceArg);
if(!source.startsWith(releaseRoot+path.sep))throw new Error('Use a reviewed application-only directory under release');
if(platform==='win32'&&!source.endsWith(path.join('applications','windows-x64')))throw new Error('Select the bundled Windows application directory');
if(platform==='win32-browser'&&(!source.endsWith('browser-windows-x64')||profile!=='personal'))throw new Error('Select the reviewed Personal browser application directory');
if(platform==='darwin-browser'&&(!source.endsWith('browser-darwin-'+arch)||profile!=='personal'))throw new Error('Select the reviewed Personal Mac browser application directory');
if(platform==='darwin'&&!source.endsWith('Looping AI Pocket.app'))throw new Error('Select the reviewed macOS app bundle');
const entrypoint=platform==='win32'?'electron.exe':['win32-browser','darwin-browser'].includes(platform)?'server.cjs':'Contents/MacOS/Electron';
const target={platform,arch,profile,dataSchema:1};
const files=[];
const buffer=Buffer.alloc(1024**2);
const forbidden=new Set(['projects','models','vault','workspace','config','cache','temp','backups','logs','runtime','structure','utilisation','sauvegardes','pocket.manifest.json']);
function scan(directory){
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    const absolute=path.join(directory,entry.name),relative=path.relative(source,absolute).split(path.sep).join('/');
    if(forbidden.has(relative.split('/')[0].toLowerCase()))throw new Error('Private workspace path rejected');
    const stat=fs.lstatSync(absolute);
    if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile())||(stat.isFile()&&stat.nlink>1))throw new Error('Unsupported package entry: '+relative);
    if(stat.isDirectory()){scan(absolute);continue;}
    const hash=createHash('sha256'),fd=fs.openSync(absolute,'r');
    try{let amount;while((amount=fs.readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,amount));}finally{fs.closeSync(fd);}
    files.push({path:relative,size:stat.size,sha256:hash.digest('hex'),executable:relative===entrypoint||(platform==='darwin'&&Boolean(stat.mode&0o100))});
  }
}
scan(source);files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
const manifest=validateManifest({schemaVersion:1,repository:UPDATE_REPOSITORY,version,...target,entrypoint,files},target);
const bytes=Buffer.from(JSON.stringify(manifest),'utf8');
if(keyPath==='--personal-key'&&profile!=='personal')throw new Error('Personal trust cannot authenticate Institutional updates');
const key=keyPath==='--personal-key'?loadPersonalUpdateKey():createPrivateKey(fs.readFileSync(keyPath));if(key.asymmetricKeyType!=='ed25519')throw new Error('Approved key must be Ed25519');
const signature=sign(null,Buffer.concat([SIGNATURE_CONTEXT,bytes]),key);
const length=Buffer.alloc(4);length.writeUInt32LE(bytes.length);
const destination=path.join(releaseRoot,'update-packages');fs.mkdirSync(destination,{recursive:true});
const output=path.join(destination,'Looping-AI-Pocket-'+version+'-'+platform+'-'+arch+'-'+profile+'.pocket-update');
const fd=fs.openSync(output,'wx',0o600);
let complete=false;
function write(data){let offset=0;while(offset<data.length){const count=fs.writeSync(fd,data,offset,data.length-offset);if(count<=0)throw new Error("Update package write failed");offset+=count;}}
try{
  write(Buffer.concat([UPDATE_MAGIC,length,bytes,signature]));
  for(const file of files){
    const sourceFd=fs.openSync(path.join(source,...file.path.split('/')),'r'),hash=createHash('sha256');let count=0;
    try{let amount;while((amount=fs.readSync(sourceFd,buffer,0,buffer.length,null))>0){count+=amount;if(count>file.size)throw new Error('Source changed');const chunk=buffer.subarray(0,amount);hash.update(chunk);write(chunk);}}
    finally{fs.closeSync(sourceFd);}
    if(count!==file.size||hash.digest('hex')!==file.sha256)throw new Error('Source changed: '+file.path);
  }
  fs.fsyncSync(fd);complete=true;
}finally{fs.closeSync(fd);if(!complete)fs.unlinkSync(output);}
console.log('Created local signed update package: '+output);
console.log('Review and explicit distribution approval required.');
