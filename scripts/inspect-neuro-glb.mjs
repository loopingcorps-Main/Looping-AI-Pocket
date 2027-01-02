// Development-only GLB metadata inspection. Does not execute or decode meshes.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const fail=message=>{throw new Error(message);};
const index=(items,i,label)=>Number.isInteger(i)&&i>=0&&i<items.length?items[i]:fail(`Invalid ${label} index`);
const int=(n,label)=>Number.isSafeInteger(n)&&n>=0?n:fail(`Invalid ${label}`);

function imageDimensions(bytes,mime){
  if(mime==='image/png'&&bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR')return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  if(mime==='image/jpeg'&&bytes.length>=4&&bytes.readUInt16BE(0)===0xffd8){
    for(let i=2;i<bytes.length;){
      if(bytes[i++]!==255)break;
      while(i<bytes.length&&bytes[i]===255)i++;
      const marker=bytes[i++];
      if(marker===0xd9||marker===0xda||i+2>bytes.length)break;
      const len=bytes.readUInt16BE(i);
      if(len<2||i+len>bytes.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=8)return {width:bytes.readUInt16BE(i+5),height:bytes.readUInt16BE(i+3)};
      i+=len;
    }
  }
  return {width:null,height:null};
}

export function inspectGlb(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<20||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)fail('Invalid GLB 2 header');
  let json=null,bin=null;
  for(let i=12;i<bytes.length;){
    if(i+8>bytes.length)fail('Truncated chunk header');
    const length=bytes.readUInt32LE(i),type=bytes.readUInt32LE(i+4),start=i+8,end=start+length;
    if(length%4||end>bytes.length)fail('Invalid GLB chunk length');
    if(i===12&&type!==0x4e4f534a)fail('First chunk must be JSON');
    if(type===0x4e4f534a){if(json)fail('Duplicate JSON chunk');json=JSON.parse(bytes.toString('utf8',start,end));}
    if(type===0x004e4942){if(bin)fail('Duplicate binary chunk');bin=bytes.subarray(start,end);}
    i=end;
  }
  if(json?.asset?.version!=='2.0'||!Array.isArray(json.meshes))fail('Missing GLB asset metadata or meshes');
  // A portable character must contain its own bytes and never resolve a URI.
  if((json.buffers||[]).some(b=>b.uri!==undefined)||(json.images||[]).some(i=>i.uri!==undefined))fail('External or URI-based asset data is not allowed');
  if(!json.buffers?.length||!bin||int(json.buffers[0].byteLength,'buffer byte length')>bin.length)fail('Embedded binary buffer missing or truncated');
  // Meshopt may declare a virtual, URI-less fallback buffer whose views are
  // reconstructed from compressed ranges in buffer 0, not stored in the BIN.
  for(const b of json.buffers.slice(1))if(b.extensions?.EXT_meshopt_compression?.fallback!==true)fail('Unexpected non-embedded buffer');
  const accessors=json.accessors||[],views=json.bufferViews||[];
  for(const v of views){
    const b=index(json.buffers,v.buffer,'view buffer');
    if(int(v.byteOffset??0,'view offset')+int(v.byteLength,'view length')>int(b.byteLength,'buffer size'))fail('Buffer view exceeds declared buffer');
    if(v.buffer!==0){
      const c=v.extensions?.EXT_meshopt_compression;
      if(!c||c.buffer!==0||int(c.byteOffset??0,'compressed offset')+int(c.byteLength,'compressed length')>json.buffers[0].byteLength)fail('Missing or invalid Meshopt data range');
    }
  }
  let triangles=0,vertexAccessorCount=0,primitiveCount=0;
  for(const mesh of json.meshes)for(const p of mesh.primitives||[]){
    const pos=index(accessors,p.attributes?.POSITION,'POSITION accessor');
    const vertices=int(pos.count,'vertex count');
    const count=p.indices===undefined?vertices:int(index(accessors,p.indices,'index accessor').count,'index count');
    const mode=p.mode??4;
    if(mode===4&&count%3!==0)fail('Invalid triangle index count');
    triangles+=mode===4?count/3:[5,6].includes(mode)?Math.max(0,count-2):0;
    vertexAccessorCount+=vertices;primitiveCount++;
  }
  const textures=(json.images||[]).map(i=>{
    const v=index(views,i.bufferView,'image buffer view');
    const offset=int(v.byteOffset??0,'image offset'),length=int(v.byteLength,'image length');
    if(v.buffer!==0||offset+length>json.buffers[0].byteLength)fail('Image data outside embedded binary buffer');
    return {mimeType:i.mimeType??null,bytes:length,...imageDimensions(bin.subarray(offset,offset+length),i.mimeType)};
  });
  const skins=(json.skins||[]).map(s=>({name:s.name??null,joints:s.joints?.length??0}));
  const animations=(json.animations||[]).map(a=>{
    // Duration is based on declared input-accessor bounds, not proof of decoded keys.
    const ranges=(a.samplers||[]).map(s=>index(accessors,s.input,'animation input accessor')).map(x=>[x.min?.[0],x.max?.[0]]);
    const valid=ranges.length>0&&ranges.every(([min,max])=>Number.isFinite(min)&&Number.isFinite(max)&&max>=min);
    return {name:a.name??null,channels:a.channels?.length??0,durationSeconds:valid?Math.max(...ranges.map(r=>r[1]))-Math.min(...ranges.map(r=>r[0])):null};
  });
  return {format:'glTF 2.0 binary',bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),generator:json.asset.generator??null,meshCount:json.meshes.length,primitiveCount,triangles,vertexAccessorCount,materialCount:json.materials?.length??0,textures,skins,animations,skinnedNodeCount:(json.nodes||[]).filter(n=>n.skin!==undefined).length,extensionsRequired:json.extensionsRequired||[],hasEmissive:(json.materials||[]).some(m=>!!m.emissiveTexture||(m.emissiveFactor||[]).some(v=>v>0)),withinTripoRigFaceLimit:triangles>0&&triangles<=100000,validation:'structural metadata only; mesh/animation decoding and visual checks not run'};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const filename=process.argv[2];
    if(!filename)fail('Usage: node scripts/inspect-neuro-glb.mjs <model.glb>');
    const stat=fs.lstatSync(filename);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)fail('Expected local GLB file no larger than 100 MiB');
    console.log(JSON.stringify(inspectGlb(fs.readFileSync(filename)),null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
