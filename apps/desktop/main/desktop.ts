import { app, BrowserWindow, ipcMain, protocol, session, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Workspace, EARLY_DIRECTORIES } from '../../../packages/domain/workspace';
import { defaults, loadConfig, saveConfig, logEvent } from '../../../packages/domain/config';
import { HardwareMonitor, assessBackends, assessEngines, emptyGraphics, parseGraphics, recommendInference } from '../../../packages/domain/hardware';
import { NvidiaMonitor } from '../../../packages/domain/nvidia-monitor';
import { InferenceCoordinator } from '../../../packages/domain/inference-coordinator';
import { ConversationService } from '../../../packages/domain/conversation-service';
import { LocalLlamaEngine } from '../../../packages/domain/llama-engine';
import { OllamaEngine } from '../../../packages/domain/ollama-engine';
import { PortableOllamaSupervisor } from '../../../packages/domain/ollama-portable';
import { ProjectStore } from '../../../packages/domain/projects';
import { createDocumentParser } from '../../../packages/domain/document-parser';
import { WorkflowService } from '../../../packages/domain/workflows';
import { PrivacyCleanupManager } from '../../../packages/domain/privacy-cleanup';
import { UpdateManager,UpdateSlots,APPROVED_RELEASE_PUBLIC_KEY } from '../../../packages/domain/update-manager';
import { managedChildLaunch,publishManagedHealth,awaitManagedAcknowledgement,MANAGED_RESTART_EXIT } from '../../../packages/domain/update-supervisor';
import {requireOnlineApproval as approve} from '../../../packages/contracts/online-consent';
import {HuggingFaceTransport} from '../../../packages/domain/hugging-face';
import {GitHubReleaseTransport} from '../../../packages/domain/update-manager';
import { ModelHub } from '../../../packages/domain/model-hub';
import type { BackendId } from '../../../packages/contracts/hardware';
import { authorizeRequest, localAsset, parseSettings } from '../../../packages/domain/application-policy';
import { DEPLOYMENT_PROFILES, validateDeployment } from '../../../packages/contracts/deployment';
import { translate } from '../../../packages/contracts/localization';
import { institutionalAvailability } from '../../../packages/domain/institutional-policy';
import type { Preferences, Status } from '../../../packages/contracts/pocket';

