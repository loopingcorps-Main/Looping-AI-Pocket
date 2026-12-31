export const DICTATION_SAMPLE_RATE=16000;
export const DICTATION_MAX_SECONDS=20;
export const DICTATION_MAX_SAMPLES=DICTATION_SAMPLE_RATE*DICTATION_MAX_SECONDS;
export const DICTATION_MODEL={
  repository:'ggerganov/whisper.cpp',
  revision:'fb5ed9369c26eaf08392504d8446da431e0fffb9',
  file:'ggml-tiny.bin',
  sha256:'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
  license:'MIT'
} as const;
export type DictationLanguage='en'|'fr';
export interface DictationStatus {available:boolean;reason:string|null;busy:boolean;maxSeconds:number;model:string}
export interface DictationAPI {
  status():Promise<DictationStatus>;
  transcribe(audio:string,language:DictationLanguage,requestId:string):Promise<{text:string}>;
  cancel(requestId:string):Promise<DictationStatus>;
}
export interface DictationRuntimePin {files:Readonly<Record<'worker.mjs'|'pocket-whisper.mjs'|'pocket-whisper.wasm'|'ggml-tiny.bin'|'LICENSE.txt',string>>;validatedPlatforms:readonly string[]}
// Deliberately unset: only an actual reviewed build, model digest and genuine
// offline speech test on the target host can establish this trust.
export const APPROVED_DICTATION_RUNTIME:DictationRuntimePin|null=null;
export const DICTATION_RUNTIME_DIRECTORY='runtime/dictation';
export const DICTATION_RUNTIME_FILES=['worker.mjs','pocket-whisper.mjs','pocket-whisper.wasm','ggml-tiny.bin','LICENSE.txt'] as const;
export function dictationUnavailable(reason='Verified portable speech runtime not available'):DictationStatus{
  return {available:false,reason,busy:false,maxSeconds:DICTATION_MAX_SECONDS,model:'Whisper tiny multilingual'};
}
