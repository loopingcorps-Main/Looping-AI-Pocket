import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {zipSync} from 'fflate';

export async function buildDocumentWorker(target){
  fs.mkdirSync(target,{recursive:true});
  await build({entryPoints:['packages/domain/document-worker.mts'],bundle:true,platform:'node',format:'cjs',outfile:path.join(target,'document-worker.cjs'),define:{'import.meta.url':'__documentWorkerURL'},banner:{js:"const __documentWorkerURL=require('node:url').pathToFileURL(require('node:worker_threads').workerData.modulePath).href;"}});
  for(const obsolete of ['document-worker.mjs','pdf.mjs','pdf.worker.mjs'])fs.rmSync(path.join(target,obsolete),{force:true});
  const assets={};
  for(const folder of ['cmaps','standard_fonts']){
    for(const file of fs.readdirSync('node_modules/pdfjs-dist/'+folder))assets[folder+'/'+file]=fs.readFileSync('node_modules/pdfjs-dist/'+folder+'/'+file);
  }
  fs.writeFileSync(path.join(target,'pdf-assets.zip'),zipSync(assets));
  const saxesRequire=createRequire(fs.realpathSync('node_modules/saxes/package.json'));
  const xmlchars=path.dirname(saxesRequire.resolve('xmlchars/package.json'));
  const licenses=[['PDF.js 6.5.438','node_modules/pdfjs-dist/LICENSE'],['fflate 0.8.4','node_modules/fflate/LICENSE'],['saxes 6.0.0','docs/licenses/saxes-6.0.0.txt'],['xmlchars 2.2.0',path.join(xmlchars,'LICENSE')]];
  fs.writeFileSync(path.join(target,'document-dependencies.txt'),licenses.map(([name,file])=>name+'\n'+fs.readFileSync(file,'utf8')).join('\n\n'));
}
