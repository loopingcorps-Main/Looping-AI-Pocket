import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDisplayMode} from '../packages/contracts/display-mode.ts';
import {companionAliveDefaults,companionDefaults} from '../packages/contracts/companion.ts';

test('Personal launcher always selects the portable normal workspace, including legacy companion requests',()=>{
  assert.equal(launchDisplayMode([]),'workspace');
  assert.equal(launchDisplayMode(['--companion']),'workspace');
  assert.equal(launchDisplayMode(['--owner-approved-personal-test']),'workspace');
  assert.equal(launchDisplayMode(['--workspace=anything']),'workspace');
  assert.equal(launchDisplayMode(['--owner-approved-personal-test','--workspace']),'workspace');
});
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

// Render the actual workspace component, not a source-string approximation.
test('normal chat is visible with Baby NEURO and no native overlay',()=>{
  const result=buildSync({entryPoints:['apps/desktop/renderer/conversation-workspace.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'}});
  const compiled={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
  const oldWindow=globalThis.window;
  try{
    globalThis.window={pocket:{projects:{}}};
    for(const language of ['en','fr']){
      const html=renderToStaticMarkup(React.createElement(compiled.exports.ConversationWorkspace,{
        companion:{enabled:true,size:96,intensity:65,frequency:35,performance:'auto',roam:true,reduced:false,x:.76,y:.56},companionAlive:companionAliveDefaults,neuroAudio:{},onCompanionMove(){},
        status:{deploymentProfile:'personal',runtimeMode:'browser-test',version:'0.5.4',protectedStorage:true,preferences:{companion:{enabled:true}}},
        language,settings:{},save(){},eject(){},closing:false
      }));
      assert.match(html,/class="chat-shell"/);
      assert.match(html,/<textarea/);
      assert.match(html,/class="neuro-welcome-helmet"/);
      assert.match(html,/conversation-column neuro-welcome/);
      assert.doesNotMatch(html,/class="welcome-mark"/);
      assert.doesNotMatch(html,/class="neuro-stage neuro-follow"/);
      assert.doesNotMatch(html,/companion-mode|companion-dock|pocky-home|Message Pocky|Mode compagnon|Companion mode/);
      if(language==='en')for(const label of ['New conversation','Open existing folder','Add files','New project folder','Settings','Message NEURO','Close and prepare to eject'])assert.ok(html.includes(label),label);
      else assert.match(html,/Pocket NEURO/);
    }
  }finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;}
});

test('floating companion is rendered once, is accessible, and disappears when disabled or suspended',()=>{
  const result=buildSync({entryPoints:['apps/desktop/renderer/companion/pocky.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'}});
  const compiled={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
  const config={enabled:true,size:120,intensity:65,frequency:35,performance:'auto',roam:true,reduced:false,x:.5,y:.5};
  const base={config,alive:companionAliveDefaults,chirp(){},signal:{},language:'en',onMove(){},suspended:false};
  const html=renderToStaticMarkup(React.createElement(compiled.exports.NeuroFloatingCompanion,base));
  assert.match(html,/class="neuro-stage neuro-follow"/);
  assert.equal((html.match(/data-pocky=/g)??[]).length,1);
  assert.match(html,/NEURO emblem/);
  assert.equal(renderToStaticMarkup(React.createElement(compiled.exports.NeuroFloatingCompanion,{...base,config:{...config,enabled:false}})),'');
  assert.equal(renderToStaticMarkup(React.createElement(compiled.exports.NeuroFloatingCompanion,{...base,suspended:true})),'');
});

test('NEURO Alive settings render localised controls and a sound preview button',()=>{
  const result=buildSync({entryPoints:['apps/desktop/renderer/companion/settings.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'}});
  const compiled={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
  for(const language of ['en','fr']){
    const html=renderToStaticMarkup(React.createElement(compiled.exports.CompanionSettings,{value:companionDefaults,change(){},alive:{...companionAliveDefaults,sound:true},changeAlive(){},previewSound:async()=>true,language}));
    const labels=language==='fr'?['Personnalité','Effets sonores','Tester le son','Joueur']:['Personality','Sound effects','Test sound','Playful'];
    for(const label of labels)assert.ok(html.includes(label),label);
  }
});
