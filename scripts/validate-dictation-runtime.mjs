import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {DICTATION_MODEL,DICTATION_RUNTIME_FILES,DICTATION_MAX_SAMPLES} from '../packages/contracts/dictation.ts';

// Developer-only test; no runtime pin/activation is generated automatically.
// Only run a pack built from the reviewed source and toolchain, never a random downloaded JS file.
const [packArg,wavArg,language,expected,...flags]=process.argv.slice(2);
if(!packArg||!wavArg||!['en','fr'].includes(language)||!expected||!flags.includes('--reviewed-development-pack'))throw Error('Usage: portable node --experimental-strip-types scripts/validate-dictation-runtime.mjs <reviewed-pack-directory> <fictional-pcm16-16k-mono.wav> <en|fr> <expected words> --reviewed-development-pack');
if(Object.values(os.networkInterfaces()).some(list=>list?.some(address=>!address.internal)))throw Error('Disconnect external network interfaces before the genuine offline test');
const pack=fs.realpathSync(packArg),approvedRoot=fs.realpathSync('release-prep/dictation');
if(pack!==approvedRoot&&!pack.startsWith(approvedRoot+path.sep))throw Error('Use the reviewed development runtime directory');
const actual=fs.readdirSync(pack).sort();if(actual.length!==DICTATION_RUNTIME_FILES.length||actual.some((name,index)=>name!==[...DICTATION_RUNTIME_FILES].sort()[index]))throw Error('Unexpected speech runtime files');
const files={};
for(const name of DICTATION_RUNTIME_FILES){
  const filename=path.join(pack,name),stat=fs.lstatSync(filename);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size<1||stat.size>256*1024**2)throw Error('Invalid runtime asset '+name);
  files[name]=createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
}
if(files['ggml-tiny.bin']!==DICTATION_MODEL.sha256)throw Error('Speech model hash mismatch');
if(files['worker.mjs']!==createHash('sha256').update(fs.readFileSync('native/dictation/worker.mjs')).digest('hex'))throw Error('Unexpected speech worker');
const wavPath=fs.realpathSync(wavArg),wavStat=fs.lstatSync(wavPath);
if(!wavStat.isFile()||wavStat.size>DICTATION_MAX_SAMPLES*2+65536)throw Error('Invalid bounded test recording');
const wav=fs.readFileSync(wavPath);
function readWav(data){
  if(data.length<44||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,12)!=='WAVE')throw Error('Expected RIFF/WAVE');
  let format,pcm;
  for(let i=12;i+8<=data.length;){const tag=data.toString('ascii',i,i+4),size=data.readUInt32LE(i+4),start=i+8;if(start+size>data.length)throw Error('Truncated WAV');
    if(tag==='fmt '&&size>=16)format=[data.readUInt16LE(start),data.readUInt16LE(start+2),data.readUInt32LE(start+4),data.readUInt16LE(start+14)];
    if(tag==='data')pcm=data.subarray(start,start+size);i=start+size+(size%2);}
  if(JSON.stringify(format)!=='[1,1,16000,16]'||!pcm||pcm.length%2||pcm.length<3200||pcm.length>DICTATION_MAX_SAMPLES*2)throw Error('Use a mono PCM16 16 kHz WAV, 0.1-20 seconds');
  const out=new Int16Array(pcm.length/2);for(let i=0;i<out.length;i++)out[i]=pcm.readInt16LE(i*2);return out;
}
const pcm=readWav(wav);wav.fill(0);
const started=performance.now();
const worker=new Worker(path.join(pack,'worker.mjs'),{workerData:{language,pcm,fixtureDiagnostics:flags.includes('--report-fixture-text')},transferList:[pcm.buffer],env:{},execArgv:[],stdout:true,stderr:true});
worker.stdout?.resume();worker.stderr?.resume();
let result;
try{
  result=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Transcription timed out')),120000);
    worker.once('message',data=>{clearTimeout(timer);resolve(data);});worker.once('error',error=>{clearTimeout(timer);reject(error);});worker.once('exit',()=>{clearTimeout(timer);reject(Error('Speech worker exited without a transcript'));});});
}finally{await worker.terminate();}
const normal=value=>value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
if(flags.includes('--report-fixture-text'))console.log(JSON.stringify({fictionalFixtureTranscript:typeof result?.text==='string'?result.text.slice(0,4000):null,fixtureDiagnostic:result?.fixtureDiagnostic??null}));
if(typeof result?.text!=='string'||!normal(result.text).includes(normal(expected)))throw Error('Offline transcription did not match the fictional expected speech');
console.log(JSON.stringify({status:'PASS',platform:process.platform+'-'+process.arch,language,elapsedMs:Math.round(performance.now()-started),files},null,2));
