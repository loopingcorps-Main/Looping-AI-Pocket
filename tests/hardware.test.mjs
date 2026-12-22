import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Workspace } from '../packages/domain/workspace.ts';
import { assessBackends, assessEngines, cpuUtilization, emptyGraphics, HardwareMonitor, parseGraphics, recommendInference } from '../packages/domain/hardware.ts';
import { parseNvidiaMetrics } from '../packages/domain/nvidia-monitor.ts';
const GIB = 1024 ** 3;

function hardware(graphics = emptyGraphics(), platform = 'win32', architecture = 'x64') {
  return { sampledAt: '2026-01-01T00:00:00.000Z', platform, architecture, machine: architecture,
    cpu: { model: 'Fixture CPU', logicalCores: 12, availableParallelism: 12, utilizationPercent: null, intervalMs: null },
    memory: { totalBytes: 16 * GIB, freeBytes: 8 * GIB }, graphics, applicationWorkingSetBytes: null };
}

test('CPU utilization is measured from monotonic counter deltas, unknown until two valid samples', () => {
  const previous = { total: 1000, idle: 600, cores: 8, time: 1000 };
  assert.equal(cpuUtilization(null, previous), null);
  assert.equal(cpuUtilization(previous, { total: 2000, idle: 1100, cores: 8, time: 2000 }), 50);
  assert.equal(cpuUtilization(previous, { total: 2000, idle: 1600, cores: 8, time: 2000 }), 0);
  assert.equal(cpuUtilization(previous, { total: 900, idle: 500, cores: 8, time: 2000 }), null);
  assert.equal(cpuUtilization(previous, { total: 2000, idle: 800, cores: 4, time: 2000 }), null);
  assert.equal(cpuUtilization(previous, { total: 2000, idle: 1800, cores: 8, time: 2000 }), null);
});

test('real host sampler returns valid live memory, CPU and the metrics source supplied', async () => {
  const monitor = new HardwareMonitor();
  const first = monitor.sample(emptyGraphics(), 4096);
  assert.equal(first.architecture, process.arch);
  assert.equal(first.cpu.utilizationPercent, null);
  assert.equal(first.applicationWorkingSetBytes, 4096);
  assert.ok(first.memory.totalBytes > 0);
  assert.ok(first.memory.freeBytes >= 0 && first.memory.freeBytes <= first.memory.totalBytes);
  await new Promise(resolve => setTimeout(resolve, 1050));
  const second = monitor.sample(emptyGraphics(), null);
  assert.equal(second.applicationWorkingSetBytes, null);
  if (second.cpu.utilizationPercent !== null) assert.ok(second.cpu.utilizationPercent >= 0 && second.cpu.utilizationPercent <= 100);
  if (second.cpu.logicalCores > 0) assert.ok(second.cpu.utilizationPercent !== null);
});

test('GPU detection sanitizes malformed metadata and does not invent VRAM or driver information', () => {
  const graphics = parseGraphics({ auxAttributes: { softwareRendering: true }, gpuDevice: [
    { vendorId: 0x10de, deviceId: 0x2484, deviceString: 'NVIDIA\u0000 Test', active: true },
    { vendorId: 'invalid', deviceId: 0 }, { vendorId: -1, deviceId: 3 }, null
  ] }, { vulkan: 'disabled_off' });
  assert.equal(graphics.state, 'detected');
  assert.equal(graphics.devices.length, 1);
  assert.equal(graphics.devices[0].name, 'NVIDIA Test');
  assert.equal(graphics.devices[0].dedicatedMemoryBytes, null);
  assert.equal(graphics.devices[0].driverVersion, null);
  assert.equal(graphics.softwareRendering, true);
  assert.equal(graphics.chromiumVulkan, 'disabled_off');
  assert.equal(parseGraphics(null).state, 'unavailable');
});

