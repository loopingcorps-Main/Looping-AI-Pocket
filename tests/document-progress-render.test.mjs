import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('document progress renders measured counts, indeterminate stages and truthful embedding outcomes',async t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('test-output/document-progress-render-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {DocumentReadCard} from './apps/desktop/renderer/document-read-card';
    export const render=(report,live,language='en')=>renderToStaticMarkup(<DocumentReadCard report={report} live={live} language={language}/>);
  `,resolveDir:process.cwd(),sourcefile:'progress-render.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {render}=createRequire(import.meta.url)(outfile);
  const base={totalFiles:6,checkedFiles:3,readableFiles:3,chunks:24,embedding:'pending',queryEmbedded:false,vectorsCreated:0,vectorsCached:0,vectorsPlanned:0,filesUsed:0,excerptsUsed:0};
  const reading=render({...base,phase:'reading',currentFile:'README.md'},true);
  assert.match(reading,/<progress[^>]+max="6"[^>]+value="3"/);assert.match(reading,/README.md/);
  const embedding=render({...base,phase:'embedding',embedding:'running',queryEmbedded:true,vectorsPlanned:24,vectorsCreated:8},true);
  assert.match(embedding,/<progress[^>]+max="24"[^>]+value="8"/);
  const summarising=render({...base,phase:"summarising",embedding:"semantic",summaryPassesPlanned:12,summaryPassesCompleted:4,currentFile:"README.md",embeddingRetries:3,vectorsSkipped:1,excerptsUsed:35},true);
  assert.match(summarising,/<progress[^>]+max="12"[^>]+value="4"/);assert.match(summarising,/Smaller-request retries after HTTP 413/);assert.match(summarising,/README.md/);
  const generating=render({...base,phase:'generating',embedding:'fallback',embeddingReason:'memory',filesUsed:2,excerptsUsed:4},true);
  assert.match(generating,/Insufficient available system RAM/);assert.doesNotMatch(generating,/<progress[^>]+value=/);
  assert.match(render({...base,embedding:'semantic',queryEmbedded:true,vectorsCached:24},false),/Semantic retrieval used/);
  assert.match(render({...base,embedding:'not-available'},false,'fr'),/Aucun modèle/);
});
