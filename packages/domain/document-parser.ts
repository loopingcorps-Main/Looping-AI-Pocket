import {Worker} from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import type {DocumentExtraction} from '../contracts/documents.ts';
import type {SpreadsheetWorkbook} from '../contracts/reports.ts';

export type DocumentParser=(bytes:Buffer,kind:'pdf'|'docx'|'xlsx',signal?:AbortSignal)=>Promise<DocumentExtraction>;
export type ReportDocumentParser=DocumentParser & {readWorkbook(bytes:Buffer,signal?:AbortSignal):Promise<SpreadsheetWorkbook>;generatePdf(title:string,content:string,signal?:AbortSignal,approvedReview?:boolean):Promise<Uint8Array>};
export function createDocumentParser(workerPath:string):ReportDocumentParser & {shutdown():Promise<void>;isClosed():boolean;isBusy():boolean} {
  let closed=false,stop:(()=>void)|null=null,drained:Promise<void>=Promise.resolve();
  function run<T>(data:{bytes:Uint8Array;kind:string;title?:string;content?:string;approvedReview?:boolean},signal?:AbortSignal):Promise<T>{return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new Error('Document parsing cancelled'));return;}
    if(closed||stop){reject(new Error(closed?'Document parser is closing':'Another document is being parsed'));return;}
    // Electron's ASAR filesystem supports reading trusted package assets. Use the fixed bundled
    // worker source in memory, avoiding an executable script extracted into writable storage.
    const code=fs.readFileSync(workerPath,'utf8');
    const pdfAssets=data.kind==='pdf'?fs.readFileSync(path.join(path.dirname(workerPath),'pdf-assets.zip')):undefined;
    const worker=new Worker(code,{eval:true,workerData:{...data,pdfAssets,modulePath:workerPath},resourceLimits:{maxOldGenerationSizeMb:192,maxYoungGenerationSizeMb:32,stackSizeMb:4},execArgv:[]});
    let done!:()=>void;
    drained=new Promise<void>(resolve=>{done=resolve;});
    let settled=false;
    const finish=(error:Error|null,result?:T)=>{
      if(settled)return;settled=true;clearTimeout(timeout);signal?.removeEventListener('abort',abort);
      void worker.terminate().then(()=>{stop=null;done();if(error)reject(error);else resolve(result!);},cause=>{stop=null;done();reject(cause);});
    };
    const timeout=setTimeout(()=>finish(new Error('Document parsing timed out')),20_000);
    const abort=()=>finish(new Error('Document parsing cancelled'));
    signal?.addEventListener('abort',abort,{once:true});
    stop=()=>finish(new Error('Document parsing cancelled during shutdown'));
    worker.once('error',error=>finish(error));
    worker.once('exit',code=>finish(new Error('Document parser exited ('+code+')')));
    worker.once('message',message=>{
      if(message?.error||!message?.result)finish(new Error(String(message?.error??'Invalid parser result')));
      else finish(null,message.result as T);
    });
  });}
  const parse:DocumentParser=(bytes,kind,signal)=>run<DocumentExtraction>({bytes:new Uint8Array(bytes),kind},signal);
  return Object.assign(parse,{readWorkbook:(bytes:Buffer,signal?:AbortSignal)=>run<SpreadsheetWorkbook>({bytes:new Uint8Array(bytes),kind:'xlsx-table'},signal),generatePdf:(title:string,content:string,signal?:AbortSignal,approvedReview=false)=>run<Uint8Array>({bytes:new Uint8Array(),kind:'generate-pdf',title,content,approvedReview},signal),isClosed:()=>closed,isBusy:()=>stop!==null,shutdown:async()=>{closed=true;stop?.();await drained;}});
}
