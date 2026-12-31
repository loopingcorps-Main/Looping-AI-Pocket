import {parentPort,workerData} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import createWhisper from './pocket-whisper.mjs';

// Fixed paths relative to the verified asset pack. No network or host storage.
const pcm=workerData.pcm;
const fixtureDiagnostics=workerData.fixtureDiagnostics===true;
let phase='validate input';const fixtureLog=[];
const trace=message=>{if(fixtureDiagnostics&&fixtureLog.length<80)fixtureLog.push(String(message).slice(0,500));};
try{
  if(!(pcm instanceof Int16Array)||pcm.length<1600||pcm.length>320000||!['en','fr'].includes(workerData.language))throw Error('Invalid PCM');
  phase='read verified runtime assets';
  const [wasm,model]=await Promise.all([readFile(new URL('./pocket-whisper.wasm',import.meta.url)),readFile(new URL('./ggml-tiny.bin',import.meta.url))]);
  phase='initialise WASM module';
  const runtime=await createWhisper({wasmBinary:wasm,print:trace,printErr:trace});
  phase='allocate WASM memory';
  const modelPointer=runtime._malloc(model.length),audioPointer=runtime._malloc(pcm.byteLength);
  if(!modelPointer||!audioPointer)throw Error('Insufficient memory');
  try{
    phase='copy model and speech into WASM memory';
    if(!(runtime.HEAPU8 instanceof Uint8Array)||!(runtime.HEAP16 instanceof Int16Array))throw Error('WASM heap views not exported');
    runtime.HEAPU8.set(model,modelPointer);
    runtime.HEAP16.set(pcm,audioPointer>>1);
    trace(`WASM linear memory bytes: ${runtime.HEAPU8.byteLength}`);
    phase='run Whisper';
    const output=runtime._pocket_transcribe(modelPointer,model.length,audioPointer,pcm.length,workerData.language==='fr'?1:0);
    const text=output?runtime.UTF8ToString(output,16000).trim():'';
    parentPort.postMessage({text:text.length<=4000?text:'',...(fixtureDiagnostics?{fixtureDiagnostic:{phase,outputPointer:output,trace:fixtureLog}}:{})});
  }finally{
    runtime.HEAPU8.fill(0,audioPointer,audioPointer+pcm.byteLength);runtime._free(audioPointer);runtime._free(modelPointer);
    pcm.fill(0);model.fill(0);
  }
}catch(error){pcm?.fill?.(0);parentPort.postMessage({text:'',...(fixtureDiagnostics?{fixtureDiagnostic:{phase,error:String(error?.stack??error).slice(0,3000),trace:fixtureLog}}:{})});}
