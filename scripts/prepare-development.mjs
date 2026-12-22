import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPackage } from '@electron/asar';
import { readBaseline, releaseDigest, hardenElectron, verifyArchive } from './signing-candidate.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use the native Windows x64 development host.');
if (!process.argv[2]) throw new Error('Provide the previously verified loose Windows package path.');
const baseline = readBaseline(path.resolve(process.argv[2]));
await import('./build.mjs');
const sourceApp = path.resolve('dist/app');
const target = path.resolve('release', 'win32-x64-development-' + randomUUID().slice(0, 8));
const packageRoot = path.join(target, 'package');
const prefix = 'applications/windows-x64/';
fs.mkdirSync(target);
for (const item of baseline.values()) {
  if (!item.relative.startsWith(prefix) || item.relative.startsWith(prefix + 'resources/app/') ||
      item.relative === prefix + 'resources/default_app.asar' || item.relative === prefix + 'Looping AI Pocket.exe') continue;
  const destination = path.join(packageRoot, item.relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(item.source, destination, fs.constants.COPYFILE_EXCL);
}
const archive = path.join(packageRoot, prefix, 'resources/app.asar');
fs.mkdirSync(path.dirname(archive), { recursive: true });
const appFiles = Object.fromEntries(fs.readdirSync(sourceApp).map(name => [name, releaseDigest(fs.readFileSync(path.join(sourceApp, name)))]));
await createPackage(sourceApp, archive);
await hardenElectron(path.join(packageRoot, prefix, 'electron.exe'), archive);
const archiveHeaderSha256 = await verifyArchive(packageRoot, appFiles);
fs.writeFileSync(path.join(target, 'DEVELOPMENT_PLAN.json'), JSON.stringify({ schemaVersion: 1, profile: 'personal', archiveHeaderSha256, appFiles }, null, 2) + '\n', { flag: 'wx' });
console.log('Verified isolated development runtime:', target);
console.log('ASAR header SHA-256:', archiveHeaderSha256);
