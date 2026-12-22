import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Workspace} from '../packages/domain/workspace.ts';
import {UpdateManager,UpdateSlots,APPROVED_RELEASE_PUBLIC_KEY} from '../packages/domain/update-manager.ts';
import {stageUpdatePackage,verifySlot} from '../packages/domain/update-package.ts';

const root=process.argv[2];if(!root||!path.isAbsolute(root))throw new Error('Provide approved portable root');
const ws=new Workspace(root);if(ws.deploymentProfile!=='personal')throw new Error('Personal only');
const lock=ws.resolve('runtime/browser-test/session.lock',true);if(fs.existsSync(lock))throw new Error('Previous browser session must close');
const target={platform:'win32-browser',arch:'x64',profile:'personal',dataSchema:1};
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const native=hash(ws.resolve('updates/installation.json'));
const source=version=>path.resolve('release/update-packages',`Looping-AI-Pocket-${version}-win32-browser-x64-personal.pocket-update`);
const versions=['0.1.2','0.1.3'];const baselinePath='updates/downloads/browser-baseline-'+randomUUID()+'.pocket-update';
const slots=new UpdateSlots(ws,target,APPROVED_RELEASE_PUBLIC_KEY);
if(fs.existsSync(ws.resolve(slots.recordPath('installation.json'),true)))throw new Error('Browser installation already initialized');
fs.copyFileSync(source(versions[0]),ws.resolve(baselinePath,true),fs.constants.COPYFILE_EXCL);
const baseline=stageUpdatePackage(ws,baselinePath,APPROVED_RELEASE_PUBLIC_KEY,target,versions[0]);slots.initialize(baseline.id);
const manager=new UpdateManager(ws,versions[0],target);const result=manager.importLocal(source(versions[1]));if(result.stagedVersion!==versions[1])throw new Error('Browser candidate was not staged');
const id=JSON.parse(fs.readFileSync(ws.resolve(slots.recordPath('staged.json')),'utf8')).id;
const candidate=verifySlot(ws,id,APPROVED_RELEASE_PUBLIC_KEY,target);
for(const slot of [baseline,candidate]){const verifiedVersion=JSON.parse(fs.readFileSync(path.join(path.dirname(ws.resolve(slot.entrypoint)),'browser-version.json'),'utf8')).version;if(verifiedVersion!==slot.version)throw new Error('Browser bundle version mismatch');}
if(hash(ws.resolve('updates/installation.json'))!==native)throw new Error('Native desktop pointer changed');
const bootstrap=path.resolve('dist/browser-full/bootstrap.cjs'),destination=ws.resolve('runtime/browser-full/bootstrap.cjs',true);fs.copyFileSync(bootstrap,destination,fs.constants.COPYFILE_EXCL);if(hash(bootstrap)!==hash(destination))throw new Error('Bootstrap copy mismatch');
const launcher=ws.resolve('Start Pocket Personal.cmd'),backup=ws.resolve('runtime/browser-full/launcher-before-managed.cmd',true);fs.copyFileSync(launcher,backup,fs.constants.COPYFILE_EXCL);fs.copyFileSync(path.resolve('scripts/Start-Pocket-Personal.cmd'),launcher);if(hash(launcher)!==hash(path.resolve('scripts/Start-Pocket-Personal.cmd')))throw new Error('Launcher copy mismatch');
const evidence={baseline,candidate,baselineSha256:hash(source(versions[0])),candidateSha256:hash(source(versions[1])),nativeDesktopPointerPreserved:true};ws.atomicWrite('logs/browser-managed-preparation.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
