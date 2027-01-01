import fs from 'node:fs';
import {build} from 'esbuild';

// Compile the shared renderer and document worker with the normal build first.
const target='dist/browser-full';
const browserBuildVersion=JSON.parse(fs.readFileSync('dist/app/package.json','utf8')).version;
if(typeof browserBuildVersion!=='string'||!/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(browserBuildVersion))throw new Error('Invalid browser build version');
fs.mkdirSync(target,{recursive:true});
await Promise.all([
  build({entryPoints:['apps/browser-test/full-server.ts'],bundle:true,platform:'node',format:'cjs',outfile:target+'/server.cjs',define:{__POCKET_BROWSER_BUILD_VERSION__:JSON.stringify(browserBuildVersion)}}),
  build({entryPoints:['apps/browser-test/full-bridge.ts'],bundle:true,platform:'browser',format:'iife',outfile:target+'/bridge.js'}),
  build({entryPoints:['apps/browser-test/bootstrap.ts'],bundle:true,platform:'node',format:'cjs',outfile:target+'/bootstrap.cjs'})
]);
for(const file of ['renderer.js','renderer.css','document-worker.cjs','pdf-assets.zip']){
  fs.copyFileSync('dist/app/'+file,target+'/'+file);
}
const icon=fs.readFileSync('apps/desktop/renderer/branding/pocket-logo.png').toString('base64');
const html=fs.readFileSync('apps/browser-test/full.html','utf8');
fs.writeFileSync(target+'/index.html',html.replace('</head>',`<link rel="icon" type="image/png" href="data:image/png;base64,${icon}"></head>`));
