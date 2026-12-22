import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Workspace } from '../packages/domain/workspace.ts';
import { defaults, loadConfig, saveConfig, validate } from '../packages/domain/config.ts';
import { parseSettings } from '../packages/domain/application-policy.ts';
import { assessBackends, cpuUtilization, emptyGraphics, HardwareMonitor, parseGraphics, recommendInference } from '../packages/domain/hardware.ts';
import { emptyNvidia, NvidiaMonitor, parseNvidiaMetrics, runBoundedQuery } from '../packages/domain/nvidia-monitor.ts';
import { PERFORMANCE_PROFILES } from '../packages/contracts/hardware.ts';
import { translate } from '../packages/contracts/localization.ts';
const GIB = 1024 ** 3;

function fixture(t, deploymentProfile = 'personal') {
  const base = path.resolve('test-output');
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, 'phase02a-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'pocket.manifest.json'), JSON.stringify({ formatVersion: 1, workspaceId: randomUUID(), deploymentProfile }));
  const workspace = new Workspace(root);
  workspace.initialize();
  return workspace;
}
function snapshot({ free = 16 * GIB, total = 32 * GIB, graphics = emptyGraphics(), nvidia = emptyNvidia() } = {}) {
  return { sampledAt: new Date().toISOString(), platform: 'win32', architecture: 'x64', machine: 'x86_64',
    cpu: { model: 'Synthetic CPU', logicalCores: 20, availableParallelism: 20, utilizationPercent: null, intervalMs: null },
    memory: { totalBytes: total, freeBytes: free }, graphics, nvidia, applicationWorkingSetBytes: null };
}
const graphics = parseGraphics({ gpuDevice: [{ vendorId: 0x8086, deviceId: 5, deviceString: 'Fixture Intel' }, { vendorId: 0x10de, deviceId: 0x2d58, deviceString: 'Fixture NVIDIA' }, { vendorId: 0x10de, deviceId: 0x2d58, deviceString: 'Fixture NVIDIA' }] });
const measured = { state: 'measured', sampledAt: new Date().toISOString(), devices: parseNvidiaMetrics('0, 0x2D5810DE, 8151, 100, 12, 621.40, Fixture NVIDIA A\n1, 0x2D5810DE, 8151, 7100, 85, 621.40, Fixture NVIDIA B') };

async function waitUntil(predicate, deadlineMs = 3000) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('Condition did not become true before deadline');
}

test('all performance profiles persist, validate through IPC, and legacy settings stay valid', t => {
  const workspace = fixture(t);
  assert.equal(loadConfig(workspace).preferences.performanceProfile, undefined);
  for (const profile of PERFORMANCE_PROFILES) {
    const value = parseSettings({ theme: 'dark', diagnostics: false, performanceProfile: profile, nvidiaMonitoring: false });
    saveConfig(workspace, { ...defaults(), ...value, setupComplete: true });
    assert.equal(loadConfig(workspace).preferences.performanceProfile, profile);
    assert.equal(loadConfig(workspace).preferences.nvidiaMonitoring, false);
  }
  assert.throws(() => parseSettings({ theme: 'dark', diagnostics: false, performanceProfile: 'exploit' }), /Invalid settings/);
  assert.throws(() => parseSettings({ theme: 'dark', diagnostics: false, nvidiaMonitoring: 'true' }), /Invalid settings/);
  assert.throws(() => validate({ ...defaults(), performanceProfile: 'exploit' }), /Invalid performance profile/);
  assert.throws(() => parseSettings({ theme: 'dark', diagnostics: false, executable: 'malicious' }), /Invalid settings/);
});

test('profile recommendations distinguish CPU, automatic, balanced, maximum and low memory', () => {
  const host = snapshot({ graphics, nvidia: measured });
  const automatic = recommendInference(host, 'automatic');
  const cpu = recommendInference(host, 'cpu-only');
  const balanced = recommendInference(host, 'balanced');
  const maximum = recommendInference(host, 'maximum-gpu');
  const low = recommendInference(host, 'low-memory');
  assert.equal(automatic.effectiveProfile, 'balanced');
  assert.equal(cpu.preferredBackend, 'CPU'); assert.equal(cpu.gpuLayers, 0);
  assert.equal(balanced.preferredBackend, 'CUDA'); assert.equal(balanced.gpuLayers, null); assert.equal(balanced.gpuOffload, 'balanced');
  assert.equal(maximum.preferredBackend, 'CUDA'); assert.equal(maximum.gpuLayers, null); assert.equal(maximum.gpuOffload, 'maximum');
  assert.equal(low.preferredBackend, 'CPU'); assert.equal(low.contextTokens, 1024); assert.equal(low.threads, 2);
  assert.ok(balanced.estimatedGpuBudgetBytes < 8151 * 1024 ** 2);
  assert.ok(maximum.estimatedGpuBudgetBytes < 8151 * 1024 ** 2); // Never sum cards.
  assert.ok(recommendInference(snapshot({free: GIB, graphics, nvidia: measured}), 'automatic').estimatedMemoryBudgetBytes === 0);
  assert.equal(recommendInference(snapshot({free: GIB, graphics, nvidia: measured}), 'maximum-gpu').preferredBackend, 'CPU');
  assert.equal(recommendInference(snapshot(), 'maximum-gpu').preferredBackend, 'CPU');
});

