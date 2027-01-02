import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectGlb} from '../scripts/inspect-neuro-glb.mjs';

function glb(document,bin=Buffer.alloc(24)){
  const data=Buffer.from(JSON.stringify(document));
  const json=Buffer.concat([data,Buffer.alloc((4-data.length%4)%4,0x20)]);
  const header=Buffer.alloc(12);header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);
  const chunk=(buffer,type)=>{const h=Buffer.alloc(8);h.writeUInt32LE(buffer.length);h.writeUInt32LE(type,4);return Buffer.concat([h,buffer]);};
  const out=Buffer.concat([header,chunk(json,0x4e4f534a),chunk(bin,0x004e4942)]);out.writeUInt32LE(out.length,8);return out;
}
const doc=()=>({asset:{version:'2.0'},buffers:[{byteLength:24}],bufferViews:[{buffer:0,byteLength:24}],accessors:[{count:3},{count:3},{count:2,min:[0],max:[1.25]}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],nodes:[{mesh:0,skin:0}],skins:[{joints:[0,1]}],animations:[{name:'idle',samplers:[{input:2}],channels:[{}]}]});
test('development inspector reports metadata without claiming animation playback',()=>{
  const report=inspectGlb(glb(doc()));
  assert.equal(report.triangles,1);assert.equal(report.skinnedNodeCount,1);assert.equal(report.skins[0].joints,2);
  assert.equal(report.animations[0].durationSeconds,1.25);assert.equal(report.withinTripoRigFaceLimit,true);
  assert.match(report.validation,/not run/);
});
test('inspector handles URI-less Meshopt fallback and refuses invalid compressed ranges',()=>{
  const j=doc();j.buffers.push({byteLength:48,extensions:{EXT_meshopt_compression:{fallback:true}}});
  j.bufferViews.push({buffer:1,byteLength:48,extensions:{EXT_meshopt_compression:{buffer:0,byteOffset:0,byteLength:8}}});
  assert.equal(inspectGlb(glb(j)).triangles,1);
  j.bufferViews[1].extensions.EXT_meshopt_compression.byteLength=25;
  assert.throws(()=>inspectGlb(glb(j)),/invalid Meshopt data range/);
});
test('inspector rejects URI-based assets and truncated GLBs',()=>{
  const j=doc();j.buffers[0].uri='https://example.invalid/model.bin';
  assert.throws(()=>inspectGlb(glb(j)),/URI-based/);
  const data=glb(doc());assert.throws(()=>inspectGlb(data.subarray(0,-1)),/Invalid GLB 2 header/);
});
