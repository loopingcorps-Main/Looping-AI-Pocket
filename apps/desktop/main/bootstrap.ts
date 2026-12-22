import {app,dialog} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {Workspace} from '../../../packages/domain/workspace';
import {validateDeployment} from '../../../packages/contracts/deployment';
import {APPROVED_RELEASE_PUBLIC_KEY,UpdateSlots} from '../../../packages/domain/update-manager';
import {ManagedUpdateSupervisor,spawnManagedApplication} from '../../../packages/domain/update-supervisor';

const root=process.env.POCKET_WORKSPACE;
if(!root||!path.isAbsolute(root))throw new Error('Managed launcher requires a portable workspace');
const workspace=new Workspace(root);
const profile=validateDeployment(JSON.parse(fs.readFileSync(path.join(__dirname,'deployment.json'),'utf8')),workspace.deploymentProfile);
if(profile!=='personal'||process.platform!=='win32'||process.arch!=='x64'||!APPROVED_RELEASE_PUBLIC_KEY)throw new Error('Managed Personal restart is unavailable on this target');
for(const relative of ['runtime/update-bootstrap/profile','runtime/update-bootstrap/session','runtime/update-bootstrap/cache','runtime/update-bootstrap/temp','runtime/update-bootstrap/crash'])workspace.createDirectory(relative);
app.setPath('userData',workspace.resolve('runtime/update-bootstrap/profile'));
app.setPath('sessionData',workspace.resolve('runtime/update-bootstrap/session'));
app.setPath('temp',workspace.resolve('runtime/update-bootstrap/temp'));
app.setPath('crashDumps',workspace.resolve('runtime/update-bootstrap/crash'));
app.setAppLogsPath(workspace.resolve('logs'));
app.commandLine.appendSwitch('disk-cache-dir',workspace.resolve('runtime/update-bootstrap/cache'));
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-features','MediaRouter,OptimizationHints,AutofillServerCommunication');
app.commandLine.appendSwitch('no-pings');
app.enableSandbox();
const slots=new UpdateSlots(workspace,{platform:process.platform,arch:process.arch,profile,dataSchema:1},APPROVED_RELEASE_PUBLIC_KEY);
const supervisor=new ManagedUpdateSupervisor(workspace,slots,launch=>spawnManagedApplication(workspace,launch));
let exiting=false;
app.on('before-quit',event=>{if(!exiting){event.preventDefault();exiting=true;void supervisor.shutdown().finally(()=>app.exit(1));}});
app.whenReady().then(async()=>{
  try{const code=await supervisor.run();exiting=true;app.exit(code);}
  catch(error){await supervisor.shutdown().catch(()=>{});dialog.showErrorBox('Looping AI Pocket — recovery',error instanceof Error?error.message:'Managed application failed');exiting=true;app.exit(1);}
});