test('potential acceleration remains distinct from verified runtime support', () => {
  const nvidia = parseGraphics({ gpuDevice: [{ vendorId: 0x10de, deviceId: 1 }] });
  const amd = parseGraphics({ gpuDevice: [{ vendorId: 0x1002, deviceId: 1 }] });
  const states = snapshot => Object.fromEntries(assessBackends(snapshot).map(item => [item.name, item.state]));
  assert.deepEqual(states(hardware(nvidia)), { CPU: 'candidate', CUDA: 'candidate', Vulkan: 'candidate', Metal: 'unavailable' });
  assert.equal(states(hardware(amd)).CUDA, 'unavailable');
  assert.equal(states(hardware()).CUDA, 'unknown');
  assert.equal(states(hardware(emptyGraphics(), 'darwin', 'arm64')).Metal, 'candidate');
  assert.equal(states(hardware(emptyGraphics(), 'darwin', 'x64')).Metal, 'unknown');
  assert.equal(states(hardware(nvidia, 'win32', 'arm64')).CUDA, 'unavailable');
});

test('NVIDIA CSV converts real MiB fields and preserves unsupported values', () => {
  const devices = parseNvidiaMetrics('0, 0x2D5810DE, 8151, 0, 0, 621.40\n1, 0x2D5810DE, 100, 200, N/A, N/A\n2, invalid, 123, 1, 20, 621.40\n3, 0x2D5810DE, N/A, N/A, 101, 621.40');
  assert.equal(devices.length, 3);
  assert.equal(devices[0].deviceId, 0x2d58);
  assert.equal(devices[0].dedicatedMemoryBytes, 8151 * 1024 ** 2);
  assert.equal(devices[0].usedMemoryBytes, 0);
  assert.equal(devices[0].utilizationPercent, 0);
  assert.equal(devices[1].usedMemoryBytes, null);
  assert.equal(devices[1].driverVersion, null);
  assert.equal(devices[2].dedicatedMemoryBytes, null);
  assert.equal(devices[2].utilizationPercent, null);
});

test('recommendations reserve RAM, cap threads and keep unverified acceleration off', () => {
  const sample = hardware();
  const result = recommendInference(sample);
  assert.equal(result.preferredBackend, 'CPU');
  assert.equal(result.threads, 8);
  assert.equal(result.contextTokens, 2048);
  assert.equal(result.gpuLayers, 0);
  assert.ok(result.estimatedMemoryBudgetBytes < sample.memory.freeBytes);
  sample.cpu.availableParallelism = 1;
  sample.memory.freeBytes = GIB;
  assert.equal(recommendInference(sample).threads, 1);
  assert.equal(recommendInference(sample).estimatedMemoryBudgetBytes, 0);
  sample.memory.freeBytes = null;
  assert.equal(recommendInference(sample).estimatedMemoryBudgetBytes, null);
});

test('engine assessment detects only expected portable paths and never claims file validity', t => {
  const base = path.resolve('test-output');
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, 'phase02-hardware-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'pocket.manifest.json'), JSON.stringify({ formatVersion: 1, workspaceId: randomUUID() }));
  const workspace = new Workspace(root);
  assert.ok(assessEngines(workspace, 'win32', 'x64').every(item => item.availability === 'Portable binary not found'));
  workspace.createDirectory('engines/llama/win32-x64');
  fs.writeFileSync(workspace.resolve('engines/llama/win32-x64/llama-server.exe', true), 'synthetic data, never executed');
  const [llama, llamafile, ollama] = assessEngines(workspace, 'win32', 'x64');
  assert.equal(llama.availability, 'File detected · validation pending');
  assert.equal(llama.adapterIntegrated, false);
  assert.equal(llama.role, 'Primary engine');
  assert.equal(llamafile.availability, 'Portable binary not found');
  assert.equal(ollama.availability, 'Portable binary not found');
  assert.ok(assessEngines(workspace, '../invalid', 'x64').every(item => item.availability === 'Portable path unavailable'));
});
