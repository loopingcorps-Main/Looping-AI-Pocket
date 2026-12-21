import { build } from 'esbuild';
import fs from 'node:fs';
fs.mkdirSync('dist/app', {recursive:true});
await Promise.all([
  build({entryPoints:['apps/desktop/main/index.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/app/main.cjs'}),
  build({entryPoints:['apps/desktop/preload/index.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/app/preload.cjs'}),
  build({entryPoints:['apps/desktop/renderer/index.tsx'],bundle:true,platform:'browser',format:'iife',outfile:'dist/app/renderer.js',define:{'process.env.NODE_ENV':'"production"'}})
]);
fs.copyFileSync('apps/desktop/renderer/index.html','dist/app/index.html');
const {name,version,main} = JSON.parse(fs.readFileSync('package.json','utf8'));
fs.writeFileSync('dist/app/package.json',JSON.stringify({name,version,main}));
fs.writeFileSync('dist/app/deployment.json',JSON.stringify({schemaVersion:1,profile:'personal'}));

