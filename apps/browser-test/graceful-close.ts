import type {Server,ServerResponse} from 'node:http';

/** Acknowledge a completed shutdown with a complete response before draining sockets. */
export function replyBeforeClose(response:ServerResponse,headers:Record<string,string>,code:number,data:unknown,after:()=>void):void{
  let invoked=false;
  const finish=()=>{if(invoked)return;invoked=true;after();};
  response.once('finish',finish);response.once('close',finish);
  const body=Buffer.from(JSON.stringify(data),'utf8');
  response.writeHead(code,{...headers,'Content-Type':'application/json; charset=utf-8','Content-Length':String(body.length),Connection:'close'});
  response.end(body);
}

/** Stop accepting new requests, allow acknowledged requests to finish, then bound socket cleanup. */
export function closeHttpGracefully(server:Server,graceMs=5000):Promise<void>{
  return new Promise(resolve=>{
    const timeout=setTimeout(()=>server.closeAllConnections(),graceMs);timeout.unref();
    server.close(()=>{clearTimeout(timeout);resolve();});
    server.closeIdleConnections();
  });
}

export function ejectAcknowledgement(result:{ready:boolean;closing?:boolean;error?:string}){return {result};}
