import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Workspace, EARLY_DIRECTORIES } from '../packages/domain/workspace.ts';
import { verifyArchive } from './signing-candidate.mjs';

if (process.platform !== 'win32') throw new Error('This diagnostic entry point is for the Windows development host.');
if (!process.argv.includes('--test-workspace')) throw new Error('Use --test-workspace to create a disposable development workspace.');
const candidateIndex = process.argv.indexOf('--candidate');
const candidate = candidateIndex === -1 ? null : path.resolve(process.argv[candidateIndex+1]);
const fixtureIndex = process.argv.indexOf('--fixture');
const fixtureBase = path.resolve('test-output');
const root = fixtureIndex === -1 ? path.join(fixtureBase,'development-' + randomUUID()) : path.resolve(process.argv[fixtureIndex+1]);
if (!root.startsWith(fixtureBase+path.sep) || !path.basename(root).startsWith('development-')) throw new Error('Development fixture must be in test-output/development-*');
if (fixtureIndex === -1) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'pocket.manifest.json'), JSON.stringify({ formatVersion: 1, workspaceId: randomUUID() }));
}
const workspace = new Workspace(root);
workspace.validateStorage();
for (const folder of EARLY_DIRECTORIES) workspace.createDirectory(folder);
const environment = { ...process.env };
for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_ENABLE_LOGGING', 'ELECTRON_LOG_FILE', 'ELECTRON_ENABLE_STACK_DUMPING']) delete environment[key];
environment.POCKET_WORKSPACE = root;
for (const name of ['TEMP', 'TMP', 'TMPDIR']) environment[name] = workspace.resolve('temp');
const executable = candidate ? path.join(candidate,'package','applications','windows-x64','electron.exe') : path.resolve('node_modules/electron/dist/electron.exe');
const application = path.resolve('dist/app');
if (candidate) {
  const plan = JSON.parse(fs.readFileSync(path.join(candidate,'SIGNING_PLAN.json'),'utf8'));
  if (await verifyArchive(path.join(candidate,'package'),plan.appFiles) !== plan.archiveHeaderSha256) throw new Error('Candidate archive differs from signing plan');
}
console.log('Development fixture:', root);
try {
const child = spawn(executable, [
  '--user-data-dir=' + workspace.resolve('runtime/profile'),
  '--disk-cache-dir=' + workspace.resolve('cache/chromium'),
  '--disable-background-networking', '--disable-http-cache', '--disable-component-update',
  ...(candidate ? [] : [application])
], { env: environment, cwd: root, stdio: 'inherit', windowsHide: false });
child.on('error', error => { console.error('Development runtime launch failed:', error.code, error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { console.log('Development runtime exit:', code, signal); process.exitCode = code ?? 1; });
} catch (error) {
  console.error('Development runtime launch failed:', error.code, error.message);
  process.exitCode = 1;
}
