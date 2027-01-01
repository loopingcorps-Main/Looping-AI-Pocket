import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('the composer shows one project scope control and source evidence is collapsed without being removed',async t=>{
  fs.mkdirSync('test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('test-output/project-chat-render-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const outfile=path.join(dir,'render.cjs');
  await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {ProjectChatInput} from './apps/desktop/renderer/project-chat-input';
    import {DocumentSources} from './apps/desktop/renderer/document-sources';
    const files=Array.from({length:24},(_,i)=>({id:'file-'+i,name:'Document '+i+'.md',bytes:1024}));
    export const composer=(language='en')=>renderToStaticMarkup(<ProjectChatInput files={files} projectScope value="" onChange={()=>{}} inputRef={React.createRef()} language={language} disabled={false}/>);
    export const evidence=(language='en',cite=true)=>renderToStaticMarkup(<DocumentSources language={language} message={{role:'assistant',text: cite?'Claim [S1]':'Claim',sources:files.map((f,i)=>({label:'S'+(i+1),fileName:f.name,locator:'Line 1',text:'Quoted evidence '+i,sha256:'fixture-sha'})),documentWarnings:['Coverage is limited.']}}/>);
  `,resolveDir:process.cwd(),sourcefile:'project-chat-render.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {composer,evidence}=createRequire(import.meta.url)(outfile);
  assert.match(composer(),/All project text files \(24\)/);
  assert.match(composer(),/Select file/);
  assert.match(composer(),/Chat only/);
  assert.doesNotMatch(composer(),/attachment-pill|Document 0\.md/);
  assert.match(composer('fr'),/Tous les fichiers texte du projet/);
  const markup=evidence();
  assert.match(markup,/<details class="source-disclosure"><summary>Sources \(24\)/);
  assert.equal((markup.match(/<details class="source-excerpt">/g)??[]).length,24);
  assert.doesNotMatch(markup,/<details class="source-disclosure" open/);
  assert.match(markup,/Quoted evidence 23/);
  assert.match(markup,/SHA-256 fixture-sha/);
  assert.match(markup,/Analysis notes \(1\)/);
  assert.match(evidence('en',false),/Check citations/);
  assert.match(evidence('fr',false),/Vérifier les références/);
});
