import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { NvidiaMetric, NvidiaSnapshot } from '../contracts/hardware.ts';
import type { Workspace } from './workspace.ts';

const MIB = 1024 ** 2;
const ARGUMENTS = ['--query-gpu=index,pci.device_id,memory.total,memory.used,utilization.gpu,driver_version,name', '--format=csv,noheader,nounits'];
export const emptyNvidia = (state: NvidiaSnapshot['state'] = 'not-applicable'): NvidiaSnapshot => ({ state, sampledAt: null, devices: [] });

function metric(value: string, maximum: number): number | null {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed <= maximum ? parsed : null;
}

// NVSMI reports MiB and percentages. The driver index distinguishes even identical PCI models.
export function parseNvidiaMetrics(output: string): NvidiaMetric[] {
  const devices: NvidiaMetric[] = [];
  const seen = new Set<number>();
  for (const line of output.trim().split(/\r?\n/).slice(0, 16)) {
    const fields = line.split(',').map(field => field.trim());
    if (fields.length < 6) continue;
    const [indexText, pciDevice, memoryTotal, memoryUsed, utilization, version, ...nameParts] = fields;
    const index = metric(indexText, 255);
    if (index === null || !Number.isInteger(index) || seen.has(index) || !/^0x[0-9a-f]{4}10de$/i.test(pciDevice)) continue;
    seen.add(index);
    const total = metric(memoryTotal, Number.MAX_SAFE_INTEGER / MIB);
    const used = metric(memoryUsed, Number.MAX_SAFE_INTEGER / MIB);
    const name = nameParts.join(', ').replace(/^"|"$/g, '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160);
    devices.push({ index, deviceId: Number.parseInt(pciDevice.slice(2, 6), 16), name: name && name !== 'N/A' ? name : null,
      dedicatedMemoryBytes: total === null ? null : total * MIB,
      usedMemoryBytes: used === null || (total !== null && used > total) ? null : used * MIB,
      utilizationPercent: metric(utilization, 100), driverVersion: /^\d+(?:\.\d+){1,3}$/.test(version) ? version : null });
  }
  return devices;
}

// Wait for the child's close event, even when execFile reports an abort or spawn error first.
// The caller supplies only the fixed installed driver command. This helper also permits a controlled test child.
export function runBoundedQuery(executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal, timeout = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = '';
    let failure: Error | null = null;
    const child = execFile(executable, args, { cwd, env, windowsHide: true, timeout, maxBuffer: 16 * 1024, signal }, (error, stdout) => {
      failure = error;
      output = stdout;
    });
    child.once('close', () => {
      if (failure) reject(failure);
      else if (signal.aborted) reject(new Error('Driver query cancelled'));
      else resolve(output);
    });
  });
}

function queryInstalledDriver(workspace: Workspace, signal: AbortSignal): Promise<string> {
  workspace.assertPresent();
  const root = process.env.SystemRoot;
  // Accept the standard OS root, never a path supplied by the portable workspace or renderer.
  if (!root || !/^[a-z]:\\windows$/i.test(root) || process.env.WINDIR?.toLowerCase() !== root.toLowerCase()) throw new Error('Windows system root unavailable');
  const system32 = path.join(root, 'System32');
  const executable = path.join(system32, 'nvidia-smi.exe');
  if (fs.realpathSync(system32).toLowerCase() !== system32.toLowerCase() ||
      fs.realpathSync(executable).toLowerCase() !== executable.toLowerCase() || !fs.lstatSync(executable).isFile()) throw new Error('NVIDIA system utility unavailable');
  const temporary = workspace.resolve('temp');
  const environment: NodeJS.ProcessEnv = { SystemRoot: root, WINDIR: root, PATH: system32, TEMP: temporary, TMP: temporary, TMPDIR: temporary };
  // NVML requires its normal Windows user/driver context; unrelated environment variables stay private.
  for (const key of ['SystemDrive','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','USERPROFILE','APPDATA','LOCALAPPDATA',
    'HOMEDRIVE','HOMEPATH','PROCESSOR_ARCHITECTURE','PROCESSOR_ARCHITEW6432','COMSPEC','USERNAME','USERDOMAIN','SESSIONNAME']) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  return runBoundedQuery(executable, ARGUMENTS, system32, environment, signal);
}

type DriverQuery = (workspace: Workspace, signal: AbortSignal) => Promise<string>;
export class NvidiaMonitor {
  private controller: AbortController | null = null;
  private pending: Promise<void> | null = null;
  private lastStart = -Infinity;
  private snapshot = emptyNvidia();
  private stopped = false;
  private readonly workspace: Workspace;
  private readonly query: DriverQuery;
  private readonly platform: string;
  constructor(workspace: Workspace, query: DriverQuery = queryInstalledDriver, platform = process.platform) {
    this.workspace = workspace;
    this.query = query;
    this.platform = platform;
  }

  current(detected: boolean, enabled = true): NvidiaSnapshot {
    if (this.stopped || !detected || this.platform !== 'win32' || this.workspace.deploymentProfile !== 'personal' || !enabled) {
      this.controller?.abort();
      this.lastStart = -Infinity;
      this.snapshot = emptyNvidia(!enabled ? 'disabled' : 'not-applicable');
      return this.snapshot;
    }
    if (!this.pending && Date.now() - this.lastStart >= 6000) this.poll();
    return this.snapshot;
  }

  private poll(): void {
    this.lastStart = Date.now();
    if (this.snapshot.state !== 'measured') this.snapshot = emptyNvidia('pending');
    const controller = this.controller = new AbortController();
    this.pending = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new Error('Driver query cancelled');
      return this.query(this.workspace, controller.signal);
    }).then(output => {
      if (controller.signal.aborted || this.stopped) return;
      const devices = parseNvidiaMetrics(output);
      this.snapshot = devices.length ? { state: 'measured', sampledAt: new Date().toISOString(), devices } : emptyNvidia('unavailable');
    }).catch(() => {
      if (!controller.signal.aborted && !this.stopped) this.snapshot = emptyNvidia('unavailable');
    }).finally(() => {
      this.controller = null;
      this.pending = null;
    });
  }

  // Caller can wait for actual child closure with a bounded shutdown deadline.
  stop(): Promise<void> {
    this.stopped = true;
    this.controller?.abort();
    return this.pending ?? Promise.resolve();
  }
}
