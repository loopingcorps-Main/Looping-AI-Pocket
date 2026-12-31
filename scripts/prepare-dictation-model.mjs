import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DICTATION_MODEL} from '../packages/contracts/dictation.ts';
// Developer-only acquisition. Never bundled into the Personal application.
if(!process.argv.includes('--owner-approved'))throw Error('Explicit owner approval required for developer-only model acquisition');
const root=path.resolve('release-prep/dictation');
fs.mkdirSync(root,{recursive:true});
const output=path.join(root,DICTATION_MODEL.file);
if(fs.existsSync(output)){
  if(createHash('sha256').update(fs.readFileSync(output)).digest('hex')!==DICTATION_MODEL.sha256)throw Error('Existing file has wrong SHA-256; it was not overwritten');
  console.log('Existing model SHA-256 verified');process.exit(0);
}
const partial=output+'.partial';
const stop=AbortSignal.timeout(180000);
const allowed=['huggingface.co','cdn-lfs.huggingface.co','cdn-lfs-us-1.huggingface.co','cdn-lfs-eu-1.huggingface.co','cdn-lfs.hf.co','cdn-lfs-us-1.hf.co','cdn-lfs-eu-1.hf.co','cas-bridge.xethub.hf.co','us.aws.cdn.hf.co'];
let url=new URL('https://huggingface.co/'+DICTATION_MODEL.repository+'/resolve/'+DICTATION_MODEL.revision+'/'+DICTATION_MODEL.file);
let fd,created=false;
try{
  let response;
  for(let i=0;i<6;i++){
    if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed.includes(url.hostname))throw Error('Unapproved model asset destination');
    response=await fetch(url,{signal:stop,redirect:'manual',credentials:'omit',headers:{'Accept-Encoding':'identity'}});
    if(response.status>=300&&response.status<400){const next=response.headers.get('location');await response.body?.cancel();if(!next)throw Error('Missing redirect');url=new URL(next,url);response=undefined;continue;}
    break;
  }
  if(!response?.ok||!response.body)throw Error('Pinned model acquisition failed');
  fd=fs.openSync(partial,'wx',0o600);created=true;let bytes=0;const digest=createHash('sha256');
  for await(const chunk of response.body){bytes+=chunk.byteLength;if(bytes>100*1024**2)throw Error('Model exceeds reviewed size bound');digest.update(chunk);let offset=0;while(offset<chunk.length){const n=fs.writeSync(fd,chunk,offset,chunk.length-offset);if(n<=0)throw Error('Model write failed');offset+=n;}}
  if(digest.digest('hex')!==DICTATION_MODEL.sha256)throw Error('Published model SHA-256 mismatch');
  fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(partial,output);created=false;
  console.log('Pinned multilingual speech model verified:',bytes,'bytes');
}catch(error){console.error('Acquisition blocked:',error?.cause?.code??error.message);process.exitCode=1;}
finally{if(fd!==undefined)fs.closeSync(fd);if(created)fs.unlinkSync(partial);}
