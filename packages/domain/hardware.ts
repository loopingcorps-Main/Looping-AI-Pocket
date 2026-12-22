import os from 'node:os';
import fs from 'node:fs';
import type { CpuInfo } from 'node:os';
import type { BackendAssessment, BackendId, EngineAssessment, GraphicsSnapshot, HardwareSnapshot, InferenceRecommendation, NvidiaSnapshot, PerformanceProfile } from '../contracts/hardware.ts';
import { ENGINE_CATALOG } from '../contracts/engine.ts';
import type { Workspace } from './workspace.ts';

const GIB = 1024 ** 3;
const VENDORS: Record<number, string> = { 0x10de: 'NVIDIA', 0x1002: 'AMD', 0x8086: 'Intel', 0x106b: 'Apple', 0x1414: 'Microsoft' };
export const emptyGraphics = (): GraphicsSnapshot => ({ state: 'pending', devices: [], softwareRendering: null, chromiumVulkan: null });

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}
function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 160);
  return cleaned || null;
}
function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function readMetric<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}
function identifier(value: unknown): number | null {
  const valid = number(value);
  return valid !== null && Number.isInteger(valid) && valid <= 0xffff ? valid : null;
}

// Electron reports Chromium graphics devices. These are not compute runtime probes.
export function parseGraphics(info: unknown, features: unknown = null): GraphicsSnapshot {
  const data = record(info);
  const aux = record(data.auxAttributes);
  const devices = (Array.isArray(data.gpuDevice) ? data.gpuDevice.slice(0, 16) : []).flatMap(value => {
    const device = record(value);
    const vendorId = identifier(device.vendorId);
    const deviceId = identifier(device.deviceId);
    if (vendorId === null || deviceId === null) return [];
    return [{ vendor: VENDORS[vendorId] ?? label(device.vendorString) ?? 'Unknown', vendorId, deviceId,
      name: label(device.deviceString), driverVersion: label(device.driverVersion),
      active: typeof device.active === 'boolean' ? device.active : null,
      dedicatedMemoryBytes: null }];
  });
  return { state: devices.length ? 'detected' : 'unavailable', devices,
    softwareRendering: typeof aux.softwareRendering === 'boolean' ? aux.softwareRendering : null,
    chromiumVulkan: label(record(features).vulkan) };
}

interface CpuCounters { total: number; idle: number; cores: number; time: number }
function counters(cpus: CpuInfo[], time: number): CpuCounters | null {
  if (!cpus.length) return null;
  let total = 0;
  let idle = 0;
  for (const cpu of cpus) {
    const values = Object.values(cpu.times);
    if (values.some(value => number(value) === null)) return null;
    total += values.reduce((sum, value) => sum + value, 0);
    idle += cpu.times.idle;
  }
  return { total, idle, cores: cpus.length, time };
}

export function cpuUtilization(previous: CpuCounters | null, current: CpuCounters | null): number | null {
  if (!previous || !current || previous.cores !== current.cores || current.time <= previous.time) return null;
  if ([previous.total, previous.idle, previous.time, current.total, current.idle, current.time].some(value => number(value) === null)) return null;
  if (!Number.isInteger(current.cores) || current.cores <= 0 || previous.idle > previous.total || current.idle > current.total) return null;
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (total <= 0 || idle < 0 || idle > total) return null;
  return Math.round((100 * (total - idle) / total) * 10) / 10;
}

export class HardwareMonitor {
  private previous: CpuCounters | null = null;
  private utilizationPercent: number | null = null;
  private intervalMs: number | null = null;

