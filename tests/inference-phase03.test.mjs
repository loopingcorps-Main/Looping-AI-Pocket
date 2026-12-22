import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Workspace } from '../packages/domain/workspace.ts';
import { parseGguf, inspectModel, discoverModels } from '../packages/domain/gguf.ts';
import { inferenceSettings, verifyRuntime } from '../packages/domain/llama-runtime.ts';
import { announcedLoopbackPort, LocalLlamaEngine } from '../packages/domain/llama-engine.ts';
import { readCompletionStream } from '../packages/domain/inference-stream.ts';
import { spawnOwnedProcess, stopOwnedProcess, awaitOwnedReadiness } from '../packages/domain/engine-process.ts';
import { HardwareMonitor, emptyGraphics } from '../packages/domain/hardware.ts';

const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;};
const string=s=>Buffer.concat([u64(Buffer.byteLength(s)),Buffer.from(s)]);
function fixture(architecture='qwen2', template=true) {
  const fields={'general.architecture':architecture,'general.file_type':15,'qwen2.context_length':32768,'qwen2.block_count':28,'qwen2.attention.head_count':12,'qwen2.attention.head_count_kv':2,'qwen2.embedding_length':1536};
  if(template)fields['tokenizer.chat_template']='fixture only';
  const parts=[Buffer.from('GGUF'),u32(3),u64(1),u64(Object.keys(fields).length)];
  for(const [key,value] of Object.entries(fields))parts.push(string(key),u32(typeof value==='string'?8:4),typeof value==='string'?string(value):u32(value));
  parts.push(string('fixture.weight'),u32(1),u64(4),u32(0),u64(0));
  const header=Buffer.concat(parts);
  return Buffer.concat([header,Buffer.alloc((32-header.length%32)%32+16)]);
}
function workspace(t,profile='personal') {
  const base=path.resolve('test-output');fs.mkdirSync(base,{recursive:true});
  const root=fs.mkdtempSync(path.join(base,'phase03-controlled-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile}));
  const ws=new Workspace(root);ws.initialize();return ws;
}
test('GGUF parser validates structure and rejects unsupported/truncated inputs',()=>{
  const data=fixture();const model=parseGguf(data,data.length,'models/test.gguf');
  assert.equal(model.quantization,'Q4_K_M');assert.equal(model.parameters,4);assert.equal(model.contextLength,32768);
  assert.throws(()=>parseGguf(data.subarray(0,16),data.length,'models/test.gguf'));
  assert.throws(()=>parseGguf(data,data.length-1,'models/test.gguf'),/truncated/);
  assert.throws(()=>parseGguf(fixture('unknown'),10000,'models/test.gguf'),/architecture/);
  assert.throws(()=>parseGguf(fixture('qwen2',false),10000,'models/test.gguf'),/template/);
});
test('local discovery records invalid GGUF, ignores partial files and computes digest',async t=>{
  const ws=workspace(t);const data=fixture();
  fs.writeFileSync(ws.resolve('models/test.gguf',true),data);
  fs.writeFileSync(ws.resolve('models/bad.gguf',true),'bad');
  fs.writeFileSync(ws.resolve('models/download.partial',true),data);
  const found=await discoverModels(ws);
  assert.equal(found.models.length,1);assert.equal(found.rejectedModels.length,1);
  assert.equal((await inspectModel(ws,'models/test.gguf',true)).sha256,createHash('sha256').update(data).digest('hex'));
  await assert.rejects(inspectModel(ws,'models/../bad.gguf',true));
});
test('memory budgets and profile constraints reject unsafe settings',()=>{
  const sample=new HardwareMonitor().sample(emptyGraphics(),null);
  sample.memory={totalBytes:16*1024**3,freeBytes:8*1024**3};
  const data=fixture();const model={...parseGguf(data,data.length,'models/test.gguf'),sizeBytes:1117320736};
  const settings=inferenceSettings(model,sample,'cpu-only','CPU');
  assert.equal(settings.gpuLayers,0);assert.equal(settings.estimatedKvBytes,28*2048*2*256*2);
  assert.throws(()=>inferenceSettings(model,sample,'cpu-only','CUDA'),/requires CPU/);
  sample.memory.freeBytes=512*1024**2;
  assert.throws(()=>inferenceSettings(model,sample,'automatic','CPU'),/Insufficient/);
});
test('busy high-RAM host can use a bounded low-memory CPU session without exhausting OS reserve',()=>{
  const sample=new HardwareMonitor().sample(emptyGraphics(),null),GIB=1024**3;
  sample.memory={totalBytes:32*GIB,freeBytes:Math.floor(3.4*GIB)};
  const data=fixture(),model={...parseGguf(data,data.length,'models/test.gguf'),sizeBytes:1117320736};
  const settings=inferenceSettings(model,sample,'cpu-only','CPU',2048);
  assert.equal(settings.profile,'low-memory');assert.equal(settings.context,1024);assert.ok(settings.threads<=2);assert.ok(sample.memory.freeBytes-settings.estimatedRamBytes>=GIB);
  sample.memory.freeBytes=Math.floor(2.77*GIB);assert.equal(inferenceSettings(model,sample,'cpu-only','CPU',2048).context,1024);
  sample.memory.freeBytes=2*GIB;assert.throws(()=>inferenceSettings(model,sample,'automatic','CPU'),/Insufficient/);
  sample.memory.freeBytes=null;assert.throws(()=>inferenceSettings(model,sample,'low-memory','CPU'),/Insufficient/);
});
test('stream protocol handles split UTF-8 and reports actual supplied timing fields',async()=>{
  const bytes=Buffer.from('data: {"choices":[{"delta":{"content":"é"}}]}\n\ndata: {"timings":{"predicted_n":1,"predicted_per_second":12}}\n\ndata: [DONE]\n\n');
  let text='',timings;
  async function* chunks(){for(const byte of bytes)yield Uint8Array.of(byte);}
  await readCompletionStream(chunks(),delta=>text+=delta,value=>timings=value);
  assert.equal(text,'é');assert.equal(timings.tokensPerSecond,12);
  await assert.rejects(readCompletionStream((async function*(){yield Buffer.from('data: {}\n');})(),()=>{},()=>{}),/before completion/);
  assert.equal(announcedLoopbackPort('listening on http://localhost:12345\n'),12345);
  assert.equal(announcedLoopbackPort('listening on http://0.0.0.0:12345\n'),null);
  assert.equal(announcedLoopbackPort('listening on http://127.0.0.1:99999\n'),null);
});
test('owned child timeout terminates actual controlled process and observes closure',async()=>{
  const record=spawnOwnedProcess(process.execPath,['-e','setInterval(()=>{},1000)'],process.cwd(),process.env,()=>{});
  try{await assert.rejects(awaitOwnedReadiness(record,300,new AbortController().signal,async()=>false),/timed out/);}
  finally{await stopOwnedProcess(record);}
  assert.equal(record.done,true);
});
test('owned crashing child fails readiness and is closed',async()=>{
  const record=spawnOwnedProcess(process.execPath,['-e','process.exit(7)'],process.cwd(),process.env,()=>{});
  try{await assert.rejects(awaitOwnedReadiness(record,3000,new AbortController().signal,async()=>false),/exited/);}
  finally{await stopOwnedProcess(record);}
  assert.equal(record.child.exitCode,7);assert.equal(record.done,true);
});
test('missing runtime fails closed and institutional profile remains locked',async t=>{
  const ws=workspace(t);fs.writeFileSync(ws.resolve('models/test.gguf',true),fixture());
  const engine=new LocalLlamaEngine(ws);await engine.scan();
  const sample=new HardwareMonitor().sample(emptyGraphics(),null);
  await assert.rejects(verifyRuntime(ws,'CPU'));
  const result=await engine.load('models/test.gguf','CPU',sample,'cpu-only');
  assert.equal(result.state,'error');assert.equal(result.enginePid,null);
  assert.equal((await engine.unload()).state,'stopped');
  const institution=new LocalLlamaEngine(workspace(t,'institutional'));
  await assert.rejects(institution.scan(),/locked/);assert.deepEqual(institution.status().runtimeCandidates,[]);
});
test('Windows signed and unsigned application-control exit codes identify the same blocker',async()=>{
  for(const exitCode of [-1058471934,3236495362]){
    const record={child:{exitCode,signalCode:null},done:true,failed:null,log:''};
    await assert.rejects(awaitOwnedReadiness(record,1000,new AbortController().signal,async()=>false),/Windows blocked an engine dependency/);
  }
});
