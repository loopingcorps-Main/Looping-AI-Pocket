import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('Storage renders a project selector, file icons, measured free space, actions and bounded pages in English and French',async t=>{
  fs.mkdirSync('test-output',{recursive:true});const dir=fs.mkdtempSync(path.resolve('test-output/storage-render-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ProjectStorage} from './apps/desktop/renderer/project-storage';
    export function render(language,locked,count){globalThis.window={pocket:{projects:{}}};const docs=Array.from({length:count},(_,i)=>({id:'F'+i,name:['Brief.md','Diagram.png','Budget.xlsx'][i%3],bytes:1234,importedAt:'2027-01-01'}));const p={id:'P',name:'Fictional project',documents:docs,generatedDocuments:[],trashedFiles:[]};return renderToStaticMarkup(<ProjectStorage projects={[p]} language={language} locked={locked} busy={false} freeBytes={1048576} mutate={async()=>undefined}/>);}
  `,resolveDir:process.cwd(),sourcefile:'storage-render-check.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {render}=createRequire(import.meta.url)(outfile);const html=render('en',false,30);
  assert.match(html,/Fictional project/);assert.match(html,/USB free space/);assert.match(html,/1 MiB/);assert.match(html,/Brief.md/);assert.match(html,/Diagram.png/);assert.match(html,/View \/ edit/);assert.match(html,/Add files/);assert.match(html,/Trash/);assert.match(html,/1\/2/);assert.equal((html.match(/class="storage-file"/g)??[]).length,24);
  assert.match(render('fr',false,1),/Ajouter des fichiers/);assert.match(render('fr',false,1),/Corbeille/);assert.doesNotMatch(render('en',true,3),/Brief.md/);
});
