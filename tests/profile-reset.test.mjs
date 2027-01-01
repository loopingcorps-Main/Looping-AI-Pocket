import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {PersonalVault} from '../packages/domain/personal-vault.ts';
import {PersonalProfiles} from '../packages/domain/personal-profiles.ts';
import {ProfileReset} from '../packages/domain/profile-reset.ts';
import {ProjectStore} from '../packages/domain/projects.ts';
import {defaults,saveConfig} from '../packages/domain/config.ts';
import {createPocketAPI} from '../packages/contracts/pocket-client.ts';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const PASSWORD='Fictional-test-password-reset-52';
function fixture(t){
  fs.mkdirSync('test-output',{recursive:true});const root=fs.mkdtempSync(path.resolve('test-output/profile-reset-'));
  t.after(()=>{assert.ok(path.relative(path.resolve('test-output'),root).startsWith('profile-reset-'));fs.rmSync(root,{recursive:true,force:true});});
  fs.writeFileSync(path.join(root,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'}));
  const ws=new Workspace(root);ws.initialize();return ws;
}
async function unlock(ws,setup=false){const vault=new PersonalVault(ws);await vault.unlock(PASSWORD,setup?PASSWORD:undefined);const profiles=new PersonalProfiles(ws);profiles.prepare();return {vault,profiles};}
function seed(ws,projectName){
  const store=new ProjectStore(ws),project=store.createProject(projectName).projects[0];
  store.addMessage(project.conversations[0].id,'Fictional project history');
  const chat=store.createConversation(null).conversations[0];store.addMessage(chat.id,'Fictional standalone history');
  for(const folder of ['workspace/workflows','backups/deleted-projects/old'])ws.createDirectory(folder);
  for(const name of [project.folder+'/Documents/file.md',project.folder+'/Generated/report.txt',project.folder+'/Conversations/.semantic-fixture.json','workspace/workflows/fixture.json','backups/deleted-projects/old/fixture.json'])ws.writeProtectedFile(name,Buffer.from('Fictional reset content'));
  return {store,project};
}
const empty={projects:[],conversations:[],assistants:[]};

test('permanent reset clears current profile only, preserves password, model weights, model configuration and other profiles',async t=>{
  const ws=fixture(t);let session=await unlock(ws,true);const first=session.profiles.list()[0],second=session.profiles.create('Other').find(p=>p.name==='Other');
  session.profiles.select(second.id);seed(ws,'Keep this project');session.vault.lock();
  session=await unlock(ws);session.profiles.select(first.id);const {store,project}=seed(ws,'Remove this project');
  ws.createDirectory('models');ws.createDirectory('exports');ws.createDirectory('config');
  const preserved={'models/chat.gguf':'chat model fixture','models/embedding.gguf':'embedding fixture','config/model-settings.json':'model settings fixture','exports/copy.txt':'separate exported copy'};
  for(const [name,contents] of Object.entries(preserved))fs.writeFileSync(ws.resolve(name,true),contents);
  const reset=new ProfileReset(ws);
  assert.throws(()=>reset.reset(second.id,'RESET',false),/active Personal profile/);
  assert.throws(()=>reset.reset(first.id,'reset',false),/confirmation/);assert.throws(()=>reset.reset(first.id,'RESET',null),/choice/);
  assert.equal(store.list().projects[0].id,project.id);assert.equal(reset.pending(),false);
  assert.equal(reset.reset(first.id,'RESET',false),null);assert.deepEqual(store.list(),empty);
  assert.deepEqual(ws.activePersonalProfile(),first);assert.equal(reset.pending(),false);
  assert.deepEqual(fs.readdirSync(ws.resolve('backups/reset-profiles')),[]);
  for(const [name,contents] of Object.entries(preserved))assert.equal(fs.readFileSync(ws.resolve(name),'utf8'),contents);
  for(const folder of ['projects','workspace','backups/deleted-projects'])assert.deepEqual(fs.readdirSync(ws.resolve(folder)),[]);
  store.createProject('New after reset');session.vault.lock();
  assert.throws(()=>reset.reset(first.id,'RESET',false),/unlocked/);
  session=await unlock(ws);assert.deepEqual(session.profiles.list(),[first,second]);session.profiles.select(second.id);
  assert.equal(new ProjectStore(ws).list().projects[0].name,'Keep this project');session.vault.lock();
  session=await unlock(ws);session.profiles.select(first.id);assert.equal(new ProjectStore(ws).list().projects[0].name,'New after reset');session.vault.lock();
});

test('safe reset retains authenticated encrypted archive and allows resetting the last profile',async t=>{
  const ws=fixture(t),session=await unlock(ws,true),profile=session.profiles.list()[0];session.profiles.select(profile.id);
  const {store,project}=seed(ws,'Archived project');const reset=new ProfileReset(ws);const archive=reset.reset(profile.id,'RESET',true);
  assert.match(archive,/^backups\/reset-profiles\//);assert.deepEqual(store.list(),empty);assert.equal(reset.pending(),false);
  const original=project.folder+'/Documents/file.md',archived=archive+'/'+original;
  assert.equal(ws.isEncryptedFile(archived),true);assert.equal(ws.readProtectedFile(archived,4096,original).toString(),'Fictional reset content');
  assert.equal(fs.readFileSync(ws.resolve(archived)).includes(Buffer.from('Fictional reset content')),false);
  session.vault.lock();const reopened=await unlock(ws);assert.deepEqual(reopened.profiles.list(),[profile]);reopened.profiles.select(profile.id);assert.deepEqual(new ProjectStore(ws).list(),empty);reopened.vault.lock();
});

test('an interruption immediately after moving profile data resumes on unlock',async t=>{
  const ws=fixture(t);let session=await unlock(ws,true);const profile=session.profiles.list()[0];session.profiles.select(profile.id);seed(ws,'Interrupt fixture');
  const original=fs.renameSync;let interrupted=false;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{original(from,to);if(!interrupted&&String(from)===path.join(ws.root,'profiles',profile.id)){interrupted=true;throw new Error('Simulated interruption after move');}});
  const reset=new ProfileReset(ws);try{assert.throws(()=>reset.reset(profile.id,'RESET',true),/Simulated interruption/);}finally{mock.mock.restore();}
  assert.ok(interrupted);assert.equal(reset.pending(),true);session.vault.lock();
  session=await unlock(ws);assert.equal(reset.pending(),false);session.profiles.select(profile.id);assert.deepEqual(new ProjectStore(ws).list(),empty);
  const archive=fs.readdirSync(ws.resolve('backups/reset-profiles'))[0];assert.ok(fs.existsSync(ws.resolve('backups/reset-profiles/'+archive+'/projects/Interrupt fixture/Conversations/project.json')));session.vault.lock();
});

test('interrupted permanent removal resumes inside the same archive without touching shared files',async t=>{
  const ws=fixture(t);let session=await unlock(ws,true);const profile=session.profiles.list()[0];session.profiles.select(profile.id);seed(ws,'Purge fixture');fs.writeFileSync(ws.resolve('models/keep.gguf',true),'keep');
  const original=fs.unlinkSync;let interrupted=false;
  const mock=t.mock.method(fs,'unlinkSync',target=>{if(!interrupted&&String(target).includes(path.join('backups','reset-profiles'))){interrupted=true;throw new Error('Simulated unlink failure');}original(target);});
  const reset=new ProfileReset(ws);try{assert.throws(()=>reset.reset(profile.id,'RESET',false),/Simulated unlink failure/);}finally{mock.mock.restore();}
  assert.ok(interrupted);assert.equal(reset.pending(),true);session.vault.lock();
  session=await unlock(ws);assert.equal(reset.pending(),false);session.profiles.select(profile.id);assert.deepEqual(new ProjectStore(ws).list(),empty);assert.deepEqual(fs.readdirSync(ws.resolve('backups/reset-profiles')),[]);assert.equal(fs.readFileSync(ws.resolve('models/keep.gguf'),'utf8'),'keep');session.vault.lock();
});

test('reset rejects a linked directory before moving or deleting any data',async t=>{
  const ws=fixture(t),session=await unlock(ws,true),profile=session.profiles.list()[0];session.profiles.select(profile.id);const {store,project}=seed(ws,'Link fixture');
  fs.writeFileSync(ws.resolve('models/keep.gguf',true),'keep');const link=ws.resolve(project.folder+'/unsafe-link',true);
  try{fs.symlinkSync(ws.resolve('models'),link,process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES','ENOTSUP'].includes(e.code)){session.vault.lock();t.skip('Host does not allow creating a test directory link');return;}throw e;}
  try{const reset=new ProfileReset(ws);assert.throws(()=>reset.reset(profile.id,'RESET',false),/Link or mounted volume/);assert.equal(reset.pending(),false);assert.equal(store.list().projects[0].name,'Link fixture');assert.equal(fs.readFileSync(ws.resolve('models/keep.gguf'),'utf8'),'keep');}
  finally{if(process.platform==='win32')fs.rmdirSync(link);else fs.unlinkSync(link);session.vault.lock();}
});

test('browser service and typed client exclude a different profile and busy operations, and return an empty snapshot after reset',async t=>{
  const ws=fixture(t);saveConfig(ws,{...defaults(),setupComplete:true,nvidiaMonitoring:false});const session=await unlock(ws,true),profile=session.profiles.list()[0];session.profiles.select(profile.id);seed(ws,'Browser fixture');
  const outfile=path.join(ws.root,'service.cjs');await build({entryPoints:['apps/browser-test/full-services.ts'],bundle:true,platform:'node',format:'cjs',outfile,logLevel:'silent'});
  const {BrowserPersonalServices}=createRequire(import.meta.url)(outfile);
  const service=new BrowserPersonalServices(ws,ws.root,ws.root,{slot:{version:'0.5.16'}});
  try{
    const api=createPocketAPI((channel,...args)=>service.invoke(channel,args),()=>{throw new Error('unused');});
    const busy=t.mock.method(service.conversations,'isBusy',()=>true);try{await assert.rejects(api.projects.resetProfile(profile.id,'RESET',false),/local tasks/);}finally{busy.mock.restore();}
    await assert.rejects(api.projects.resetProfile(randomUUID(),'RESET',false),/active profile/);
    await assert.rejects(api.projects.resetProfile(profile.id,'',false),/Confirm reset/);
    assert.equal((await api.projects.list()).projects.length,1);
    assert.deepEqual(await api.projects.resetProfile(profile.id,'RESET',false),{snapshot:empty,archive:null});
    assert.deepEqual(await api.projects.list(),empty);
  }finally{await service.shutdown();session.vault.lock();}
});