const root = process.env.POCKET_WORKSPACE;
if (!root || !path.isAbsolute(root)) throw new Error('Launch using the portable Pocket launcher.');
const workspace = new Workspace(root);
const deploymentProfile = validateDeployment(JSON.parse(fs.readFileSync(path.join(__dirname, 'deployment.json'), 'utf8')), workspace.deploymentProfile);
const updateTarget={platform:process.platform,arch:process.arch,profile:deploymentProfile,dataSchema:1 as const};
const managedLaunch=managedChildLaunch(workspace,updateTarget,APPROVED_RELEASE_PUBLIC_KEY,app.getVersion(),process.execPath,process.env);
const deployment = DEPLOYMENT_PROFILES[deploymentProfile];
// Phase 01A has no authentication or council-approval service. The trusted
// backend therefore has no active institutional session or operational grants.
const institutionalUpdateContext = {session:null, governanceApproved:false, emergencyStopped:false};
const institutionalAccess = institutionalAvailability(institutionalUpdateContext);
for (const dir of EARLY_DIRECTORIES) workspace.resolve(dir);
workspace.validateStorage();
app.setPath('userData', workspace.resolve('runtime/profile'));
app.setPath('sessionData', workspace.resolve('runtime/session'));
app.setPath('temp', workspace.resolve('temp'));
app.setPath('crashDumps', workspace.resolve('runtime/crash'));
app.setAppLogsPath(workspace.resolve('logs'));
app.commandLine.appendSwitch('disk-cache-dir',workspace.resolve('cache/chromium'));
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationHints,AutofillServerCommunication');
app.commandLine.appendSwitch('no-pings');
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme: 'pocket', privileges: { standard: true, secure: true } }]);
let window: BrowserWindow | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let closing = false;
let ejectPreparing = false;
let quitReady = false;
let privacyCleanup:PrivacyCleanupManager|null=null;
let drainPromise:Promise<void>|null=null;
let config = { preferences: defaults(), recovery: null as string | null };
let configError: string | null = null;
const hardwareMonitor = new HardwareMonitor();
const nvidiaMonitor = new NvidiaMonitor(workspace);
const ollamaPersonalTest = deploymentProfile==='personal'&&process.env.POCKET_OLLAMA_PERSONAL_TEST==='1';
const inference = new InferenceCoordinator(workspace,ollamaPersonalTest?[new OllamaEngine(workspace,new PortableOllamaSupervisor(workspace,true),()=>getStatus().hardware),new LocalLlamaEngine(workspace),new LocalLlamaEngine(workspace,120000,'llamafile')]:undefined);
const documentParser=createDocumentParser(path.join(__dirname,'document-worker.cjs'));
const projects = new ProjectStore(workspace,documentParser);
let updates = new UpdateManager(workspace,app.getVersion(),updateTarget,APPROVED_RELEASE_PUBLIC_KEY,new GitHubReleaseTransport(fetch));
const modelHub = new ModelHub(workspace,()=>getStatus().hardware,()=>config.preferences.performanceProfile??'automatic',new HuggingFaceTransport(fetch),()=>({...institutionalUpdateContext,approvedModelSha256:[]}));
const conversationService = new ConversationService(projects,inference,()=>modelHub.status().selected,()=>closing||ejectPreparing,result=>modelHub.recordInferenceValidation(result),()=>modelHub.embeddingCandidate());
const workflows=new WorkflowService(workspace,projects,conversationService,chat=>conversationService.modelReady(chat));
let graphics = emptyGraphics();
let gpuProbePending = false;
let lastGpuProbe = 0;
let graphicsFeatures: unknown = null;
async function refreshGraphics(): Promise<void> {
  if (closing || !app.isReady() || gpuProbePending || Date.now() - lastGpuProbe < 5000) return;
  gpuProbePending = true;
  lastGpuProbe = Date.now();
  async function probe(kind: 'basic' | 'complete'): Promise<unknown> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([app.getGPUInfo(kind), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('GPU probe timed out')), 5000);
      })]);
    } finally { if (timeout) clearTimeout(timeout); }
  }
  try {
    let info: unknown;
    try { info = await probe('complete'); }
    catch { if (closing) return; info = await probe('basic'); }
    if (!closing) graphics = parseGraphics(info, graphicsFeatures);
  } catch {
    if (!closing) graphics = { ...emptyGraphics(), state: 'unavailable' };
  } finally {
    gpuProbePending = false;
  }
}
app.on('gpu-info-update', () => {
  if (closing) return;
  try { graphicsFeatures = app.getGPUFeatureStatus(); } catch { graphicsFeatures = null; }
  void refreshGraphics();
});
try { config = loadConfig(workspace); } catch (error) { configError = (error as Error).message; }
config.preferences.language ??= deployment.defaultLanguage;

