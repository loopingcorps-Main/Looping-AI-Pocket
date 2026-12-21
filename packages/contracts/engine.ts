export interface EngineDetection { installed: boolean; relativeExecutable?: string }
export interface EngineValidation { valid: boolean; reason?: string }
export interface EngineHealth { state: 'stopped' | 'starting' | 'ready' | 'error'; detail?: string }
export interface ModelReference { id: string; relativePath: string }
export interface GenerationRequest { prompt: string; modelId: string; maxTokens: number; signal: AbortSignal }
export interface InferenceEngine {
  readonly id: 'llama.cpp' | 'llamafile' | 'ollama';
  detect(): Promise<EngineDetection>;
  validate(): Promise<EngineValidation>;
  start(): Promise<void>;
  stop(): Promise<void>;
  health(): Promise<EngineHealth>;
  listModels(): Promise<ModelReference[]>;
  loadModel(model: ModelReference): Promise<void>;
  unloadModel(): Promise<void>;
  generate(request: GenerationRequest): AsyncIterable<string>;
  cancel(): Promise<void>;
}

// Concrete adapters are deliberately deferred to the inference phase.
export const ENGINE_CATALOG = [
  { id: 'llama.cpp', name: 'llama.cpp', executable: 'llama-server' },
  { id: 'llamafile', name: 'llamafile', executable: 'llamafile' },
  { id: 'ollama', name: 'Ollama standalone', executable: 'ollama' },
] as const;
