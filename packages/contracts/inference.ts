import type {DocumentReadProgress} from './document-progress.ts';
import type {ActivitySnapshot} from './companion.ts';
import type { BackendId, PerformanceProfile } from './hardware.ts';
export type EngineId='llama.cpp'|'llamafile'|'ollama';
export type EngineSelection='automatic'|EngineId;
export interface EngineMessage {role:'system'|'user'|'assistant';content:string}
export interface EngineCapability {id:EngineId;state:'missing'|'candidate'|'blocked'|'ready'|'error';detail:string;backend:BackendId|null}

export interface LocalModel {
  id: string;
  relativePath: string;
  name: string;
  architecture: string;
  quantization: string;
  sizeBytes: number;
  parameters: number;
  contextLength: number;
  layers: number;
  kvHeads: number;
  keyLength: number;
  valueLength: number;
  chatTemplate: boolean;
  embeddingOnly?: boolean;
  templateText?: string;
  stopTokens?: string[];
  shard?: { index:number; count:number; totalTensors:number; tensorNames:string[] };
  sha256: string | null;
}
export interface EmbeddingModelReference {relativePath:string;sha256:string}
export interface RuntimeCandidate {
  backend: BackendId;
  version: string;
  relativeExecutable: string;
  installed: boolean;
  verified: boolean;
}
export interface InferenceSettings {
  profile: PerformanceProfile;
  backend: BackendId;
  threads: number;
  context: number;
  gpuLayers: number;
  estimatedRamBytes: number;
  estimatedKvBytes: number;
  estimatedGpuBytes: number;
}
export interface InferenceTimings {
  promptTokens: number | null;
  generatedTokens: number | null;
  promptMs: number | null;
  generationMs: number | null;
  tokensPerSecond: number | null;
}
export interface InferenceStatus {
  companion?:ActivitySnapshot;
  documentProgress?:DocumentReadProgress|null;
  engine?:EngineId;
  apiProtection?:'authenticated'|'personal-loopback';
  engines?:EngineCapability[];
  recommendedEngine?:EngineId|null;
  conversationId?:string|null;
  state: 'stopped' | 'verifying' | 'starting' | 'ready' | 'generating' | 'stopping' | 'error';
  error: string | null;
  models: LocalModel[];
  runtimeCandidates: RuntimeCandidate[];
  rejectedModels: { name: string; reason: string }[];
  activeModel: LocalModel | null;
  settings: InferenceSettings | null;
  acceleration: 'unverified' | 'cpu' | 'gpu';
  offloadedLayers: number | null;
  prompt: string;
  response: string;
  timings: InferenceTimings;
  generation: 'idle' | 'streaming' | 'complete' | 'cancelled' | 'failed';
  enginePid: number | null;
  actualModelVramBytes?:number|null;
  actualModelAllocationBytes?:number|null;
}
export interface InferenceAPI {
  status(): Promise<InferenceStatus>;
  scan(): Promise<InferenceStatus>;
  load(modelId: string, backend: BackendId, engine?:EngineSelection): Promise<InferenceStatus>;
  unload(): Promise<InferenceStatus>;
  generate(prompt: string): Promise<InferenceStatus>;
  cancel(): Promise<InferenceStatus>;
  clear(): Promise<InferenceStatus>;
}
