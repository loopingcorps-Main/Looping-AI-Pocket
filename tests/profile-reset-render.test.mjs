import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('profile reset is localised and gated, and the default screen never confirms deletion',async t=>{
  fs.mkdirSync('test-output',{recursive:true});const dir=fs.mkdtempSync(path.resolve('test-output/reset-render-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ProfileResetPanel} from './apps/desktop/renderer/profile-reset-panel';
    export const render=(language,busy)=>renderToStaticMarkup(<ProfileResetPanel profile={{id:'fixture',name:'Personal fixture'}} language={language} busy={busy} onReset={async()=>{throw new Error('unexpected mutation')}}/>);
  `,resolveDir:process.cwd(),sourcefile:'profile-reset-render.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {render}=createRequire(import.meta.url)(outfile);const html=render('en',false);
  assert.match(html,/Reset profile data/);assert.match(html,/Personal fixture/);assert.match(html,/Installed AI and embedding models/);
  assert.doesNotMatch(html,/profile-reset-confirmation|Permanently reset profile/);
  assert.match(render('en',true),/<button[^>]+disabled=""[^>]*>Reset profile/);
  assert.match(render('fr',false),/Réinitialiser les données du profil/);
  const workspace=fs.readFileSync('apps/desktop/renderer/conversation-workspace.tsx','utf8');
  assert.ok(workspace.includes("category==='Storage'&&!locked&&status.protectedStorage&&status.personalProfile&&<ProfileResetPanel"));
});
