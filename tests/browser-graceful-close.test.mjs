import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {replyBeforeClose,closeHttpGracefully,ejectAcknowledgement} from '../apps/browser-test/graceful-close.ts';
import {createPocketAPI} from '../packages/contracts/pocket-client.ts';
import {LocalSessionUnavailableError,LocalSessionClosedError,isSessionUnavailable,isSessionClosed} from '../packages/contracts/local-session.ts';

test('a real loopback shutdown reply is received in full before the server finishes closing',async()=>{
  let complete,afterCalls=0;const closed=new Promise(resolve=>complete=resolve);
  const payload={ready:true,message:'Actual services stopped'};
  const server=http.createServer((_req,res)=>replyBeforeClose(res,{},200,payload,()=>{afterCalls++;void closeHttpGracefully(server,1000).then(complete);}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const response=await fetch('http://127.0.0.1:'+server.address().port);assert.equal(response.status,200);assert.equal(response.headers.get('connection'),'close');assert.deepEqual(await response.json(),payload);await closed;assert.equal(afterCalls,1);assert.equal(server.listening,false);
});

test('an unconfirmed shutdown retains its error response and is not reported ready',async()=>{
  let done;const closed=new Promise(resolve=>done=resolve);const payload={ready:false,closing:true,error:'controlled shutdown failure'};
  const server=http.createServer((_req,res)=>replyBeforeClose(res,{},200,payload,()=>void closeHttpGracefully(server,1000).then(done)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const response=await fetch('http://127.0.0.1:'+server.address().port);assert.deepEqual(await response.json(),payload);await closed;
});

test('session loss and acknowledged closure are separate renderer states',()=>{
  assert.equal(isSessionUnavailable(new LocalSessionUnavailableError()),true);assert.equal(isSessionClosed(new LocalSessionClosedError()),true);assert.equal(isSessionClosed(new LocalSessionUnavailableError()),false);assert.equal(isSessionUnavailable(new Error('controlled defect')),false);
});

test('normal Pocket API receives the shutdown acknowledgement result envelope',async()=>{
  let done;const closed=new Promise(resolve=>done=resolve);const server=http.createServer((_req,res)=>replyBeforeClose(res,{},200,ejectAcknowledgement({ready:true}),()=>void closeHttpGracefully(server,1000).then(done)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const api=createPocketAPI(async()=>{const response=await fetch('http://127.0.0.1:'+server.address().port);return (await response.json()).result;},()=>{throw Error('unused');});assert.deepEqual(await api.prepareEject(),{ready:true});await closed;
});
