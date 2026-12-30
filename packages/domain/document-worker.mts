import {parentPort,workerData} from 'node:worker_threads';
import {unzipSync} from 'fflate';
import {collectExcerpts,extractOffice,readSpreadsheetWorkbook} from './document-formats.ts';
import {generatePdfReport} from './pdf-report.ts';
import type {DocumentExcerpt} from '../contracts/documents.ts';

// This isolated worker consumes only supplied bytes, including fonts and CMaps.
Object.defineProperty(globalThis,'fetch',{value:async()=>{throw new Error('Offline document worker');}});
Object.defineProperty(globalThis,'WebSocket',{value:undefined});

async function extract(){
  const {bytes,kind,pdfAssets,title,content}=workerData as {bytes:Uint8Array;kind:string;pdfAssets?:Uint8Array;title?:string;content?:string};
  if(kind==='generate-pdf'){
    if(typeof title!=='string'||typeof content!=='string')throw new Error('PDF generation inputs missing');
    return generatePdfReport(title,content,workerData.approvedReview===true);
  }
  if(!(bytes instanceof Uint8Array)||bytes.length>32*1024*1024)throw new Error('Document exceeds parser limit');
  if(kind==='xlsx-table')return readSpreadsheetWorkbook(bytes);
  if(kind==='docx'||kind==='xlsx')return extractOffice(bytes,kind);
  if(kind!=='pdf')throw new Error('Unsupported analysis format');
  // Both PDF.js modules are compiled into the trusted worker and all resources arrive as bytes.
  const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfWorker=await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  Object.assign(globalThis,{pdfjsWorker:pdfWorker});
  if(!pdfAssets)throw new Error('Packaged PDF resources unavailable');
  const assets=unzipSync(pdfAssets);
  class LocalBinaryDataFactory {
    async fetch({kind,filename}:{kind:string;filename:string}){
      if(!/^[A-Za-z0-9_.-]+$/.test(filename))throw new Error('Invalid PDF resource name');
      const directory=kind==='cMapUrl'?'cmaps':kind==='standardFontDataUrl'?'standard_fonts':null;
      const key=directory+'/'+filename;
      if(!directory||!Object.hasOwn(assets,key))throw new Error('PDF resource unavailable');
      return assets[key].slice();
    }
  }
  const task=pdf.getDocument({data:bytes,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,stopAtErrors:true,enableXfa:false,useWasm:false,cMapUrl:'cmaps/',standardFontDataUrl:'standard_fonts/',BinaryDataFactory:LocalBinaryDataFactory});
  try{
    const doc=await task.promise;
    const excerpts:DocumentExcerpt[]=[];
    const gaps:string[]=[];
    let chars=0,examined=0;
    for(let page=1;page<=Math.min(doc.numPages,120);page++){
      let item:Awaited<ReturnType<typeof doc.getPage>>|undefined;
      examined=page;
      try{
        item=await doc.getPage(page);
        const content=await item.getTextContent();
        const text=content.items.map(value=>'str' in value?value.str+(value.hasEOL?'\n':' '):'').join('');
        if(!text.trim()){gaps.push('Page '+page+': unverified, no readable text layer / non vérifiée, aucun texte lisible.');continue;}
        excerpts.push({locator:'Page '+page,text});chars+=text.length;
        if(chars>100_000)break;
      }catch{gaps.push('Page '+page+': unverified, extraction failed / non vérifiée, échec de lecture.');}
      finally{item?.cleanup();}
    }
    const result=collectExcerpts(excerpts,['Text layer only; scanned pages require OCR.']);
    const retained=new Map<number,number>();
    for(const excerpt of result.excerpts){
      const page=Number(/^Page (\d+)/.exec(excerpt.locator)?.[1]);
      retained.set(page,(retained.get(page)??0)+excerpt.text.length);
    }
    for(const excerpt of excerpts)if((retained.get(Number(excerpt.locator.slice(5)))??0)<excerpt.text.trim().length)gaps.push(excerpt.locator+': unverified, extraction limit / non vérifiée, limite atteinte.');
    for(let page=examined+1;page<=Math.min(doc.numPages,500);page++)gaps.push('Page '+page+': unprocessed / non traitée.');
    if(doc.numPages>500)gaps.push('Pages 501–'+doc.numPages+': unprocessed / non traitées.');
    result.warnings.push(...gaps);result.truncated ||= doc.numPages>examined;
    if(!result.excerpts.length)result.warnings.push('No readable text layer was found.');
    return result;
  }finally{await task.destroy();}
}
extract().then(result=>parentPort!.postMessage({result}),error=>parentPort!.postMessage({error:error instanceof Error?error.message.slice(0,300):'Document parsing failed'}));