test('multiple GPU entries and identical vendor device IDs remain distinct', () => {
  assert.equal(graphics.devices.length, 3);
  assert.equal(measured.devices.length, 2);
  assert.equal(measured.devices[0].index, 0); assert.equal(measured.devices[1].index, 1);
  assert.equal(measured.devices[0].name, 'Fixture NVIDIA A'); assert.equal(measured.devices[1].name, 'Fixture NVIDIA B');
  assert.equal(measured.devices[1].utilizationPercent, 85);
  assert.equal(parseGraphics({ gpuDevice: [] }).state, 'unavailable');
  assert.equal(assessBackends(snapshot()).find(item => item.name === 'CUDA').state, 'unknown');
});

test('counter reset, NaN and failed OS metric reads do not fabricate resource measurements', t => {
  assert.equal(cpuUtilization({ total: 100, idle: 80, cores: 1, time: 1 }, { total: NaN, idle: 90, cores: 1, time: 2 }), null);
  t.mock.method(os, 'cpus', () => { throw Error('unavailable'); });
  t.mock.method(os, 'totalmem', () => 0);
  t.mock.method(os, 'freemem', () => -1);
  t.mock.method(os, 'availableParallelism', () => NaN);
  const result = new HardwareMonitor().sample(emptyGraphics(), NaN);
  assert.equal(result.cpu.logicalCores, null); assert.equal(result.cpu.utilizationPercent, null);
  assert.equal(result.cpu.availableParallelism, null);
  assert.equal(result.memory.totalBytes, null); assert.equal(result.memory.freeBytes, null);
  assert.equal(result.applicationWorkingSetBytes, null);
});

test('RAM and utilization refresh using successive controlled counter readings', async t => {
  let free = 9 * GIB;
  let times = { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 };
  t.mock.method(os, 'cpus', () => [{ model: 'Synthetic CPU', speed: 1, times }]);
  t.mock.method(os, 'totalmem', () => 16 * GIB);
  t.mock.method(os, 'freemem', () => free);
  const monitor = new HardwareMonitor();
  const first = monitor.sample(emptyGraphics(), null);
  assert.equal(first.cpu.utilizationPercent, null);
  free = 8 * GIB;
  times = { user: 350, nice: 0, sys: 0, idle: 1650, irq: 0 };
  await new Promise(resolve => setTimeout(resolve, 1050));
  const second = monitor.sample(emptyGraphics(), null);
  assert.equal(second.cpu.utilizationPercent, 25);
  assert.equal(second.memory.freeBytes, 8 * GIB);
});

test('missing optional utility and disabled monitoring fail gracefully; institutional never invokes the query', async t => {
  const workspace = fixture(t);
  let calls = 0;
  const absent = new NvidiaMonitor(workspace, async () => { calls++; throw Object.assign(Error('not found'), {code: 'ENOENT'}); }, 'win32');
  assert.equal(absent.current(false).state, 'not-applicable');
  assert.equal(absent.current(true, false).state, 'disabled');
  assert.equal(calls, 0);
  assert.equal(absent.current(true).state, 'pending');
  await waitUntil(() => absent.current(true).state === 'unavailable');
  await absent.stop(); assert.equal(calls, 1);
  const institutional = new NvidiaMonitor(fixture(t, 'institutional'), async () => { calls++; return ''; }, 'win32');
  assert.equal(institutional.current(true).state, 'not-applicable');
  await institutional.stop(); assert.equal(calls, 1);
});

test('bounded query rejects missing executable, terminates a timed-out real child, and waits for closure', async t => {
  const workspace = fixture(t);
  const signal = new AbortController().signal;
  await assert.rejects(runBoundedQuery(path.join(workspace.root, 'definitely-missing.exe'), [], workspace.root, process.env, signal, 500));
  const marker = path.join(workspace.root, 'timeout-child.pid');
  const childCode = "require('node:fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)";
  await assert.rejects(runBoundedQuery(process.execPath, ['-e', childCode, marker], workspace.root, process.env, signal, 1000));
  const pid = Number(fs.readFileSync(marker, 'utf8'));
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

test('shutdown aborts an in-flight real query child, waits for exit, and cannot restart', async t => {
  const workspace = fixture(t);
  const marker = path.join(workspace.root, 'shutdown-child.pid');
  const childCode = "require('node:fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)";
  const monitor = new NvidiaMonitor(workspace, (_workspace, signal) => runBoundedQuery(process.execPath, ['-e', childCode, marker], workspace.root, process.env, signal, 4000), 'win32');
  assert.equal(monitor.current(true).state, 'pending');
  await waitUntil(() => fs.existsSync(marker));
  const pid = Number(fs.readFileSync(marker, 'utf8'));
  await monitor.stop();
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
  assert.equal(monitor.current(true).state, 'not-applicable');
});

test('disabling an active query cancels it and suppresses late results without restarting', async t => {
  const workspace = fixture(t);
  let calls = 0;
  let observedAbort = false;
  const monitor = new NvidiaMonitor(workspace, (_workspace, signal) => {
    calls++;
    return new Promise(resolve => signal.addEventListener('abort', () => {
      observedAbort = true;
      resolve('0, 0x2D5810DE, 8151, 100, 12, 621.40, Fixture NVIDIA');
    }, { once: true }));
  }, 'win32');
  monitor.current(true);
  await waitUntil(() => calls === 1);
  assert.equal(monitor.current(true, false).state, 'disabled');
  await waitUntil(() => observedAbort);
  assert.equal(monitor.current(true, false).state, 'disabled');
  assert.equal(calls, 1);
  await monitor.stop();
});

test('new performance settings have French translations', () => {
  for (const label of ['Automatic', 'CPU only', 'Balanced', 'Maximum GPU performance', 'Low-memory mode', 'Performance profile', 'NVIDIA driver monitoring']) assert.notEqual(translate('fr', label), label);
});
