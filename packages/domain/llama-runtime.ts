import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { PINNED_RUNTIMES } from '../contracts/pinned-llama.ts';
import type { BackendId, HardwareSnapshot, PerformanceProfile } from '../contracts/hardware.ts';
import type { InferenceSettings, LocalModel, RuntimeCandidate } from '../contracts/inference.ts';
import { assessBackends, recommendInference } from './hardware.ts';
import type { Workspace } from './workspace.ts';
const GIB=1024**3;
export type RuntimePin = {platform:string;architecture:string;backend:BackendId;version:string;directory:string;executable:string;files:Readonly<Record<string,string>>};
const pins:readonly RuntimePin[]=PINNED_RUNTIMES;
export function runtimeCandidates(workspace: Workspace, verified: ReadonlySet<BackendId> = new Set()): RuntimeCandidate[] {
  return pins.filter(pin=>pin.platform===process.platform&&pin.architecture===process.arch).map(pin=>{
    const relativeExecutable=`${pin.directory}/${pin.executable}`;
    let installed=false;
    try{installed=fs.lstatSync(workspace.resolve(relativeExecutable)).isFile();}catch{/* absent or unsafe */}
    return {backend:pin.backend,version:pin.version,relativeExecutable,installed,verified:installed&&verified.has(pin.backend)};
  });
}
export async function verifyRuntime(workspace: Workspace, backend: BackendId, signal?:AbortSignal): Promise<{ pin:RuntimePin; executable:string; directory:string }> {
  const pin=pins.find(item=>item.platform===process.platform&&item.architecture===process.arch&&item.backend===backend);
  if(!pin)throw new Error(`No pinned ${backend} runtime for this platform`);
  const directory=workspace.resolve(pin.directory);
  const entries=fs.readdirSync(directory,{withFileTypes:true});
  for(const entry of entries) {
    if(entry.isDirectory()&&backend==='CPU'&&['cuda','vulkan'].includes(entry.name))continue;
    if(!entry.isFile()||!Object.hasOwn(pin.files,entry.name))throw new Error('Unapproved runtime file: '+entry.name);
  }
  for(const [name,expected] of Object.entries(pin.files)) {
    const file=workspace.resolve(`${pin.directory}/${name}`),before=fs.lstatSync(file);
    if(!before.isFile())throw new Error('Missing runtime file: '+name);
    signal?.throwIfAborted(); const digest=createHash('sha256'); for await(const chunk of fs.createReadStream(file,{signal}))digest.update(chunk);
    const after=fs.lstatSync(workspace.resolve(`${pin.directory}/${name}`));
    if(digest.digest('hex')!==expected||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw new Error('Runtime integrity verification failed: '+name);
  }
  return {pin,directory,executable:workspace.resolve(`${pin.directory}/${pin.executable}`)};
}
export function inferenceSettings(model: LocalModel, hardware: HardwareSnapshot, profile: PerformanceProfile, backend: BackendId, contextLimit?:number): InferenceSettings {
  const recommendation=recommendInference(hardware,profile);
  if(contextLimit!==undefined&&(!Number.isSafeInteger(contextLimit)||contextLimit<256||contextLimit>model.contextLength))throw new Error('Invalid model context limit');
  const limit=Math.min(recommendation.contextTokens,model.contextLength,contextLimit??model.contextLength);
  const cpuReserve=512*1024**2;
  const kvPerToken=model.layers*model.kvHeads*(model.keyLength+model.valueLength)*2;
  const budget=recommendation.estimatedMemoryBudgetBytes;
  // CPU low-memory sessions use smaller context only when the measured budget demands it.
  // Keep a useful minimum for the assistant's system prompt and bounded response.
  const affordable=budget===null||kvPerToken<=0?0:Math.floor((budget-model.sizeBytes-cpuReserve)/kvPerToken/256)*256;
  const context=recommendation.effectiveProfile==='low-memory'&&backend==='CPU'?Math.min(limit,affordable):limit;
  if(recommendation.effectiveProfile==='low-memory'&&backend==='CPU'&&context<Math.min(limit,512))throw new Error('Insufficient measured system memory for model and context');
  if(context<256||model.layers<1)throw new Error('Unsupported model context or layer count');
  const kv=Math.ceil(kvPerToken*context);
  // Conservatively reserve full model and KV in system RAM even with GPU offload.
  const required=model.sizeBytes+kv+cpuReserve;
  if(!Number.isSafeInteger(required)||recommendation.estimatedMemoryBudgetBytes===null||required>recommendation.estimatedMemoryBudgetBytes)throw new Error('Insufficient measured system memory for model and context');
  let gpuLayers=0,gpuBytes=0;
  if(backend!=='CPU') {
    if(profile==='cpu-only'||profile==='low-memory'||recommendation.effectiveProfile==='low-memory')throw new Error('Selected profile requires CPU inference');
    if(!assessBackends(hardware).some(candidate=>candidate.name===backend&&candidate.state==='candidate'))throw new Error('Selected accelerator is not detected');
    // Use only the measured per-device dedicated budget for NVIDIA. Vulkan must explicitly use the measured NVIDIA device;
    // on other hardware only CPU can be safely validated until a reliable native memory probe exists.
    const available=hardware.nvidia.state==='measured' ? hardware.nvidia.devices.flatMap(device=>device.dedicatedMemoryBytes!==null&&device.usedMemoryBytes!==null ? [Math.max(0,device.dedicatedMemoryBytes-device.usedMemoryBytes-Math.max(GIB,device.dedicatedMemoryBytes*0.15))] : []) : [];
    // Until device-to-driver mapping is proven, use the smallest measured budget, never a larger different card.
    const budget=available.length&&available.length===hardware.nvidia.devices.length?Math.min(...available):null;
    const usable=backend==='Metal' ? recommendation.estimatedMemoryBudgetBytes : budget;
    if(usable===null||usable<=cpuReserve)throw new Error('Accelerator memory budget unavailable or insufficient; choose CPU');
    const perLayer=(model.sizeBytes+kv)/(model.layers+1);
    const cap=profile==='maximum-gpu'?model.layers+1:Math.ceil(model.layers/2);
    gpuLayers=Math.min(cap,Math.floor((usable-cpuReserve)/perLayer));
    if(gpuLayers<=0)throw new Error('Insufficient estimated accelerator memory; choose CPU');
    gpuBytes=Math.ceil(gpuLayers*perLayer+cpuReserve);
  }
  return {profile:recommendation.effectiveProfile==='low-memory'?'low-memory':profile,backend,threads:recommendation.threads??1,context,gpuLayers,estimatedRamBytes:required,estimatedKvBytes:kv,estimatedGpuBytes:gpuBytes};
}
