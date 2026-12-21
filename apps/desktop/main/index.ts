import { app, BrowserWindow, ipcMain, protocol, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Workspace, EARLY_DIRECTORIES } from '../../../packages/domain/workspace';
import { defaults, loadConfig, saveConfig, logEvent } from '../../../packages/domain/config';
import { ENGINE_CATALOG } from '../../../packages/contracts/engine';
import { authorizeRequest, localAsset, parseSettings } from '../../../packages/domain/application-policy';
import { DEPLOYMENT_PROFILES, validateDeployment } from '../../../packages/contracts/deployment';
import { institutionalAvailability } from '../../../packages/domain/institutional-policy';
import type { Preferences, Status } from '../../../packages/contracts/pocket';

const root = process.env.POCKET_WORKSPACE;
if (!root || !path.isAbsolute(root)) throw new Error('Launch using the portable Pocket launcher.');
const workspace = new Workspace(root);
const deploymentProfile = validateDeployment(JSON.parse(fs.readFileSync(path.join(__dirname, 'deployment.json'), 'utf8')), workspace.deploymentProfile);
const deployment = DEPLOYMENT_PROFILES[deploymentProfile];
// Phase 01A has no authentication or council-approval service. The trusted
// backend therefore has no active institutional session or operational grants.
const institutionalAccess = institutionalAvailability({session:null, governanceApproved:false, emergencyStopped:false});
for (const dir of EARLY_DIRECTORIES) workspace.resolve(dir);
workspace.validateStorage();
app.setPath('userData', workspace.resolve('runtime/profile'));
app.setPath('sessionData', workspace.resolve('runtime/session'));
app.setPath('temp', workspace.resolve('temp'));
app.setPath('crashDumps', workspace.resolve('runtime/crash'));
app.setAppLogsPath(workspace.resolve('logs'));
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
let config = { preferences: defaults(), recovery: null as string | null };
let configError: string | null = null;
try { config = loadConfig(workspace); } catch (error) { configError = (error as Error).message; }
config.preferences.language ??= deployment.defaultLanguage;

function getStatus(): Status {
  let storageBytes: number | null = null;
  let initialized = false;
  let error = configError;
  try { storageBytes = workspace.availableBytes(); initialized = workspace.integrity(); }
  catch (cause) { error = (cause as Error).message; }
  return {
    version: app.getVersion(), os: os.type() + ' ' + os.release(), architecture: process.arch,
    root: workspace.root, workspaceId: workspace.id, storageBytes, valid: !error, initialized,
    deploymentProfile, authentication: deployment.authenticationRequired && !institutionalAccess.allowed ? 'planned-locked' : 'not-required',
    error, recovery: config.recovery,
    processes: app.getAppMetrics().map(p => ({ pid: p.pid, type: p.type })),
    engines: ENGINE_CATALOG.map(engine => ({ name: engine.name, availability: 'Adapter planned · no inference runtime integrated' })),
    preferences: config.preferences,
    policy: { offline: true, profile: app.getPath('userData'), temporary: app.getPath('temp'), session: 'memory-only' }
  };
}
function authorize(event: Electron.IpcMainInvokeEvent): void {
  authorizeRequest(window?.webContents, event.sender, window?.webContents.mainFrame,
    event.senderFrame, event.senderFrame?.url, closing);
}
function save(input: unknown, setup: boolean): Status {
  if (configError) throw new Error(configError);
  const value = parseSettings(input);
  if (setup) workspace.initialize();
  if (!setup && !config.preferences.setupComplete) throw new Error('Complete setup first');
  const preferences: Preferences = { ...config.preferences, theme: value.theme, diagnostics: value.diagnostics,
    language: value.language ?? config.preferences.language ?? deployment.defaultLanguage, setupComplete: setup || config.preferences.setupComplete };
  saveConfig(workspace, preferences);
  config = { preferences, recovery: null };
  logEvent(workspace, preferences.diagnostics, setup ? 'workspace_initialized' : 'preferences_updated');
  return getStatus();
}
function shutdown(): void {
  if (closing) return;
  closing = true;
  if (timer) clearInterval(timer);
  try { logEvent(workspace, config.preferences.diagnostics, 'shutdown'); } catch { /* disconnected storage: no fallback */ }
  app.quit();
}

if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on('second-instance', () => { window?.show(); window?.focus(); });
  app.on('before-quit', () => { closing = true; if (timer) clearInterval(timer); });
  app.on('window-all-closed', shutdown);
  app.whenReady().then(async () => {
    const pocketSession = session.fromPartition('pocket-memory', { cache: false });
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
    window = new BrowserWindow({ width: 1240, height: 820, minWidth: 850, minHeight: 620, title: 'Looping AI Pocket', backgroundColor: '#101527', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), session: pocketSession, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    ipcMain.handle('pocket:status', event => { authorize(event); return getStatus(); });
    ipcMain.handle('pocket:initialize', (event, input) => { authorize(event); return save(input, true); });
    ipcMain.handle('pocket:preferences', (event, input) => { authorize(event); return save(input, false); });
    ipcMain.handle('pocket:eject', event => {
      authorize(event);
      try { workspace.assertPresent(); if (config.preferences.diagnostics) logEvent(workspace, true, 'eject_requested'); }
      catch (error) { return { ready: false, error: (error as Error).message }; }
      setTimeout(shutdown, 150);
      return { ready: true };
    });
    await window.loadURL('pocket://app/index.html');
    timer = setInterval(() => {
      try { workspace.assertPresent(); } catch { shutdown(); }
    }, 1000);
  }).catch(error => { console.error('Pocket startup failed:', error.message); app.exit(1); });
}
