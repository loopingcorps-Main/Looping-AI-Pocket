import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
const [archiveDir,stageDir] = process.argv.slice(2);
if(!archiveDir||!stageDir)throw new Error('Pass verified archive and staging directories.');
const stage=path.resolve(stageDir), root=path.resolve('test-output');
if(!stage.startsWith(root+path.sep))throw new Error('Use private test-output stage.');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const pins=JSON.parse(fs.readFileSync(path.join(stage,'runtime-inventory.json'),'utf8').replace(/^\uFEFF/,''));
for(const item of pins)for(const [name,digest] of Object.entries(item.files))if(sha(fs.readFileSync(path.join(stage,item.directory,name)))!==digest)throw new Error('Windows staged file changed');
const macArchive=fs.readFileSync(path.join(archiveDir,'llama-b13572-bin-macos-arm64.tar.gz'));
if(sha(macArchive)!=='627ec803c149e4b2a4158899222858a64fc182c876e69155bb0ed77373e52fde')throw new Error('Mac archive hash mismatch');
const tar=gunzipSync(macArchive), entries=new Map();
for(let pos=0;pos+512<=tar.length;){
  const header=tar.subarray(pos,pos+512);if(header.every(byte=>byte===0))break;
  const field=(start,length)=>header.subarray(start,start+length).toString('utf8').replace(/\0.*$/s,'').trim();
  const name=field(0,100), size=Number.parseInt(field(124,12)||'0',8), type=field(156,1), link=field(157,100);
  if(!Number.isSafeInteger(size)||size<0||pos+512+size>tar.length)throw new Error('Invalid tar entry');
  if(name.startsWith('llama-b13572/')&&name.split('/').length===2){const base=path.posix.basename(name);if(/^[A-Za-z0-9_.-]+$/.test(base)&&base!=='..')entries.set(base,{type,link,bytes:tar.subarray(pos+512,pos+512+size)});}
  pos+=512+Math.ceil(size/512)*512;
}
const mac={platform:'darwin',architecture:'arm64',backend:'Metal',version:'b13572',directory:'engines/llama/darwin-arm64',executable:'llama-server',files:{}};
const macDir=path.join(stage,mac.directory);fs.mkdirSync(macDir,{recursive:true});
function readEntry(name,seen=new Set()){
  if(seen.has(name)||!entries.has(name))throw new Error('Unexpected archive link');seen.add(name);const entry=entries.get(name);
  if(entry.type==='2'){if(!/^[A-Za-z0-9_.-]+$/.test(entry.link))throw new Error('Unsafe archive link');return readEntry(entry.link,seen);}
  if(entry.type!==''&&entry.type!=='0')throw new Error('Unexpected archive record');return entry.bytes;
}
for(const name of entries.keys()){
  if(!/^(llama-server|LICENSE)$|^lib(?:ggml(?:-base|-cpu|-metal|-blas)?|llama(?:-common|-server-impl)?|mtmd)(?:\.[0-9.]+)?\.dylib$/.test(name))continue;
  const bytes=readEntry(name),target=path.join(macDir,name);if(fs.existsSync(target)&&sha(fs.readFileSync(target))!==sha(bytes))throw new Error('Mac stage file changed');if(!fs.existsSync(target))fs.writeFileSync(target,bytes,{flag:'wx',mode:0o755});mac.files[name]=sha(bytes);
}
if(!mac.files['llama-server'])throw new Error('Mac server missing');pins.push(mac);
const output='// Official b13572 archives verified before deriving this allowlist. Never trust mutable workspace manifests.\nexport const PINNED_RUNTIMES = '+JSON.stringify(pins,null,2)+' as const;\n';
fs.writeFileSync('packages/contracts/pinned-llama.ts',output);
console.log('Pinned '+pins.map(p=>p.backend+' '+p.platform+' '+Object.keys(p.files).length+' files').join(', '));