  sample(graphics: GraphicsSnapshot, applicationWorkingSetBytes: number | null, nvidia: NvidiaSnapshot = { state: 'not-applicable', sampledAt: null, devices: [] }): HardwareSnapshot {
    const time = Date.now();
    const cpus = readMetric(() => os.cpus()) ?? [];
    const current = readMetric(() => counters(cpus, time));
    if (!current || !this.previous || time - this.previous.time >= 1000 || time < this.previous.time) {
      this.utilizationPercent = cpuUtilization(this.previous, current);
      this.intervalMs = this.utilizationPercent !== null && current && this.previous ? current.time - this.previous.time : null;
      this.previous = current;
    }
    const totalBytes = number(readMetric(() => os.totalmem())) || null;
    const freeBytes = number(readMetric(() => os.freemem()));
    const parallelism = number(readMetric(() => os.availableParallelism()));
    return { sampledAt: new Date(time).toISOString(), platform: process.platform, architecture: process.arch, machine: label(readMetric(() => os.machine())),
      cpu: { model: label(cpus[0]?.model), logicalCores: cpus.length || null,
        availableParallelism: parallelism !== null && Number.isInteger(parallelism) && parallelism > 0 ? parallelism : null,
        utilizationPercent: this.utilizationPercent, intervalMs: this.intervalMs },
      memory: { totalBytes: totalBytes || null, freeBytes: totalBytes !== null && freeBytes !== null && freeBytes <= totalBytes ? freeBytes : null },
      graphics, nvidia, applicationWorkingSetBytes: number(applicationWorkingSetBytes) };
  }
}

export function assessBackends(hardware: HardwareSnapshot): BackendAssessment[] {
  const { platform, architecture, graphics } = hardware;
  const windows = platform === 'win32';
  const mac = platform === 'darwin';
  const knownArchitecture = architecture === 'x64' || architecture === 'arm64';
  const nvidia = graphics.devices.some(device => device.vendorId === 0x10de) ||
    (hardware.nvidia?.state === 'measured' && hardware.nvidia.devices.length > 0);
  const knownGpu = nvidia || graphics.devices.some(device => [0x1002,0x8086].includes(device.vendorId));
  const gpuUnknown = graphics.state !== 'detected';
  return [
    { name: 'CPU', state: (windows || mac) && knownArchitecture ? 'candidate' : 'unknown', detail: 'Requires a compatible native CPU engine build.' },
    { name: 'CUDA', state: !windows || architecture !== 'x64' ? 'unavailable' : nvidia ? 'candidate' : gpuUnknown ? 'unknown' : 'unavailable', detail: nvidia && windows && architecture === 'x64' ? 'NVIDIA detected. CUDA driver and engine initialization are unverified.' : 'Requires supported Windows x64 and an NVIDIA device.' },
    { name: 'Vulkan', state: !windows ? 'unavailable' : knownGpu ? 'candidate' : 'unknown', detail: 'Requires a compatible Vulkan driver, device and native engine build.' },
    { name: 'Metal', state: !mac ? 'unavailable' : architecture === 'arm64' ? 'candidate' : 'unknown', detail: 'Requires macOS and a compatible Metal device and native engine build.' }
  ];
}

