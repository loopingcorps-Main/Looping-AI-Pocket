import fs from 'node:fs';
import http from 'node:http';
import type {IncomingMessage} from 'node:http';
import type {OwnedOllamaTransport} from './ollama-import.ts';

class LoopbackOllamaTransport implements OwnedOllamaTransport{
  private readonly port:number;
  protected readonly key:string|null;
  protected verified=false;
  constructor(port:number,key:string|null){
    if(!Number.isInteger(port)||port<1||port>65535||(key!==null&&!/^[a-f0-9]{64}$/.test(key)))throw new Error('Invalid owned local Ollama endpoint');
    this.port=port;this.key=key;
  }
  protected send(method:string,route:string,signal:AbortSignal,body?:unknown,key:string|null=this.key,file?:string):Promise<IncomingMessage>{
    if(!/^\/api\/(tags|show|create|chat|embed|ps|version)$/.test(route)&&!/^\/api\/blobs\/sha256:[a-f0-9]{64}$/.test(route))throw new Error('Unsupported local Ollama route');
    const payload=body===undefined?undefined:JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port:this.port,path:route,method,agent:false,signal,headers:{...(key?{Authorization:'Bearer '+key}:{}),...(payload!==undefined?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{}),...(file?{'Content-Type':'application/octet-stream','Content-Length':fs.statSync(file).size}:{})}},resolve);
      req.once('error',reject);
      if(file){const stream=fs.createReadStream(file,{signal});stream.on('error',error=>req.destroy(error));req.once('close',()=>stream.destroy());stream.pipe(req);}
      else req.end(payload);
    });
  }
  private requireVerified():void{if(!this.verified)throw new Error('Local Ollama transport has not passed authentication checks or approved development readiness');}
  async blobExists(digest:string,signal:AbortSignal):Promise<boolean>{
    this.requireVerified();const response=await this.send('HEAD','/api/blobs/'+digest,signal);const status=response.statusCode;response.destroy();
    if(status===200)return true;if(status===404)return false;throw new Error('Ollama blob check failed ('+status+')');
  }
  async uploadBlob(digest:string,absoluteVerifiedFile:string,signal:AbortSignal):Promise<void>{
    this.requireVerified();const response=await this.send('POST','/api/blobs/'+digest,signal,undefined,this.key,absoluteVerifiedFile);const status=response.statusCode;response.destroy();if(status!==201&&status!==200)throw new Error('Ollama blob upload failed ('+status+')');
  }
  async request(route:'/api/create'|'/api/show'|'/api/chat'|'/api/embed'|'/api/ps'|'/api/tags',body:unknown,signal:AbortSignal):Promise<unknown>{
    this.requireVerified();const response=await this.send(route==='/api/ps'||route==='/api/tags'?'GET':'POST',route,signal,body);
    try{
      let bytes=0;const chunks:Buffer[]=[];for await(const chunk of response){const buffer=Buffer.from(chunk);bytes+=buffer.length;if(bytes>2*1024**2)throw new Error('Local Ollama response exceeds limit');chunks.push(buffer);}
      const text=Buffer.concat(chunks).toString('utf8');
      if(response.statusCode!==200){let detail='';try{const data=JSON.parse(text);if(typeof data.error==='string')detail=': '+data.error.slice(0,300);}catch{/* bounded non-JSON error */}throw new Error('Ollama '+route+' failed ('+response.statusCode+')'+detail);}
      return JSON.parse(text);
    }
    finally{response.destroy();}
  }
  async stream(route:'/api/chat',body:unknown,signal:AbortSignal):Promise<AsyncIterable<Uint8Array>>{
    this.requireVerified();const response=await this.send('POST',route,signal,body);if(response.statusCode!==200){response.destroy();throw new Error('Ollama generation request failed');}
    return (async function*(){try{for await(const chunk of response)yield Buffer.from(chunk);}finally{response.destroy();}})();
  }
}

// Required for ordinary operational use. Stock Ollama does not pass this check.
export class AuthenticatedOllamaTransport extends LoopbackOllamaTransport{
  constructor(port:number,key:string){if(!key)throw new Error('Missing local Ollama access key');super(port,key);}
  async verifyAuthentication(signal:AbortSignal):Promise<void>{
    for(const key of [null,'invalid-key',this.key]){
      const response=await this.send('GET','/api/tags',signal,undefined,key);const status=response.statusCode;response.destroy();
      if(key===this.key?status!==200:status!==401&&status!==403)throw new Error('Local Ollama endpoint does not enforce authentication');
    }
    this.verified=true;
  }
}

// Owner-approved Personal development exception. Only the trusted portable
// supervisor may construct this client after its owned process binds loopback.
export class PersonalDevelopmentOllamaTransport extends LoopbackOllamaTransport{
  constructor(port:number,ownerApproved:boolean){if(!ownerApproved)throw new Error('Personal development server requires owner approval');super(port,null);}
  async verifyServer(version:string,signal:AbortSignal):Promise<void>{
    const response=await this.send('GET','/api/version',signal);let text='';
    try{if(response.statusCode!==200)throw new Error('Ollama server version unavailable');for await(const chunk of response){text+=chunk.toString();if(text.length>4096)throw new Error('Unexpected version response');}}
    finally{response.destroy();}
    if(JSON.parse(text).version!==version)throw new Error('Owned Ollama version does not match the pinned runtime');
    this.verified=true;
  }
}
