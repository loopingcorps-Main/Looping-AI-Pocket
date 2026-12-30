import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDisplayMode} from '../packages/contracts/display-mode.ts';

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
test('normal chat is visible with old enabled-companion preferences and no mascot controls',()=>{
  const result=buildSync({entryPoints:['apps/desktop/renderer/conversation-workspace.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'}});
  const compiled={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
  const oldWindow=globalThis.window;
  try{
    globalThis.window={pocket:{projects:{}}};
    for(const language of ['en','fr']){
      const html=renderToStaticMarkup(React.createElement(compiled.exports.ConversationWorkspace,{
        status:{deploymentProfile:'personal',runtimeMode:'browser-test',version:'0.5.4',protectedStorage:true,preferences:{companion:{enabled:true}}},
        language,settings:{},save(){},eject(){},closing:false
      }));
      assert.match(html,/class="chat-shell"/);
      assert.match(html,/<textarea/);
      assert.doesNotMatch(html,/companion-mode|companion-dock|pocky-home|Message Pocky|Mode compagnon|Companion mode/);
      if(language==='en')for(const label of ['New conversation','Open existing folder','Add files','New project folder','Settings','Message Looping AI','Close and prepare to eject'])assert.ok(html.includes(label),label);
      else assert.match(html,/Looping AI/);
    }
  }finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;}
});