function getStatus(): Status {
  let storageBytes: number | null = null;
  let initialized = false;
  let error = configError;
  try { storageBytes = workspace.availableBytes(); initialized = workspace.integrity(); }
  catch (cause) { error = (cause as Error).message; }
  let metrics: Electron.ProcessMetric[] = [];
  try { metrics = app.getAppMetrics(); } catch { /* optional runtime telemetry */ }
  const workingSet = metrics.length && metrics.every(metric => Number.isFinite(metric.memory?.workingSetSize) && metric.memory.workingSetSize >= 0)
    ? metrics.reduce((sum, metric) => sum + metric.memory.workingSetSize * 1024, 0) : null;
  const nvidia = nvidiaMonitor.current(graphics.devices.some(device => device.vendorId === 0x10de), config.preferences.nvidiaMonitoring !== false);
  const hardware = hardwareMonitor.sample(graphics, workingSet, nvidia);
  return {
    version: app.getVersion(), os: os.type() + ' ' + os.release(), architecture: process.arch,
    root: workspace.root, workspaceId: workspace.id, storageBytes, valid: !error, initialized,
    deploymentProfile, authentication: deployment.authenticationRequired && !institutionalAccess.allowed ? 'planned-locked' : 'not-required',
    error, recovery: config.recovery,
    processes: metrics.map(p => ({ pid: p.pid, type: p.type })),
    hardware, backends: assessBackends(hardware), recommendation: recommendInference(hardware, config.preferences.performanceProfile),
    engines: assessEngines(workspace, hardware.platform, hardware.architecture),
    preferences: config.preferences,
    policy: { offline: true, profile: app.getPath('userData'), temporary: app.getPath('temp'), session: 'memory-only' }
  };
}
function authorize(event: Electron.IpcMainInvokeEvent): void {
  authorizeRequest(window?.webContents, event.sender, window?.webContents.mainFrame,
    event.senderFrame, event.senderFrame?.url, closing);
}
function authorizeUpdate(event: Electron.IpcMainInvokeEvent): void {
  authorize(event);
  if(ejectPreparing||!config.preferences.setupComplete)throw new Error('Update access is unavailable');
  if(privacyCleanup?.isRunning())throw new Error('Privacy cleanup is running');
  workspace.assertPresent();
}
function authorizeInference(event: Electron.IpcMainInvokeEvent): void {
  authorize(event);
  if (ejectPreparing || deploymentProfile !== 'personal' || !config.preferences.setupComplete) throw new Error('Local inference remains locked');
  if(privacyCleanup?.isRunning())throw new Error('Privacy cleanup is running');
}
function authorizePrivacy(event:Electron.IpcMainInvokeEvent):PrivacyCleanupManager{
  authorize(event);
  if(ejectPreparing||deploymentProfile!=='personal'||!config.preferences.setupComplete||!privacyCleanup)throw new Error('Privacy cleanup is unavailable');
  workspace.assertPresent();return privacyCleanup;
}
function authorizeWorkflowIdle(event:Electron.IpcMainInvokeEvent):void{
  authorizeInference(event);
  if(workflows.isRunning()||projects.isDocumentLinkScanBusy())throw new Error('A local workflow or document map scan is running');
}
function save(input: unknown, setup: boolean): Status {
  if(privacyCleanup?.isRunning()||ejectPreparing)throw new Error('Workspace preferences are unavailable while cleaning or closing');
  if (configError) throw new Error(configError);
  const value = parseSettings(input);
  if (setup) workspace.initialize();
  if (!setup && !config.preferences.setupComplete) throw new Error('Complete setup first');
  const preferences: Preferences = { ...config.preferences, theme: value.theme, diagnostics: value.diagnostics,
    language: value.language ?? config.preferences.language ?? deployment.defaultLanguage, setupComplete: setup || config.preferences.setupComplete,
    performanceProfile: value.performanceProfile ?? config.preferences.performanceProfile ?? 'automatic',
    ...(deploymentProfile==='personal'&&value.companion?{companion:value.companion}:{}),
    ...(deploymentProfile==='personal'&&value.companionAlive?{companionAlive:value.companionAlive}:{}),
    nvidiaMonitoring: deploymentProfile === 'personal' && (value.nvidiaMonitoring ?? config.preferences.nvidiaMonitoring ?? true) };
  saveConfig(workspace, preferences);
  config = { preferences, recovery: null };
  logEvent(workspace, preferences.diagnostics, setup ? 'workspace_initialized' : 'preferences_updated');
  return getStatus();
}
function drainServices():Promise<void>{
  if(drainPromise)return drainPromise;
  const drain=async()=>{
    // Wait for any already-authorized cleanup before unloading its target runtime.
    const cleanup=await Promise.allSettled([privacyCleanup?.shutdown()]);
    let deadline:ReturnType<typeof setTimeout>|undefined;
    const driver=Promise.race([nvidiaMonitor.stop(),new Promise<void>((_,reject)=>{deadline=setTimeout(()=>reject(new Error('Driver query did not close before the shutdown deadline')),5000);})]);
    const results=await Promise.allSettled([workflows.shutdown().finally(()=>inference.unload()),driver,updates.shutdown(),modelHub.shutdown(),documentParser.shutdown()]);
    if(deadline)clearTimeout(deadline);
    const failure=[...cleanup,...results].find(result=>result.status==='rejected');
    if(failure?.status==='rejected')throw new Error('Application services did not close safely: '+(failure.reason instanceof Error?failure.reason.message:'Unknown shutdown error'));
  };
  drainPromise=drain().catch(error=>{drainPromise=null;throw error;});
  return drainPromise;
}
function shutdown(): void {
  if (closing) return;
  closing = true;
  if (timer) clearInterval(timer);
  try { logEvent(workspace, config.preferences.diagnostics, 'shutdown'); } catch { /* disconnected storage: no fallback */ }
  void drainServices().then(()=>{quitReady=true;app.quit();},()=>{
    quitReady=true;
    try { logEvent(workspace, config.preferences.diagnostics, 'shutdown_failed'); } catch { /* no host fallback */ }
    app.exit(1);
  });
}
async function restartForUpdate(kind:'install'|'restore'){
  if(!managedLaunch)throw new Error('Managed portable launcher is required');
  ejectPreparing=true;
  await drainServices();workspace.assertPresent();
  const result=await (kind==='install'?updates.install():updates.restore());
  if(result.phase!==(kind==='install'?'installing':'restoring'))throw new Error('Verified restart request was not recorded');
  setTimeout(()=>{quitReady=true;app.exit(MANAGED_RESTART_EXIT);},150);
  return result;
}

