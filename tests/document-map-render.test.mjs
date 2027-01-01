import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('React project folder visibly renders real file icons, observed links only and bounded pages',async t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('test-output/document-overview-render-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {ProjectFileOverview} from './apps/desktop/renderer/project-file-map';
    export function render(count,connected){
      const files=Array.from({length:count},(_,i)=>({id:'file-'+i,name:['Brief.md','Invoice.pdf','Budget.xlsx','Contract.docx','Diagram.png'][i%5],bytes:1024,importedAt:'2027-01-01'}));
      const graph=connected?{projectId:'fictional',fileIds:files.map(f=>f.id),analysedFileIds:files.map(f=>f.id),scannedAt:'2027-01-01',limited:false,warnings:[],links:[{id:'one',from:files[0].id,to:files[1].id,kind:'filename',value:'Invoice.pdf',evidence:[]},{id:'two',from:files[0].id,to:files[2].id,kind:'identifier',value:'REF-001',evidence:[]}]}:null;
      return renderToStaticMarkup(<ProjectFileOverview files={files} graph={graph} attachedIds={['file-0']} language="en" busy={false} onOpen={()=>{}}/>);
    }
  `,resolveDir:process.cwd(),sourcefile:'map-render-check.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {render}=createRequire(import.meta.url)(outfile);
  const initial=render(5,false);
  assert.equal((initial.match(/class="overview-node/g)??[]).length,5);
  assert.ok(initial.includes('Brief.md')&&initial.includes('Invoice.pdf')&&initial.includes('Budget.xlsx'));
  assert.ok(!initial.includes('class="map-link '));
  assert.ok(initial.includes('Find document connections'));
  const scanned=render(5,true);
  assert.equal((scanned.match(/class="map-link /g)??[]).length,2);
  assert.ok(scanned.includes('map-link filename highlighted')&&scanned.includes('map-link identifier highlighted'));
  assert.ok(scanned.includes('Open full document map'));
  const many=render(10,false);
  assert.equal((many.match(/class="overview-node/g)??[]).length,8);
  assert.ok(many.includes('1/2')&&many.includes('Next'));
});
