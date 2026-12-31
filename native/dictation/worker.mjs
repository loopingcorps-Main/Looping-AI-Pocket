import {parentPort,workerData} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import createWhisper from './pocket-whisper.mjs';

// Fixed paths relative to the verified asset pack. No network or host storage.
const pcm=workerData.pcm;
try{
  if(!(pcm instanceof Int16Array)||pcm.length<1600||pcm.length>320000||!['en','fr'].includes(workerData.language))throw Error('Invalid PCM');
  const [wasm,model]=await Promise.all([readFile(new URL('./pocket-whisper.wasm',import.meta.url)),readFile(new URL('./ggml-tiny.bin',import.meta.url))]);
  const runtime=await createWhisper({wasmBinary:wasm,print:()=>{},printErr:()=>{}});
  const modelPointer=runtime._malloc(model.length),audioPointer=runtime._malloc(pcm.byteLength);
  if(!modelPointer||!audioPointer)throw Error('Insufficient memory');
  try{
    runtime.HEAPU8.set(model,modelPointer);
    runtime.HEAP16.set(pcm,audioPointer>>1);
    const output=runtime._pocket_transcribe(modelPointer,model.length,audioPointer,pcm.length,workerData.language==='fr'?1:0);
    const text=output?runtime.UTF8ToString(output,16000).trim():'';
    parentPort.postMessage({text:text.length<=4000?text:''});
  }finally{
    runtime.HEAPU8.fill(0,audioPointer,audioPointer+pcm.byteLength);runtime._free(audioPointer);runtime._free(modelPointer);
    pcm.fill(0);model.fill(0);
  }
}catch{pcm?.fill?.(0);parentPort.postMessage({text:''});}
