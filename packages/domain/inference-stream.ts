import type { InferenceTimings } from '../contracts/inference.ts';
const number=(value:unknown):number|null=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export const emptyTimings=():InferenceTimings=>({promptTokens:null,generatedTokens:null,promptMs:null,generationMs:null,tokensPerSecond:null});
export function readTimings(value:unknown):InferenceTimings {
  const data=value&&typeof value==='object'?value as Record<string,unknown>:{};
  return {promptTokens:number(data.prompt_n),generatedTokens:number(data.predicted_n),promptMs:number(data.prompt_ms),generationMs:number(data.predicted_ms),tokensPerSecond:number(data.predicted_per_second)};
}
// Parse actual OpenAI-compatible SSE bytes. A truncated or oversized stream is an explicit failure.
export async function readCompletionStream(source:AsyncIterable<Uint8Array>,onDelta:(text:string)=>void,onTimings:(timings:InferenceTimings)=>void):Promise<void>{
  const decoder=new TextDecoder('utf-8',{fatal:true});let buffer='',length=0;
  for await(const chunk of source){
    buffer+=decoder.decode(chunk,{stream:true});
    let newline:number;
    while((newline=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,newline).trim();buffer=buffer.slice(newline+1);
      if(line.length>256*1024)throw new Error('Inference stream event exceeds limit');
      if(!line.startsWith('data:'))continue;
      const content=line.slice(5).trim();if(content==='[DONE]')return;
      const data=JSON.parse(content);if(data.error)throw new Error('Engine returned an inference error');
      const text=data.choices?.[0]?.delta?.content;
      if(typeof text==='string'){length+=text.length;if(length>128*1024)throw new Error('Inference response exceeds limit');onDelta(text);}
      if(data.timings)onTimings(readTimings(data.timings));
    }
    if(buffer.length>256*1024)throw new Error('Inference stream event exceeds limit');
  }
  throw new Error('Inference stream ended before completion');
}
