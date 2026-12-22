import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {OLLAMA_PORTABLE_PIN as pin} from '../packages/contracts/pinned-ollama.ts';
const directory=path.resolve('test-output/phase05b-downloads');fs.mkdirSync(directory,{recursive:true});
const archive=path.join(directory,'ollama-windows-amd64-v'+pin.version+'.zip'),partial=archive+'.partial',metadata=archive+'.json';
const MAX=3*1024**3;
async function digest(file){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function fetchAsset(offset,signal,end){
  let url=new URL(pin.url);
  for(let i=0;i<5;i++){
    const response=await fetch(url,{signal,redirect:'manual',credentials:'omit',headers:{'Accept-Encoding':'identity',...(offset||end!==undefined?{Range:'bytes='+offset+'-'+(end??'')}:{})}});
    if(response.status<300||response.status>=400||response.status===304)return response;
    const location=response.headers.get('location');await response.body?.cancel();
    if(!location)throw Error('Missing asset redirect');
    url=new URL(location,url);
    if(url.protocol!=='https:'||url.username||url.password||url.port||!['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname))throw Error('Unexpected asset redirect host');
  }
  throw Error('Too many redirects');
}
async function attempt(){
  if(fs.existsSync(archive)){if(await digest(archive)!==pin.sha256)throw Error('Existing archive digest mismatch');return;}
  let offset=fs.existsSync(partial)?fs.statSync(partial).size:0,total=null;
  if(offset){const previous=JSON.parse(fs.readFileSync(metadata,'utf8'));if(previous.sha256!==pin.sha256||previous.url!==pin.url||!Number.isSafeInteger(previous.total)||previous.total>MAX||offset>previous.total)throw Error('Partial file identity mismatch');total=previous.total;}
  if(total!==null&&offset===total){if(await digest(partial)===pin.sha256){fs.renameSync(partial,archive);return;}fs.unlinkSync(partial);offset=0;total=null;}
  const controller=new AbortController();let idle;
  const refresh=()=>{clearTimeout(idle);idle=setTimeout(()=>controller.abort(),20000);};
  refresh();try{
    const response=await fetchAsset(offset,controller.signal);
    try{
      if(response.status===206){const match=response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);if(!match||Number(match[1])!==offset||Number(match[2])!==Number(match[3])-1||(total!==null&&Number(match[3])!==total))throw Error('Invalid resume range');total=Number(match[3]);}
      else if(response.status===200){if(offset){fs.unlinkSync(partial);offset=0;}total=Number(response.headers.get('content-length'));}
      else throw Error('Official download HTTP '+response.status);
      if(!Number.isSafeInteger(total)||total!==pin.bytes||total>MAX||!response.body)throw Error('Invalid official archive size');
      fs.writeFileSync(metadata,JSON.stringify({url:pin.url,sha256:pin.sha256,total}),{flag:'w'});
      const fd=fs.openSync(partial,offset?'a':'wx');let count=offset,last=Date.now();
      try{for await(const chunk of response.body){refresh();if(count+chunk.length>total)throw Error('Archive exceeds expected size');let written=0;while(written<chunk.length){const n=fs.writeSync(fd,chunk,written,chunk.length-written);if(n<=0)throw Error('Storage write failed');written+=n;}count+=chunk.length;if(Date.now()-last>5000){console.log('Received',count,'/',total);last=Date.now();}}}
      finally{try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
      if(count!==total)throw Error('Interrupted archive transfer');
    }finally{await response.body?.cancel().catch(()=>{});}
  }finally{clearTimeout(idle);}
  const actual=await digest(partial);if(actual!==pin.sha256){fs.unlinkSync(partial);throw Error('Published SHA-256 mismatch');}
  fs.renameSync(partial,archive);
}
async function downloadParallel(){
  if(fs.existsSync(archive)){if(await digest(archive)!==pin.sha256)throw Error('Existing archive digest mismatch');return;}
  const rangeManifest=archive+'.ranges.json';
  const prefix=fs.existsSync(partial)?fs.statSync(partial).size:0;
  if(prefix){const previous=JSON.parse(fs.readFileSync(metadata,'utf8'));if(previous.sha256!==pin.sha256||previous.url!==pin.url||previous.total!==pin.bytes||prefix>pin.bytes)throw Error('Partial file identity mismatch');}
  let ranges;
  if(fs.existsSync(rangeManifest)){
    const existing=JSON.parse(fs.readFileSync(rangeManifest,'utf8'));
    if(existing.sha256!==pin.sha256||existing.prefix!==prefix||existing.total!==pin.bytes)throw Error('Segmented transfer identity mismatch');
    ranges=existing.ranges;
  }else{
    ranges=[];for(let start=prefix;start<pin.bytes;start+=64*1024**2)ranges.push({start,end:Math.min(pin.bytes-1,start+64*1024**2-1)});
    fs.writeFileSync(rangeManifest,JSON.stringify({sha256:pin.sha256,prefix,total:pin.bytes,ranges}),{flag:'wx'});
  }
  let cursor=prefix;for(const range of ranges){if(range.start!==cursor||range.end<range.start||range.end>=pin.bytes)throw Error('Invalid range manifest');cursor=range.end+1;}if(cursor!==pin.bytes)throw Error('Incomplete range manifest');
  const segment=range=>archive+'.range-'+range.start+'-'+range.end+'.partial';
  const safeSize=file=>{if(!fs.existsSync(file))return 0;const stat=fs.lstatSync(file);if(!stat.isFile()||stat.nlink!==1)throw Error('Unsafe partial file');return stat.size;};
  const counters=ranges.map(range=>safeSize(segment(range)));
  let next=0;const failures=[];let last=Date.now(),lastBytes=prefix+counters.reduce((a,b)=>a+b,0),systemicFailures=0;
  const concurrency=process.argv.includes('--single-range')?1:2;
  console.log('Resuming verified archive identity with',prefix,'prefix bytes and',ranges.length,'bounded ranges');
  const progress=setInterval(()=>{const bytes=prefix+counters.reduce((a,b)=>a+b,0);const now=Date.now();console.log('Received',bytes,'/',pin.bytes,'rate',Math.round((bytes-lastBytes)/((now-last)/1000)),'bytes/s');lastBytes=bytes;last=now;},15000);
  async function transfer(index){
    const range=ranges[index],file=segment(range),size=range.end-range.start+1;
    for(let attempt=1;attempt<=3;attempt++){
      const length=safeSize(file);if(length>size)throw Error('Partial range exceeds expected length');if(length===size)return;
      const start=range.start+length,controller=new AbortController();let timer;
      const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(),30000);};refresh();
      try{
        const response=await fetchAsset(start,controller.signal,range.end);
        try{
          if(response.status!==206||response.headers.get('content-range')!==`bytes ${start}-${range.end}/${pin.bytes}`||!response.body)throw Error('Exact HTTP range was not returned: '+response.status);
          const declared=response.headers.get('content-length');if(declared!==null&&Number(declared)!==size-length)throw Error('Range size mismatch');
          const fd=fs.openSync(file,length?'a':'wx');let received=length;counters[index]=length;
          try{for await(const bytes of response.body){refresh();if(received+bytes.length>size)throw Error('Range overflow');let written=0;while(written<bytes.length){const n=fs.writeSync(fd,bytes,written,bytes.length-written);if(n<=0)throw Error('Storage write failed');written+=n;}received+=bytes.length;counters[index]=received;systemicFailures=0;}}
          finally{try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
          if(received!==size)throw Error('Interrupted range');return;
        }finally{await response.body?.cancel().catch(()=>{});}
      }catch(error){const detail=String(error.message??error)+(error.cause?.code?' ('+error.cause.code+')':'');console.error('Range',index+1,'attempt',attempt,detail);if(attempt===3){systemicFailures++;failures.push({range,attempt,error:detail,received:safeSize(file)});return;}await new Promise(resolve=>setTimeout(resolve,attempt*2000));}
      finally{clearTimeout(timer);}
    }
  }
  try{await Promise.all(Array.from({length:Math.min(concurrency,ranges.length)},async()=>{while(next<ranges.length&&systemicFailures<2){const index=next++;await transfer(index);}}));}
  finally{clearInterval(progress);}
  fs.writeFileSync(path.join(directory,'range-acquisition-evidence.json'),JSON.stringify({sha256:pin.sha256,prefix,total:pin.bytes,ranges:ranges.map((range,i)=>({...range,received:counters[i]})),failures},null,2));
  if(failures.length||counters.some((count,i)=>count!==ranges[i].end-ranges[i].start+1))throw Error('Some ranges remain incomplete; rerun --parallel to resume them');
  const assembled=archive+'.assembling';if(fs.existsSync(assembled))fs.unlinkSync(assembled);
  const fd=fs.openSync(assembled,'wx'),hash=createHash('sha256');let bytes=0;
  try{for(const file of [...(prefix?[partial]:[]),...ranges.map(segment)])for await(const chunk of fs.createReadStream(file)){let position=0;while(position<chunk.length){const count=fs.writeSync(fd,chunk,position,chunk.length-position);if(count<=0)throw Error('Archive assembly write failed');position+=count;}hash.update(chunk);bytes+=chunk.length;}fs.fsyncSync(fd);}
  finally{fs.closeSync(fd);}
  if(bytes!==pin.bytes||hash.digest('hex')!==pin.sha256){fs.unlinkSync(assembled);throw Error('Assembled archive SHA-256 mismatch; retain segments for investigation');}
  fs.renameSync(assembled,archive);
  for(const file of [...(prefix?[partial]:[]),...ranges.map(segment)])fs.unlinkSync(file);
  console.log('Verified assembled official archive',bytes,pin.sha256);
}
if(process.argv.includes('--parallel')){await downloadParallel();process.exit(0);}
const evidence=[];
for(let i=1;i<=3;i++){
  try{await attempt();evidence.push({attempt:i,result:'PASS',bytes:fs.statSync(archive).size,sha256:pin.sha256});console.log('Verified archive',archive);break;}
  catch(error){evidence.push({attempt:i,result:'FAIL',error:String(error.message??error),partialBytes:fs.existsSync(partial)?fs.statSync(partial).size:0});console.error('Attempt',i,error.message);if(i<3)await new Promise(resolve=>setTimeout(resolve,2000*i));}
}
fs.writeFileSync(path.join(directory,'acquisition-evidence.json'),JSON.stringify({version:pin.version,evidence},null,2));
if(evidence.at(-1)?.result!=='PASS')process.exitCode=1;
