import {validCompanion,validCompanionAlive} from '../contracts/companion.ts';
import fs from 'node:fs';
import type { Preferences } from '../contracts/pocket.ts';
import { isPerformanceProfile } from '../contracts/hardware.ts';
import { Workspace } from './workspace.ts';

const configPaths = (workspace: Workspace) => workspace.deploymentProfile === 'institutional'
  ? { file: 'Structure/Reglages/preferences.json', backup: 'Sauvegardes/preferences.json' }
  : { file: 'config/preferences.json', backup: 'backups/preferences.json' };
export const defaults = (): Preferences => ({ schemaVersion: 1, theme: 'dark', diagnostics: false, setupComplete: false, network: 'offline' });
export function validate(value: unknown): Preferences {
  if (!value || typeof value !== 'object') throw new Error('Invalid configuration');
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== 1) throw new Error('Unsupported configuration schema');
  if ((v.theme !== 'dark' && v.theme !== 'light') || typeof v.diagnostics !== 'boolean' ||
      typeof v.setupComplete !== 'boolean' || v.network !== 'offline') throw new Error('Invalid preferences');
  if (v.language !== undefined && v.language !== 'en' && v.language !== 'fr') throw new Error('Invalid language');
  if (v.performanceProfile !== undefined && !isPerformanceProfile(v.performanceProfile)) throw new Error('Invalid performance profile');
  if (v.nvidiaMonitoring !== undefined && typeof v.nvidiaMonitoring !== 'boolean') throw new Error('Invalid NVIDIA monitoring preference');
  return { schemaVersion: 1, theme: v.theme, diagnostics: v.diagnostics, setupComplete: v.setupComplete, network: 'offline',
    ...(v.language === undefined ? {} : { language: v.language }),
    ...(v.performanceProfile === undefined ? {} : { performanceProfile: v.performanceProfile }),
    ...(v.companion===undefined?{}:{companion:validCompanion(v.companion)}),
    ...(v.companionAlive===undefined?{}:{companionAlive:validCompanionAlive(v.companionAlive)}),
    ...(v.nvidiaMonitoring === undefined ? {} : { nvidiaMonitoring: v.nvidiaMonitoring }) };
}
function read(workspace: Workspace, relative: string): Preferences {
  const file = workspace.resolve(relative);
  if (fs.statSync(file).size > 65536) throw new Error('Configuration too large');
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Register explicit migrations here when a new version is introduced.
  return validate(value);
}
export function loadConfig(workspace: Workspace): { preferences: Preferences; recovery: string | null } {
  const { file, backup } = configPaths(workspace);
  try { return { preferences: read(workspace, file), recovery: null }; }
  catch (error) {
    if ((error as Error).message === 'Unsupported configuration schema') throw error;
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    try { return { preferences: read(workspace, backup), recovery: 'Recovered preferences from backup' }; }
    catch (backupError) {
      if ((backupError as Error).message === 'Unsupported configuration schema') throw backupError;
      return { preferences: defaults(), recovery: missing ? null : 'Invalid configuration; safe defaults restored' };
    }
  }
}
export function saveConfig(workspace: Workspace, preferences: Preferences): void {
  const clean = validate(preferences);
  const previous = loadConfig(workspace);
  const { file, backup } = configPaths(workspace);
  workspace.atomicWrite(backup, JSON.stringify(previous.preferences.setupComplete ? previous.preferences : clean, null, 2));
  workspace.atomicWrite(file, JSON.stringify(clean, null, 2));
}
export function logEvent(workspace: Workspace, enabled: boolean, event: string): void {
  if (!enabled) return;
  if (!/^[a-z_]{1,64}$/.test(event)) throw new Error('Invalid log event');
  const fd = fs.openSync(workspace.resolve('logs/diagnostics.jsonl', true), 'a', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify({ time: new Date().toISOString(), event }) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}
