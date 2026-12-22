import {parentPort,workerData} from 'node:worker_threads';
import {unzipSync} from 'fflate';
import {collectExcerpts,extractOffice,readSpreadsheetWorkbook} from './document-formats.ts';
import {generatePdfReport} from './pdf-report.ts';
import type {DocumentExcerpt} from '../contracts/documents.ts';

async function extract(){
  const {bytes,kind,pdfAssets,title,content}=workerData as {bytes:Uint8Array;kind:string;pdfAssets?:Uint8Array;title?:string;content?:string};
  if(kind==='generate-pdf'){
    if(typeof title!=='string'||typeof content!=='string')throw new Error('PDF generation inputs missing');
    return generatePdfReport(title,content);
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
    let chars=0;
    for(let page=1;page<=Math.min(doc.numPages,120);page++){
      const item=await doc.getPage(page);
      try{
        const content=await item.getTextContent();
        const text=content.items.map(value=>'str' in value?value.str+(value.hasEOL?'\n':' '):'').join('');
        excerpts.push({locator:'Page '+page,text});chars+=text.length;
        if(chars>100_000)break;
      }finally{item.cleanup();}
    }
    const result=collectExcerpts(excerpts,['Text layer only; scanned pages require OCR.']);
    result.truncated ||= doc.numPages>excerpts.length;
    if(!result.excerpts.length)result.warnings.push('No readable text layer was found.');
    return result;
  }finally{await task.destroy();}
}
extract().then(result=>parentPort!.postMessage({result}),error=>parentPort!.postMessage({error:error instanceof Error?error.message.slice(0,300):'Document parsing failed'}));
