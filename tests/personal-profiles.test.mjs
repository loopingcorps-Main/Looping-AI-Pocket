import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace,PERSONAL_PROFILES_RECORD} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {PersonalProfiles} from '../packages/domain/personal-profiles.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
const PASSWORD='Fictional-profile-password-42';
function fixture(t){fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/profiles-controlled-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));const ws=new Workspace(root);ws.initialize();return ws;}
async function reopen(root){const ws=new Workspace(root),vault=new PersonalVault(ws);await vault.unlock(PASSWORD);const profiles=new PersonalProfiles(ws);profiles.prepare();return {ws,vault,profiles};}

test('remembers the last opened profile across encrypted workspace restarts and falls back safely after deletion',async t=>{
  const ws=fixture(t),vault=new PersonalVault(ws);await vault.unlock(PASSWORD,PASSWORD);const profiles=new PersonalProfiles(ws);profiles.prepare();
  const first=profiles.list()[0];assert.equal(profiles.preferredProfile(),first.id);
  const second=profiles.create('Second').find(profile=>profile.name==='Second');assert.equal(profiles.preferredProfile(),null);
  profiles.select(second.id);vault.lock();
  const reopened=await reopen(ws.root);assert.equal(reopened.profiles.preferredProfile(),second.id);assert.equal(reopened.ws.isEncryptedFile(PERSONAL_PROFILES_RECORD),true);
  reopened.profiles.delete(second.id,true);assert.equal(reopened.profiles.preferredProfile(),first.id);reopened.vault.lock();
});

test('existing encrypted library migrates to its default named profile, new profiles are isolated under one password, and deletion archives',async t=>{
  const ws=fixture(t),oldStore=new ProjectStore(ws),legacy=oldStore.createProject('Investments').projects[0];oldStore.addMessage(legacy.conversations[0].id,'Fictional legacy data');const main=oldStore.createConversation(null).conversations[0];oldStore.addMessage(main.id,'Fictional main history');
  const docPath=path.join(ws.root,'legacy.txt');fs.writeFileSync(docPath,'Fictional original');oldStore.importFiles(legacy.id,legacy.conversations[0].id,[docPath]);
  const vault=new PersonalVault(ws);await vault.unlock(PASSWORD,PASSWORD);const profiles=new PersonalProfiles(ws);profiles.prepare();const initial=profiles.list()[0];assert.equal(initial.name,'Personal');assert.equal(ws.isEncryptedFile(PERSONAL_PROFILES_RECORD),true);assert.deepEqual(fs.readdirSync(ws.resolve('workspace')),[]);
  const created=profiles.create('Work').find(p=>p.name==='Work');profiles.rename(created.id,'Investments profile');assert.throws(()=>profiles.create('Personal'),/unique/);assert.throws(()=>profiles.select('unknown'),/Unknown/);
  profiles.select(initial.id);const existing=new ProjectStore(ws);assert.equal(existing.list().projects[0].conversations[0].messages[0].text,'Fictional legacy data');assert.equal(existing.list().conversations[0].messages[0].text,'Fictional main history');assert.equal(existing.openFolder(ws.resolve('projects/Investments')),legacy.id);assert.equal(ws.activePersonalProfile().name,'Personal');assert.throws(()=>profiles.select(created.id),/active profile/);vault.lock();
  let next=await reopen(ws.root);next.profiles.select(created.id);let store=new ProjectStore(next.ws);assert.equal(store.list().projects.length,0);assert.equal(store.list().conversations.length,0);const other=store.createProject('Investments').projects[0];store.addMessage(other.conversations[0].id,'Fictional second profile data');assert.equal(store.list().projects[0].conversations[0].messages[0].text,'Fictional second profile data');const secondFile=next.ws.resolve(other.folder+'/Conversations/project.json');assert.equal(next.ws.isEncryptedFile(other.folder+'/Conversations/project.json'),true);next.vault.lock();
  next=await reopen(ws.root);next.profiles.select(initial.id);store=new ProjectStore(next.ws);assert.equal(store.list().projects[0].conversations[0].messages[0].text,'Fictional legacy data');assert.equal(store.list().projects.length,1);next.vault.lock();
  next=await reopen(ws.root);assert.throws(()=>next.profiles.delete(created.id,false),/approval/);const result=next.profiles.delete(created.id,true);assert.deepEqual(result.profiles.map(p=>p.id),[initial.id]);assert.ok(!fs.existsSync(secondFile));assert.ok(fs.existsSync(next.ws.resolve(result.archive+'/projects/Investments/Conversations/project.json')));assert.throws(()=>next.profiles.delete(initial.id,true),/another profile/);next.vault.lock();fs.unlinkSync(next.ws.resolve(PERSONAL_PROFILES_RECORD));const restored=await reopen(ws.root);assert.ok(restored.ws.isEncryptedFile(PERSONAL_PROFILES_RECORD));assert.deepEqual(restored.profiles.list().map(p=>p.id),[initial.id]);restored.vault.lock();
});

test('profile-associated encryption prevents same-name project ciphertext substitution',async t=>{
  const ws=fixture(t);let vault=new PersonalVault(ws);await vault.unlock(PASSWORD,PASSWORD);let manager=new PersonalProfiles(ws);manager.prepare();const a=manager.create('A').find(p=>p.name==='A'),b=manager.create('B').find(p=>p.name==='B');manager.select(a.id);const project=new ProjectStore(ws).createProject('Same name').projects[0];const aFile=ws.resolve(project.folder+'/Conversations/project.json');vault.lock();
  const next=await reopen(ws.root);next.profiles.select(b.id);const p=new ProjectStore(next.ws).createProject('Same name').projects[0];const bFile=next.ws.resolve(p.folder+'/Conversations/project.json');fs.copyFileSync(aFile,bFile);assert.throws(()=>new ProjectStore(next.ws).list(),/authentication failed/);next.vault.lock();
});
