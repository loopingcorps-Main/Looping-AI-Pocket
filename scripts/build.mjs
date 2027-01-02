import { build } from 'esbuild';
import fs from 'node:fs';
import {loadNeuroAssets} from './neuro-assets.mjs';
import {buildDocumentWorker} from './build-document-worker.mjs';
const neuroClips=loadNeuroAssets();
if(!neuroClips)console.warn('Baby NEURO clip set absent: building with static emblem only.');
fs.mkdirSync('dist/app', {recursive:true});
await Promise.all([
  build({entryPoints:['apps/desktop/main/index.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/app/main.cjs'}),
  build({entryPoints:['apps/desktop/preload/index.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/app/preload.cjs'}),
  build({entryPoints:['apps/desktop/renderer/index.tsx'],bundle:true,platform:'browser',format:'iife',outfile:'dist/app/renderer.js',loader:{'.png':'dataurl','.webp':'dataurl'},define:{'process.env.NODE_ENV':'"production"','__NEURO_CLIPS__':JSON.stringify(neuroClips)}}),
  buildDocumentWorker('dist/app')
]);
const icon=fs.readFileSync('apps/desktop/renderer/branding/pocket-logo.png').toString('base64');
const html=fs.readFileSync('apps/desktop/renderer/index.html','utf8');
fs.writeFileSync('dist/app/index.html',html.replace('</head>',`<link rel="icon" type="image/png" href="data:image/png;base64,${icon}"></head>`));
const {name,version:defaultVersion,main} = JSON.parse(fs.readFileSync('package.json','utf8'));
const version=process.env.POCKET_BUILD_VERSION??defaultVersion;
if(!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version))throw new Error('Invalid application build version');
fs.writeFileSync('dist/app/package.json',JSON.stringify({name,version,main}));
fs.writeFileSync('dist/app/deployment.json',JSON.stringify({schemaVersion:1,profile:'personal'}));

// Source-only native overlay shell. It is not added to the approved USB
// activation path until target runtime/security acceptance has passed.
fs.mkdirSync('dist/overlay-host',{recursive:true});
await Promise.all([
  build({entryPoints:['apps/desktop/overlay/main.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/overlay-host/main.cjs'}),
  build({entryPoints:['apps/desktop/overlay/preload.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/overlay-host/preload.cjs'})
]);
fs.writeFileSync('dist/overlay-host/package.json',JSON.stringify({name:'pocket-overlay-host',version,main:'main.cjs'}));