if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on('second-instance', () => { window?.show(); window?.focus(); });
  app.on('before-quit', event => { if (!quitReady) { event.preventDefault(); shutdown(); } });
  app.on('window-all-closed', shutdown);
  app.whenReady().then(async () => {
    void refreshGraphics();
    const pocketSession = session.fromPartition('pocket-memory', { cache: false });
    privacyCleanup=new PrivacyCleanupManager(workspace,()=>{
      const state=inference.status();
      return !closing&&!ejectPreparing&&!workflows.isRunning()&&!conversationService.isBusy()&&!documentParser.isBusy()&&!projects.isDocumentLinkScanBusy()&&!inference.isBusy()&&state.state==='stopped'&&state.enginePid===null&&!modelHub.isBusy()&&!updates.isBusy();
    },{
      cacheSize:async()=>{if(pocketSession.getStoragePath()!==null)throw new Error('Expected an in-memory Pocket session');return pocketSession.getCacheSize();},
      clear:async()=>{if(pocketSession.getStoragePath()!==null)throw new Error('Expected an in-memory Pocket session');await pocketSession.clearCache();await pocketSession.clearStorageData();await pocketSession.clearAuthCache();inference.clear();}
    });
    pocketSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    pocketSession.setPermissionCheckHandler(() => false);
    pocketSession.setSpellCheckerEnabled(false);
    pocketSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: localAsset(details.url) === null }));
    const assets: Record<string, string> = { '/index.html': 'text/html; charset=utf-8', '/renderer.js': 'application/javascript', '/renderer.css': 'text/css' };
    pocketSession.protocol.handle('pocket', request => {
      const asset = localAsset(request.url);
      if (!asset) return new Response('Not found', { status: 404 });
      const contents = fs.readFileSync(path.join(__dirname, asset.slice(1)));
      return new Response(new Uint8Array(contents), { headers: { 'Content-Type': assets[asset], 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'" } });
    });
    window = new BrowserWindow({ width: 1240, height: 820, minWidth: 850, minHeight: 620, show:!managedLaunch, title: 'Pocket NEURO – Personal Edition', backgroundColor: '#10151b', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), session: pocketSession, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    ipcMain.handle('pocket:status', event => { authorize(event); return getStatus(); });
    ipcMain.handle('pocket:initialize', (event, input) => { authorize(event); return save(input, true); });
    ipcMain.handle('pocket:preferences', (event, input) => { authorize(event); return save(input, false); });
    ipcMain.handle('pocket:privacy-preview',(event,categories)=>authorizePrivacy(event).preview(categories));
    ipcMain.handle('pocket:privacy-status',event=>authorizePrivacy(event).status());
    ipcMain.handle('pocket:privacy-cancel',event=>authorizePrivacy(event).cancel());
    ipcMain.handle('pocket:privacy-execute',async(event,id)=>{
      const manager=authorizePrivacy(event),preview=manager.approvalPreview(id);
      const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);
      const detail=preview.groups.map(group=>`${t(group.id)} — ${group.files} ${t('files')}, ${group.bytes===null?t('Unavailable'):group.bytes+' '+t('bytes')}`).join('\n');
      const approval=await dialog.showMessageBox(window!,{type:'warning',title:t('Privacy Cleanup Manager'),message:t('Permanently remove the selected disposable application data?'),detail:detail+'\n'+t('Only unchanged previewed files will be removed. Personal records and operating system logs are protected.'),buttons:[t('Cancel'),t('Clean selected data')],defaultId:0,cancelId:0});
      authorizePrivacy(event);
      return approval.response===1?manager.execute(id):manager.status();
    });
    ipcMain.handle('pocket:updates-status',event=>{authorizeUpdate(event);return {...updates.status(),canImportOffline:updates.canImportOffline(institutionalUpdateContext)};});
    ipcMain.handle('pocket:updates-authorize',async (event,approval)=>{
      authorizeUpdate(event);
      approve(approval,'updates-enable');return updates.authorizeOnline();
    });
    ipcMain.handle('pocket:updates-revoke',event=>{authorizeUpdate(event);return updates.revokeOnline();});
    ipcMain.handle('pocket:updates-check',(event,approval)=>{authorizeUpdate(event);approve(approval,'updates-check');return updates.check();});
    ipcMain.handle('pocket:updates-download',async (event,consent)=>{
      authorizeUpdate(event);const before=updates.status(),identity=updates.approvalIdentity();approve(consent,'updates-download:'+identity);
      if(!before.canDownload)throw new Error('Verified release download is unavailable');
      const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);
      const approval=await dialog.showMessageBox(window!,{type:'question',title:t('Software Updates'),message:t('Download the selected update package?'),detail:before.latestCompatibleVersion??'',buttons:[t('Cancel'),t('Download update')],defaultId:0,cancelId:0});
      authorizeUpdate(event);
      const current=updates.status();
      if(updates.approvalIdentity()!==identity||!current.canDownload)throw new Error('Update selection changed');
      return approval.response===1?updates.download():current;
    });
    ipcMain.handle('pocket:updates-cancel',event=>{authorizeUpdate(event);return updates.cancel();});
    ipcMain.handle('pocket:updates-install',async (event,consent)=>{authorizeUpdate(event);approve(consent,'updates-install:'+updates.approvalIdentity());if(!updates.status().canInstall)throw new Error('Installation requires validated portable restart support');const identity=updates.approvalIdentity();const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);const approval=await dialog.showMessageBox(window!,{type:'warning',title:t('Software Updates'),message:t('Install the verified update and restart?'),buttons:[t('Cancel'),t('Install verified update')],defaultId:0,cancelId:0});authorizeUpdate(event);if(updates.approvalIdentity()!==identity||!updates.status().canInstall)throw new Error('Update selection changed');return approval.response===1?restartForUpdate('install'):updates.status();});
    ipcMain.handle('pocket:updates-restore',async (event,consent)=>{authorizeUpdate(event);approve(consent,'updates-restore:'+updates.approvalIdentity());if(!updates.status().canRestore)throw new Error('No validated managed recovery version is available');const identity=updates.approvalIdentity();const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);const approval=await dialog.showMessageBox(window!,{type:'warning',title:t('Software Updates'),message:t('Restore the verified previous version?'),buttons:[t('Cancel'),t('Restore previous version')],defaultId:0,cancelId:0});authorizeUpdate(event);if(updates.approvalIdentity()!==identity||!updates.status().canRestore)throw new Error('Update selection changed');return approval.response===1?restartForUpdate('restore'):updates.status();});
    ipcMain.handle('pocket:updates-import-local',async event=>{
      authorizeUpdate(event);if(!updates.status().canImportLocal)throw new Error('Personal update package import is unavailable');
      const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);
      const selected=await dialog.showOpenDialog(window!,{title:t('Import verified local update package'),properties:['openFile','dontAddToRecent','noResolveAliases'],filters:[{name:'Pocket Update',extensions:['pocket-update']}]});
      authorizeUpdate(event);return selected.canceled?updates.status():updates.importLocal(selected.filePaths[0]);
    });
    ipcMain.handle('pocket:updates-import-offline',async event=>{
      authorizeUpdate(event);
      if(!updates.canImportOffline(institutionalUpdateContext))throw new Error('Approved institutional administrator authentication and release verification key are required');
      const selection=await dialog.showOpenDialog(window!,{properties:['openFile'],filters:[{name:'Verified Pocket update',extensions:['pocket-update']}]});
      authorizeUpdate(event);
      if(selection.canceled||selection.filePaths.length!==1)return updates.status();
      return updates.importOffline(selection.filePaths[0],institutionalUpdateContext);
    });
    ipcMain.handle('pocket:models-status',event=>{authorizeUpdate(event);return modelHub.status();});
    ipcMain.handle('pocket:models-authorize',async (event,approval)=>{
      authorizeInference(event);
      approve(approval,'models-enable');return modelHub.authorizeOnline();
    });
    ipcMain.handle('pocket:models-revoke',event=>{authorizeInference(event);return modelHub.revokeOnline();});
    ipcMain.handle('pocket:models-search',(event,query,approval)=>{authorizeInference(event);approve(approval,'models-search:'+query);return modelHub.search(query);});
    ipcMain.handle('pocket:models-inspect',(event,repo,approval)=>{authorizeInference(event);approve(approval,'models-inspect:'+repo);return modelHub.inspect(repo);});
    ipcMain.handle('pocket:models-download',(event,id,approval)=>{authorizeInference(event);approve(approval,'models-download:'+id);return modelHub.download(id);});
    ipcMain.handle('pocket:models-pause',(event,id)=>{authorizeInference(event);return modelHub.pause(id);});
    ipcMain.handle('pocket:models-resume',(event,id,approval)=>{authorizeInference(event);approve(approval,'models-resume:'+id);return modelHub.resume(id);});
    ipcMain.handle('pocket:models-cancel',(event,id)=>{authorizeInference(event);return modelHub.cancel(id);});
    ipcMain.handle('pocket:models-import',async event=>{
      authorizeUpdate(event);
      if(deploymentProfile==='institutional'&&!modelHub.canImportOffline())throw new Error('Approved institutional model administrator required');
      const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);
      const selected=await dialog.showOpenDialog(window!,{properties:['openFile','multiSelections'],title:t('Import local GGUF'),filters:[{name:'GGUF',extensions:['gguf']}]});
      authorizeUpdate(event);return selected.canceled?modelHub.status():modelHub.importLocal(selected.filePaths);
    });
    ipcMain.handle('pocket:models-remove',async(event,id)=>{
      authorizeInference(event);
      const t=(label:string)=>translate(config.preferences.language??deployment.defaultLanguage,label);
      const existing=modelHub.status().installed.find(item=>item.id===id);
      if(!existing)throw new Error('Model is not installed');
      const result=await dialog.showMessageBox(window!,{type:'warning',title:t('Remove model'),message:t('Remove the selected model from portable storage?'),detail:existing.name,buttons:[t('Cancel'),t('Remove model')],defaultId:0,cancelId:0});
      authorizeInference(event);if(result.response!==1)return modelHub.status();
      const engine=inference.status();if(!['stopped','error'].includes(engine.state))throw new Error('Unload the engine before removing a model');
      const next=modelHub.remove(id,engine.activeModel?.id??null);await inference.scan();return next;
    });
    ipcMain.handle('pocket:models-select',async(event,id)=>{authorizeWorkflowIdle(event);const result=await modelHub.select(id);await inference.scan();return result;});
    ipcMain.handle('pocket:models-configure',(event,id,context,temperature)=>{authorizeWorkflowIdle(event);if(!['stopped','error'].includes(inference.status().state))throw new Error('Unload the engine before editing model configuration');return modelHub.configure(id,context,temperature);});
    ipcMain.handle('pocket:models-refresh',(event,verifyContent=true)=>{authorizeUpdate(event);return modelHub.refresh(verifyContent);});
    ipcMain.handle('pocket:projects-list',event=>{authorizeInference(event);return projects.list();});
    ipcMain.handle('pocket:projects-create',(event,name,id)=>{authorizeWorkflowIdle(event);return projects.createProject(name,id);});
    ipcMain.handle('pocket:chats-create',(event,id)=>{authorizeWorkflowIdle(event);return projects.createConversation(id);});
    ipcMain.handle('pocket:projects-delete',(event,id)=>{authorizeWorkflowIdle(event);if(documentParser.isBusy()||inference.isBusy())throw new Error('Finish the active local task before deleting a project');return workflows.deleteProject(id);});
    ipcMain.handle('pocket:project-settings',(event,id,instructions,model,memory)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy())throw new Error('Another local task is active');return projects.projectSettings(id,instructions,model,memory);});
    ipcMain.handle('pocket:versions-compare',(event,id,before,after)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy()||inference.isBusy())throw new Error('Another local task is active');return projects.compareVersions(id,before,after);});
    ipcMain.handle('pocket:chats-delete',(event,chat)=>{authorizeWorkflowIdle(event);if(documentParser.isBusy()||inference.isBusy())throw new Error('Finish the active local task before deleting a conversation');return workflows.deleteConversation(chat);});
    ipcMain.handle('pocket:projects-open',async event=>{
      authorizeInference(event);
      const result=await dialog.showOpenDialog(window!,{title:translate(config.preferences.language??deployment.defaultLanguage,'Open a managed Pocket project folder'),defaultPath:workspace.resolve('projects',true),properties:['openDirectory','dontAddToRecent','noResolveAliases']});
      authorizeInference(event);return result.canceled?null:projects.openFolder(result.filePaths[0]);
    });
    ipcMain.handle('pocket:projects-import',async(event,project,chat)=>{
      authorizeWorkflowIdle(event);
      const result=await dialog.showOpenDialog(window!,{title:translate(config.preferences.language??deployment.defaultLanguage,'Copy selected files into this portable project'),defaultPath:workspace.root,properties:['openFile','multiSelections','dontAddToRecent','noResolveAliases'],filters:[{name:translate(config.preferences.language??deployment.defaultLanguage,'Project documents and images'),extensions:['pdf','docx','xlsx','pptx','csv','txt','md','markdown','jpg','jpeg','png','webp','gif','bmp']}]});
      authorizeWorkflowIdle(event);return result.canceled?projects.list():projects.importFiles(project,chat,result.filePaths);
    });
    ipcMain.handle('pocket:projects-drop',async(event,project,chat,paths:unknown)=>{
      authorizeWorkflowIdle(event);
      if(!Array.isArray(paths)||paths.length<1||paths.length>16||paths.some(p=>typeof p!=='string'||p.length>1024||!path.isAbsolute(p)||/[\r\n\x00]/.test(p)))throw new Error('Invalid dropped file selection');
      const result=await dialog.showMessageBox(window!,{type:'question',buttons:[translate(config.preferences.language??deployment.defaultLanguage,'Cancel'),translate(config.preferences.language??deployment.defaultLanguage,'Copy files')],defaultId:0,cancelId:0,title:translate(config.preferences.language??deployment.defaultLanguage,'Authorize file import'),message:translate(config.preferences.language??deployment.defaultLanguage,'Copy these files into the portable project?'),detail:paths.join('\n')});
      authorizeWorkflowIdle(event);return result.response===1?projects.importFiles(project,chat,paths):projects.list();
    });
    ipcMain.handle('pocket:attachment-existing',(event,chat,file)=>{authorizeWorkflowIdle(event);return projects.attachExisting(chat,file);});
    ipcMain.handle('pocket:attachment-remove',(event,chat,file)=>{authorizeWorkflowIdle(event);return projects.removeAttachment(chat,file);});
    ipcMain.handle('pocket:chat-select',(event,chat,assistant,model)=>{authorizeWorkflowIdle(event);return projects.select(chat,assistant,model);});
  ipcMain.handle('pocket:chat-message',(event,chat,text,scope)=>{authorizeWorkflowIdle(event);return conversationService.send(chat,text,undefined,scope);});
    ipcMain.handle('pocket:chat-retry',(event,chat)=>{authorizeWorkflowIdle(event);return conversationService.retry(chat,'retry');});
    ipcMain.handle('pocket:chat-regenerate',(event,chat)=>{authorizeWorkflowIdle(event);return conversationService.retry(chat,'regenerate');});
    ipcMain.handle('pocket:assistant-draft',(event,input)=>{authorizeInference(event);return projects.assistantDraft(input);});
    ipcMain.handle('pocket:template-approve',(event,project,file,kind)=>{authorizeInference(event);return projects.approveTemplate(project,file,kind);});
    ipcMain.handle('pocket:form-analyse',(event,chat,input)=>{authorizeWorkflowIdle(event);return projects.analyseForm(chat,input);});
    ipcMain.handle('pocket:form-ai-check',(event,chat,input)=>{authorizeWorkflowIdle(event);if(documentParser.isBusy())throw new Error('Another document is being checked');return conversationService.checkForm(chat,input);});
    ipcMain.handle('pocket:form-save',(event,chat,review,text)=>{authorizeWorkflowIdle(event);return projects.saveFormReview(chat,review,text);});
    ipcMain.handle('pocket:documents-inspect',(event,chat)=>{authorizeWorkflowIdle(event);return projects.inspectDocuments(chat);});
    ipcMain.handle('pocket:project-document-links',(event,id)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy()||inference.isBusy())throw new Error('Another local task is active');return projects.analyseDocumentLinks(id);});
    ipcMain.handle('pocket:word-save',(event,chat,message)=>{authorizeWorkflowIdle(event);return projects.saveWordDraft(chat,message);});
    ipcMain.handle('pocket:spreadsheet-inspect',(event,project,file)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy())throw new Error('Another local task is active');return projects.inspectSpreadsheet(project,file);});
    ipcMain.handle('pocket:report-create',(event,chat,input)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy())throw new Error('Another local task is active');return projects.createReport(chat,input);});
    ipcMain.handle('pocket:project-export',(event,project,file,approved)=>{authorizeWorkflowIdle(event);return projects.exportProjectFile(project,file,approved);});
    ipcMain.handle('pocket:storage-preview',(event,project,file)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy()||inference.isBusy())throw new Error('Another local task is active');return projects.storagePreview(project,file);});
    ipcMain.handle('pocket:storage-action',(event,project,file,input)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy()||inference.isBusy())throw new Error('Another local task is active');return projects.storageAction(project,file,input);});
    ipcMain.handle('pocket:profile-reset',event=>{authorizeWorkflowIdle(event);throw new Error('Profile reset requires the password-protected Personal USB browser runtime');});
    ipcMain.handle('pocket:report-review',(event,chat,input)=>{authorizeWorkflowIdle(event);if(conversationService.isBusy()||documentParser.isBusy())throw new Error('Another local task is active');return projects.reviewReport(chat,input);});
    ipcMain.handle('pocket:generated-preview',(event,project,file)=>{authorizeWorkflowIdle(event);return projects.previewGenerated(project,file);});
    ipcMain.handle('pocket:project-instructions',(event,id,text)=>{authorizeWorkflowIdle(event);return projects.projectInstructions(id,text);});
    ipcMain.handle('pocket:workflows-list',(event,chat)=>{authorizeInference(event);return workflows.list(chat);});
    ipcMain.handle('pocket:workflows-prepare',(event,chat,recipe,instruction)=>{authorizeWorkflowIdle(event);return workflows.prepare(chat,recipe,instruction);});
    ipcMain.handle('pocket:workflows-run',(event,id)=>{authorizeInference(event);if(conversationService.isBusy())throw new Error('A chat request is running');return workflows.run(id);});
    ipcMain.handle('pocket:workflows-approve',(event,id)=>{authorizeWorkflowIdle(event);return workflows.approve(id);});
    ipcMain.handle('pocket:workflows-cancel',(event,id)=>{authorizeInference(event);return workflows.cancel(id);});
    ipcMain.handle('pocket:inference-status', event => { authorizeInference(event); return {...inference.status(),companion:projects.activity.snapshot(),documentProgress:workspace.isProtectedStorageUnlocked()?conversationService.progress():null}; });
    ipcMain.handle('pocket:inference-scan', event => { authorizeWorkflowIdle(event); return inference.scan(); });
    ipcMain.handle('pocket:inference-load', async (event, modelId: unknown, backend: unknown, engine:unknown='llama.cpp') => {
      authorizeWorkflowIdle(event);
      if (typeof modelId !== 'string' || modelId.length > 512 || typeof backend !== 'string' || !['CPU','CUDA','Vulkan','Metal'].includes(backend)||!['automatic','llama.cpp','llamafile','ollama'].includes(String(engine))) throw new Error('Invalid inference selection');
      const result=await inference.load(modelId, backend as BackendId, getStatus().hardware, config.preferences.performanceProfile ?? 'automatic',modelHub.expectedDigest(modelId),modelHub.configuration(modelId),engine as import('../../../packages/contracts/inference').EngineSelection);modelHub.recordLoadVerification(result);return result;
    });
    ipcMain.handle('pocket:inference-unload', event => { authorizeWorkflowIdle(event); return inference.unload(); });
    ipcMain.handle('pocket:inference-generate', async (event, prompt: unknown) => {
      authorizeWorkflowIdle(event); if (typeof prompt !== 'string') throw new Error('Invalid prompt'); const result=await inference.generate(prompt);modelHub.recordInferenceValidation(result);return result;
    });
    ipcMain.handle('pocket:inference-cancel', event => { authorizeWorkflowIdle(event); return inference.cancel(); });
    ipcMain.handle('pocket:inference-clear', event => { authorizeWorkflowIdle(event); return inference.clear(); });
    ipcMain.handle('pocket:eject', async event => {
      authorize(event);
      ejectPreparing = true;
      try { await drainServices(); workspace.assertPresent(); if (config.preferences.diagnostics) logEvent(workspace, true, 'eject_requested'); workspace.assertPresent(); }
      catch (error) { return { ready: false, error: (error as Error).message }; }
      setTimeout(shutdown, 150);
      return { ready: true };
    });
    await window.loadURL('pocket://app/index.html');
    if(managedLaunch){
      if(configError||!workspace.integrity())throw new Error('Managed application workspace health validation failed');
      publishManagedHealth(workspace,managedLaunch,process.pid);
      await awaitManagedAcknowledgement(workspace,managedLaunch,process.pid);
      updates=new UpdateManager(workspace,app.getVersion(),updateTarget,APPROVED_RELEASE_PUBLIC_KEY,new GitHubReleaseTransport(fetch),{slots:new UpdateSlots(workspace,updateTarget,APPROVED_RELEASE_PUBLIC_KEY),runId:managedLaunch.runId});
      window.show();
    }
    timer = setInterval(() => {
      try { workspace.assertPresent(); } catch { shutdown(); }
    }, 1000);
  }).catch(error => { console.error('Pocket startup failed:', error.message); app.exit(1); });
}
