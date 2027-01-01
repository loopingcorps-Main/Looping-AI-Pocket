import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {FEATURE_ROADMAP,roadmapCounts} from '../packages/contracts/feature-roadmap.ts';

test('roadmap contains the seven owner-requested features with distinct implementation statuses',()=>{
  assert.deepEqual(FEATURE_ROADMAP.map(f=>f.id),['project-knowledge-index','document-intelligence-modes','offline-ocr','project-dashboard','model-benchmark','conversation-search','encrypted-project-backup']);
  assert.deepEqual(roadmapCounts(),{total:7,done:0,partial:3,planned:4});
  assert.equal(FEATURE_ROADMAP.filter(f=>f.priority==='high').length,4);
  for(const item of FEATURE_ROADMAP)for(const language of ['en','fr'])assert.ok(item.title[language]&&item.benefit[language]&&item.detail[language]);
  assert.deepEqual(roadmapCounts([{...FEATURE_ROADMAP[0],status:'done'},...FEATURE_ROADMAP.slice(1)]),{total:7,done:1,partial:2,planned:4});
});

test('Feature Updates renders the actual bundled roadmap, priorities and validation limitation in both languages',async t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('test-output/feature-updates-render-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {FeatureUpdates} from './apps/desktop/renderer/feature-updates';
    export const render=(language='en',institutional=false)=>renderToStaticMarkup(<FeatureUpdates language={language} version="0.5.14" developmentBuild="0.5.15-test" institutional={institutional} onSoftwareUpdates={()=>{}}/>);
  `,resolveDir:process.cwd(),sourcefile:'feature-updates-render.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {render}=createRequire(import.meta.url)(outfile);
  const html=render();
  assert.equal((html.match(/<article class="feature-roadmap-item">/g)??[]).length,7);
  assert.equal((html.match(/class="feature-status partial"/g)??[]).length,3);
  assert.equal((html.match(/class="feature-status planned"/g)??[]).length,4);
  assert.equal((html.match(/class="feature-priority high"/g)??[]).length,4);
  assert.match(html,/<progress[^>]*max="7"[^>]*value="0"/);
  assert.match(html,/0\.5\.14/);assert.match(html,/0\.5\.15-test/);
  assert.match(html,/Open Software Updates/);assert.match(html,/Actual USB embedding and macOS validation remain pending/);
  assert.match(html,/Recent implemented improvements/);
  assert.doesNotMatch(html,/https?:\/\//);
  const french=render('fr',true);
  assert.match(french,/Évolution des fonctionnalités/);assert.match(french,/Partiellement réalisé/);
  assert.match(french,/Reconnaissance de texte hors ligne/);
  assert.match(french,/L’accès opérationnel institutionnel reste soumis à validation/);
  const workspace=fs.readFileSync('apps/desktop/renderer/conversation-workspace.tsx','utf8');
  assert.ok(workspace.includes("'Software Updates','Feature Updates'"));
  assert.ok(workspace.includes("category==='Feature Updates'?<FeatureUpdates"));
  assert.ok(workspace.includes("onSoftwareUpdates={()=>setCategory('Software Updates')}"));
});
