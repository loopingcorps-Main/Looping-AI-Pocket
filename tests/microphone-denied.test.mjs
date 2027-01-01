import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createPocketAPI} from '../packages/contracts/pocket-client.ts';

const source=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('voice capture is absent from the public application bridge and RPC handlers',()=>{
  const api=createPocketAPI(async()=>{throw Error('Unexpected request');},()=>{throw Error('Unexpected file access');});
  assert.equal(Object.hasOwn(api,'dictation'),false);
  for(const file of ['apps/browser-test/full-services.ts','apps/browser-test/full-server.ts','apps/desktop/main/desktop.ts','packages/contracts/pocket.ts','apps/desktop/renderer/conversation-workspace.tsx','apps/desktop/renderer/index.tsx']){
    assert.doesNotMatch(source(file),/dictation|getUserMedia|SpeechRecognition/i,file);
  }
  assert.match(source('apps/browser-test/full-services.ts'),/!Object\.hasOwn\(this\.methods,channel\.slice\(7\)\)/);
});

test('browser microphone permissions and native media permission checks are always denied',()=>{
  for(const file of ['apps/browser-test/full-server.ts','apps/browser-test/server.ts']){
    assert.match(source(file),/['"]Permissions-Policy['"]:\s*['"]camera=\(\), microphone=\(\), geolocation=\(\), payment=\(\), usb=\(\)['"]/,file);
  }
  for(const file of ['apps/desktop/main/desktop.ts','apps/desktop/overlay/main.ts']){
    assert.match(source(file),/setPermissionRequestHandler\([^\n]*callback\(false\)/,file);
    assert.match(source(file),/setPermissionCheckHandler\(\(\)\s*=>\s*false\)/,file);
  }
});
