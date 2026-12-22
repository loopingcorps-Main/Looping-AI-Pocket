import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Workspace} from '../packages/domain/workspace.ts';
import {acquireBrowserSession,SESSION_LOCK} from '../packages/domain/browser-session-lock.ts';

function fixture(t){fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/session-lock-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));const ws=new Workspace(root);ws.initialize();ws.createDirectory('runtime/browser-test');return ws;}
async function deadPid(){const child=spawn(process.execPath,['-e','process.exit(0)'],{windowsHide:true,stdio:'ignore'});const pid=child.pid;await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject);});return pid;}

test('a live launcher lease prevents a second launch and is removed only by its owner',t=>{
  const ws=fixture(t),lease=acquireBrowserSession(ws,()=>{throw Error('must not probe live session')});
  assert.equal(lease.recovered,false);assert.throws(()=>acquireBrowserSession(ws),/already running/);const record=JSON.parse(fs.readFileSync(ws.resolve(SESSION_LOCK),'utf8'));assert.equal(record.pid,process.pid);lease.release();assert.equal(fs.existsSync(ws.resolve(SESSION_LOCK,true)),false);
});

test('a dead legacy PID is safely archived and recovered if USB processes are confirmed stopped',async t=>{
  const ws=fixture(t),pid=await deadPid();fs.writeFileSync(ws.resolve(SESSION_LOCK,true),String(pid));
  assert.throws(()=>acquireBrowserSession(ws,()=>false),/could not confirm/);assert.equal(fs.readFileSync(ws.resolve(SESSION_LOCK),'utf8'),String(pid));
  const recovered=acquireBrowserSession(ws,()=>true);assert.equal(recovered.recovered,true);
  const archives=fs.readdirSync(ws.resolve('runtime/browser-test')).filter(name=>name.startsWith('session.stale-'));assert.equal(archives.length,1);assert.equal(fs.readFileSync(ws.resolve('runtime/browser-test/'+archives[0]),'utf8'),String(pid));recovered.release();assert.equal(fs.existsSync(ws.resolve(SESSION_LOCK,true)),false);
});

test('an active child prevents stale parent recovery and a corrupt lock fails closed',async t=>{
  const ws=fixture(t),pid=await deadPid();const record={version:1,workspaceId:ws.id,pid,childPid:process.pid,token:randomUUID()};fs.writeFileSync(ws.resolve(SESSION_LOCK,true),JSON.stringify(record));assert.throws(()=>acquireBrowserSession(ws,()=>true),/already running/);fs.writeFileSync(ws.resolve(SESSION_LOCK),'');assert.throws(()=>acquireBrowserSession(ws,()=>true),/incomplete or invalid/);assert.equal(fs.existsSync(ws.resolve(SESSION_LOCK)),true);
});

test('child ownership is persisted and an active child prevents releasing the lease',t=>{
  const ws=fixture(t),lease=acquireBrowserSession(ws);lease.setChild(process.pid);assert.equal(JSON.parse(fs.readFileSync(ws.resolve(SESSION_LOCK),'utf8')).childPid,process.pid);lease.release();assert.ok(fs.existsSync(ws.resolve(SESSION_LOCK)));lease.setChild(null);lease.release();assert.ok(!fs.existsSync(ws.resolve(SESSION_LOCK,true)));
});
