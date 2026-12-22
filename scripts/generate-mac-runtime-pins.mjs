import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createGunzip} from 'node:zlib';

const directory=path.resolve('test-output/mac-portable-artifacts');
const archives={arm64:['node-v24.24.0-darwin-arm64.tar.gz','a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'],x64:['node-v24.24.0-darwin-x64.tar.gz','584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272'],ollama:['ollama-darwin-0.40.24.tgz','c80e7b0e96d5ba001f5c3a46c4d9eab36274c8a108c1523d093f68d0550a8eb1']};
const string=buffer=>buffer.toString('utf8').split('\0')[0];
async function archiveEntries(filename,expected){
  const archiveHash=createHash('sha256');for await(const chunk of fs.createReadStream(filename))archiveHash.update(chunk);
  if(archiveHash.digest('hex')!==expected)throw new Error('Archive digest changed');
  const stream=fs.createReadStream(filename).pipe(createGunzip());let buffer=Buffer.alloc(0),entry=null,remaining=0,padding=0;const entries={};
  for await(const data of stream){buffer=Buffer.concat([buffer,data]);for(;;){
    if(entry){if(remaining){if(!buffer.length)break;const count=Math.min(remaining,buffer.length),chunk=buffer.subarray(0,count);entry.hash?.update(chunk);if(entry.prefix.length<48)entry.prefix=Buffer.concat([entry.prefix,chunk.subarray(0,48-entry.prefix.length)]);remaining-=count;buffer=buffer.subarray(count);if(remaining)break;}
      if(buffer.length<padding)break;buffer=buffer.subarray(padding);if(entry.kind==='file')entries[entry.name]={sha256:entry.hash.digest('hex'),size:entry.size,magic:entry.prefix.toString('hex')};entry=null;padding=0;continue;
    }
    if(buffer.length<512)break;const header=buffer.subarray(0,512);buffer=buffer.subarray(512);if(header.every(byte=>byte===0))continue;
    const prefix=string(header.subarray(345,500)),rawName=string(header.subarray(0,100)),name=(prefix?prefix+'/':'')+rawName;
    const size=parseInt(string(header.subarray(124,136)).trim()||'0',8),type=String.fromCharCode(header[156]);
    if(!Number.isSafeInteger(size)||size<0||name.startsWith('/')||name.split('/').includes('..'))throw new Error('Invalid upstream tar entry');
    const kind=type==='0'||type==='\0'?'file':type==='2'?'link':type==='5'?'directory':'metadata';
    if(kind==='link'){const link=string(header.subarray(157,257));const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(name),link));if(link.startsWith('/')||resolved==='..'||resolved.startsWith('../'))throw new Error('Unsafe upstream link');entries[name]={link};}
    entry={name,size,kind,hash:kind==='file'?createHash('sha256'):null,prefix:Buffer.alloc(0)};remaining=size;padding=(512-size%512)%512;
  }}
  if(entry)throw new Error('Incomplete upstream tar');return entries;
}
const node={};for(const arch of ['arm64','x64']){const [file,sha]=archives[arch];const entries=await archiveEntries(path.join(directory,file),sha);const entry=entries[`node-v24.24.0-darwin-${arch}/bin/node`];if(!entry)throw new Error('Missing Node executable');node[arch]=entry.sha256;console.log(arch,entry.magic,entry.sha256);}
const [file,sha]=archives.ollama;const entries=await archiveEntries(path.join(directory,file),sha);if(!entries.ollama?.sha256)throw new Error('Missing Ollama executable');console.log('Ollama executable header',entries.ollama.magic,'entries',Object.keys(entries).length);
const files=Object.fromEntries(Object.entries(entries).map(([name,value])=>[name,value.link?{link:value.link}:{sha256:value.sha256,size:value.size}]));
fs.writeFileSync('packages/contracts/pinned-mac-runtime.ts','// Generated from official archive SHA-256 verified upstream bytes.\nexport const MAC_NODE_SHA256 = '+JSON.stringify(node,null,2)+' as const;\nexport const MAC_OLLAMA_FILES:Readonly<Record<string,{sha256:string;size:number}|{link:string}>> = '+JSON.stringify(files,null,2)+';\n');