export function recommendInference(hardware: HardwareSnapshot, profile: PerformanceProfile = 'automatic'): InferenceRecommendation {
  const parallelism = hardware.cpu.availableParallelism;
  const totalBytes = number(hardware.memory.totalBytes) || null;
  const freeBytes = number(hardware.memory.freeBytes);
  const headroom = totalBytes === null || freeBytes === null || freeBytes > totalBytes ? null : Math.max(0, freeBytes - Math.max(2 * GIB, Math.ceil(totalBytes * 0.15)));
  // Available RAM already excludes memory unavailable to applications. Reserving a
  // percentage of all installed RAM can make a busy high-RAM machine unusable.
  // The explicitly bounded CPU profile preserves at least 1 GiB of measured
  // available RAM, plus the separate model execution allowance in inferenceSettings.
  const lowHeadroom = headroom === null || freeBytes === null ? null : Math.max(0, freeBytes - Math.max(GIB, Math.min(2 * GIB, Math.ceil(freeBytes * 0.25))));
  const candidates = assessBackends(hardware);
  const gpuBackend = (['CUDA', 'Metal', 'Vulkan'] as const).find(name => candidates.some(candidate => candidate.name === name && candidate.state === 'candidate'));
  // Dedicated budgets are per card. Never add multiple cards or assume an unknown allocation.
  const perGpuBudget = hardware.nvidia?.state === 'measured' ? hardware.nvidia.devices.flatMap(device => {
    const total = number(device.dedicatedMemoryBytes);
    const used = number(device.usedMemoryBytes);
    return total === null || used === null || used > total ? [] : [Math.max(0, total - used - Math.max(GIB, Math.ceil(total * 0.15)))];
  }) : [];
  const gpuBudget = perGpuBudget.length ? Math.max(...perGpuBudget) : null;
  const sufficientRam = headroom !== null && headroom >= 2 * GIB;
  const effectiveProfile = profile === 'automatic' ? (!sufficientRam && headroom !== null ? 'low-memory' :
    gpuBackend === 'CUDA' && sufficientRam && gpuBudget !== null && gpuBudget >= 3 * GIB ? 'balanced' : 'cpu-only') :
    profile==='cpu-only'&&!sufficientRam&&headroom!==null?'low-memory':profile;
  const wantsGpu = effectiveProfile === 'balanced' || effectiveProfile === 'maximum-gpu';
  const preferredBackend: BackendId = wantsGpu && sufficientRam && gpuBackend && (gpuBudget === null || gpuBudget > 0) ? gpuBackend : 'CPU';
  const gpuOffload = preferredBackend === 'CPU' ? 'none' : effectiveProfile === 'maximum-gpu' ? 'maximum' : 'balanced';
  const cap = effectiveProfile === 'low-memory' ? 2 : effectiveProfile === 'maximum-gpu' ? 4 : effectiveProfile === 'balanced' ? 6 : 8;
  return { profile, effectiveProfile, preferredBackend, threads: parallelism === null ? null : Math.max(1, Math.min(cap, parallelism - 1)),
    contextTokens: effectiveProfile === 'low-memory' ? 1024 : effectiveProfile === 'maximum-gpu' && sufficientRam && headroom >= 8 * GIB ? 4096 : 2048,
    gpuLayers: gpuOffload === 'none' ? 0 : null, gpuOffload,
    estimatedMemoryBudgetBytes: effectiveProfile === 'low-memory' && lowHeadroom !== null ? Math.min(4 * GIB, Math.floor(lowHeadroom)) : headroom,
    estimatedGpuBudgetBytes: preferredBackend === 'CUDA' ? gpuBudget : null };
}

// Look only at documented target-specific workspace paths; never execute or trust a discovered file.
export function assessEngines(workspace: Workspace, platform: string, architecture: string): EngineAssessment[] {
  if (!['win32','darwin','linux'].includes(platform) || !['x64','arm64'].includes(architecture)) {
    return ENGINE_CATALOG.map(engine => ({ name: engine.name, availability: 'Portable path unavailable', relativeExecutable: '', adapterIntegrated: false, role: engine.id === 'llama.cpp' ? 'Primary engine' : 'Optional evaluation' }));
  }
  return ENGINE_CATALOG.map(engine => {
    const directory = engine.id === 'llama.cpp' ? 'llama' : engine.id;
    const relativeExecutable = `engines/${directory}/${platform}-${architecture}/${engine.executable}${platform === 'win32' ? '.exe' : ''}`;
    let availability: EngineAssessment['availability'] = 'Portable binary not found';
    try {
      const target = workspace.resolve(relativeExecutable, true);
      const stat = fs.lstatSync(target);
      availability = stat.isFile() && stat.size > 0 ? 'File detected · validation pending' : 'Portable path unavailable';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') availability = 'Portable path unavailable';
    }
    return { name: engine.name, availability, relativeExecutable, adapterIntegrated: false, role: engine.id === 'llama.cpp' ? 'Primary engine' : 'Optional evaluation' };
  });
}
