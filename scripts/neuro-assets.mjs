import fs from 'node:fs';
import path from 'node:path';
const required=['idle','walking','reading','searching','thinking','working','success','error','sleeping'];
const optional=['folder','cancelled','embedding','summarising','idle_look','wake_up','listening','turn','wave','refusal'];
const sig=Buffer.from([137,80,78,71,13,10,26,10]);
export function loadNeuroAssets(root='art/neuro'){
  const manifest=path.join(root,'clips.json');
  if(!fs.existsSync(manifest))return null;
  const read=(file,limit)=>{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>limit)throw new Error('Invalid NEURO asset: '+path.basename(file));
    return fs.readFileSync(file);
  };
  const input=JSON.parse(read(manifest,16000).toString('utf8').replace(/^\uFEFF/,''));
  if(input.version!==1||!input.clips||typeof input.clips!=='object'||Array.isArray(input.clips)||required.some(name=>!Object.hasOwn(input.clips,name))||
    Object.keys(input.clips).some(name=>!required.includes(name)&&!optional.includes(name)))throw new Error('NEURO clips manifest is incomplete or invalid');
  const clips={};let total=0,decoded=0,frameSize=0;
  if(fs.lstatSync(path.join(root,'clips')).isSymbolicLink())throw new Error('NEURO clips directory must be local');
  for(const [name,clip] of Object.entries(input.clips)){
    if(!clip||!Number.isInteger(clip.frames)||clip.frames<2||clip.frames>24||!Number.isInteger(clip.fps)||clip.fps<1||clip.fps>20||
      (clip.bakedProps!==undefined&&typeof clip.bakedProps!=='boolean')||(clip.oneShot!==undefined&&typeof clip.oneShot!=='boolean'))throw new Error('Invalid NEURO clip timing: '+name);
    const png=read(path.join(root,'clips',name+'.png'),2*1024*1024);
    if(png.length<45||!png.subarray(0,8).equals(sig)||png.readUInt32BE(8)!==13||png.toString('ascii',12,16)!=='IHDR')throw new Error('Invalid NEURO PNG: '+name);
    const width=png.readUInt32BE(16),height=png.readUInt32BE(20);
    if(height<64||height>256||width!==height*clip.frames||png[24]!==8||png[25]!==6||png[26]!==0||png[27]!==0||png[28]!==0)throw new Error('NEURO requires square frames, un-interlaced 8-bit RGBA PNG: '+name);
    if(frameSize&&height!==frameSize)throw new Error('NEURO frames must share a fixed camera canvas');
    frameSize=height;total+=png.length;decoded+=width*height*4;
    if(decoded>48*1024*1024)throw new Error('NEURO decoded frame set exceeds 48 MiB');
    if(total>8*1024*1024)throw new Error('NEURO clip set exceeds 8 MiB');
    clips[name]={frames:clip.frames,fps:clip.fps,bakedProps:clip.bakedProps===true,oneShot:clip.oneShot===true,src:'data:image/png;base64,'+png.toString('base64')};
  }
  return clips;
}
