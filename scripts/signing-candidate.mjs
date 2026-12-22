import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createPackage, getRawHeader, extractFile, listPackage, statFile } from '@electron/asar';
import { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options, FuseState } from '@electron/fuses';
import { NtExecutable, NtExecutableResource, Resource } from 'resedit';

const APP_PREFIX = 'applications/windows-x64/';
const APP_FILES = ['deployment.json','index.html','main.cjs','package.json','preload.cjs','renderer.css','renderer.js'];
const DOCUMENT_APP_FILES = [...APP_FILES,'document-worker.mjs','pdf.mjs','pdf.worker.mjs','pdf-assets.zip','document-dependencies.txt'];
const BUNDLED_DOCUMENT_APP_FILES = [...APP_FILES,'document-worker.cjs','pdf-assets.zip','document-dependencies.txt'];
function approvedAppFiles(files){
  const sorted=[...files].sort();
  for(const inventory of [APP_FILES,DOCUMENT_APP_FILES,BUNDLED_DOCUMENT_APP_FILES])if(JSON.stringify(sorted)===JSON.stringify([...inventory].sort()))return inventory;
  throw new Error('Unexpected archive file inventory');
}
const ASAR = APP_PREFIX + 'resources/app.asar';
const ELECTRON = APP_PREFIX + 'electron.exe';
const LAUNCHER = APP_PREFIX + 'Looping AI Pocket.exe';
const PRESERVE = APP_PREFIX + 'd3dcompiler_47.dll';

export const releaseDigest = buffer => createHash('sha256').update(buffer).digest('hex');
const digestFile = file => releaseDigest(fs.readFileSync(file));

function checkedFile(root, relative) {
  const pieces = relative.split('/');
  if (!pieces.length || pieces.some(piece => !piece || piece === '.' || piece === '..' || /[\\:\x00-\x1f]/.test(piece) || /[. ]$/.test(piece)))
    throw new Error('Unsafe release-relative path: ' + relative);
  let current = root;
  for (const part of pieces) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error('Symbolic link in release: ' + relative);
  }
  if (!fs.lstatSync(current).isFile()) throw new Error('Expected release file: ' + relative);
  return current;
}

export function readBaseline(root) {
  const manifest = fs.readFileSync(checkedFile(root,'SHA256SUMS.txt'),'utf8').trimEnd();
  const entries = new Map();
  const seen = new Set();
  for (const line of manifest.split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error('Invalid release checksum record');
    const [,expected,relative] = match;
    if (!(relative.startsWith(APP_PREFIX) || relative.startsWith('licences/') || relative === 'START HERE.md')) throw new Error('Unexpected release location: ' + relative);
    if (seen.has(relative.toLowerCase())) throw new Error('Duplicate release entry: ' + relative);
    seen.add(relative.toLowerCase());
    const source = checkedFile(root,relative);
    if (digestFile(source) !== expected) throw new Error('Baseline checksum mismatch: ' + relative);
    entries.set(relative,{ relative,sha256:expected,source });
  }
  for (const mandatory of [ELECTRON,LAUNCHER,PRESERVE,...APP_FILES.map(file=>APP_PREFIX+'resources/app/'+file)])
    if (!entries.has(mandatory)) throw new Error('Missing required release file: ' + mandatory);
  return entries;
}

export const expectedFuses = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
};

export async function hardenElectron(executable, archive) {
  const headerHash = releaseDigest(Buffer.from(getRawHeader(archive).headerString,'utf8'));
  const image = NtExecutable.from(fs.readFileSync(executable));
  const resources = NtExecutableResource.from(image);
  const existing = resources.entries.filter(entry => String(entry.type).toUpperCase() === 'INTEGRITY' && String(entry.id).toUpperCase() === 'ELECTRONASAR');
  if (existing.length) throw new Error('Unexpected pre-existing ASAR integrity entry on unsigned runtime');
  const version = Resource.VersionInfo.fromEntries(resources.entries)[0];
  if (!version) throw new Error('Electron version resource is missing');
  const language = version.getAllLanguagesForStringValues()[0];
  const data = Buffer.from(JSON.stringify([{file:'resources\\app.asar',alg:'sha256',value:headerHash}]),'utf8');
  resources.entries.push({
    type:'INTEGRITY',id:'ELECTRONASAR',
    bin:data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),
    lang:language.lang,codepage:language.codepage
  });
  resources.outputResource(image);
  fs.writeFileSync(executable,Buffer.from(image.generate()));
  await flipFuses(executable,{version:FuseVersion.V1,...expectedFuses});
  return headerHash;
}

export async function verifyArchive(packageRoot, expectedAppDigests) {
  const archive = checkedFile(packageRoot,ASAR);
  const executable = checkedFile(packageRoot,ELECTRON);
  for (const forbidden of ['resources/app','resources/app.asar.unpacked','resources/default_app.asar']) {
    if (fs.existsSync(path.join(packageRoot,APP_PREFIX,forbidden))) throw new Error('Unexpected loose or fallback application: '+forbidden);
  }
  const files = listPackage(archive).map(item => item.replace(/^[/\\]+/,'').replaceAll('\\','/')).sort();
  const inventory=approvedAppFiles(files);
  if(JSON.stringify([...Object.keys(expectedAppDigests)].sort())!==JSON.stringify([...inventory].sort()))throw new Error('Unexpected verification plan inventory');
  for (const file of inventory) {
    const contents = extractFile(archive,file);
    const integrity = statFile(archive,file).integrity;
    const expected = expectedAppDigests[file];
    if (!expected || releaseDigest(contents) !== expected || integrity?.algorithm !== 'SHA256' || integrity.hash !== expected)
      throw new Error('Archive content mismatch: '+file);
  }
  const headerHash = releaseDigest(Buffer.from(getRawHeader(archive).headerString,'utf8'));
  const executableData = NtExecutable.from(fs.readFileSync(executable),{ignoreCert:true});
  const resources = NtExecutableResource.from(executableData);
  const matches = resources.entries.filter(entry=>String(entry.type).toUpperCase()==='INTEGRITY'&&String(entry.id).toUpperCase()==='ELECTRONASAR');
  if (matches.length !== 1) throw new Error('Electron ASAR integrity resource is missing or duplicated');
  const metadata = JSON.parse(Buffer.from(matches[0].bin).toString('utf8'));
  if (JSON.stringify(metadata)!==JSON.stringify([{file:'resources\\app.asar',alg:'sha256',value:headerHash}])) throw new Error('Electron ASAR integrity resource mismatch');
  const fuses = await getCurrentFuseWire(executable);
  for (const [key,value] of Object.entries(expectedFuses)) {
    if (fuses[key] !== (value?FuseState.ENABLE:FuseState.DISABLE)) throw new Error('Invalid Electron fuse: '+key);
  }
  return headerHash;
}

export async function prepareCandidate(sourceRoot, targetRoot) {
  const baseline = readBaseline(sourceRoot);
  const sourceApp = path.join(sourceRoot,APP_PREFIX,'resources/app');
  const actualAppFiles = fs.readdirSync(sourceApp).sort();
  const inventory=approvedAppFiles(actualAppFiles);
  const expectedAppDigests = Object.fromEntries(inventory.map(file=>[file,baseline.get(APP_PREFIX+'resources/app/'+file).sha256]));
  const appDeployment = JSON.parse(fs.readFileSync(path.join(sourceApp,'deployment.json'),'utf8'));
  if (appDeployment.schemaVersion !== 1 || appDeployment.profile !== 'personal') throw new Error('Only Personal Windows signing candidate is supported');
  fs.mkdirSync(targetRoot,{recursive:false});
  const packageRoot = path.join(targetRoot,'package');
  fs.mkdirSync(packageRoot);
  const copied = [];
  for (const item of baseline.values()) {
    if (item.relative.startsWith(APP_PREFIX+'resources/app/') || item.relative === APP_PREFIX+'resources/default_app.asar') continue;
    const target = path.join(packageRoot,item.relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(item.source,target,fs.constants.COPYFILE_EXCL);
    copied.push(item.relative);
  }
  const archive = path.join(packageRoot,ASAR);
  fs.mkdirSync(path.dirname(archive),{recursive:true});
  await createPackage(sourceApp,archive);
  await hardenElectron(path.join(packageRoot,ELECTRON),archive);
  const headerHash = await verifyArchive(packageRoot,expectedAppDigests);
  fs.writeFileSync(path.join(packageRoot,'pocket.manifest.json'),JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:'personal'},null,2)+'\n',{flag:'wx'});
  copied.push(ASAR);
  const files = copied.sort().map(relative=>({
    relative,sha256:digestFile(checkedFile(packageRoot,relative)),
    action: /\.(exe|dll)$/i.test(relative) ? (relative===PRESERVE?'preserve-upstream-signature':'sign') : 'preserve'
  }));
  fs.writeFileSync(path.join(packageRoot,'SHA256SUMS.txt'),files.map(item=>item.sha256+'  '+item.relative).join('\n')+'\n',{flag:'wx'});
  const plan={schemaVersion:1,profile:'personal',status:'UNSIGNED — APPROVED PUBLISHER REQUIRED',sourceChecksumManifestSha256:digestFile(path.join(sourceRoot,'SHA256SUMS.txt')),archiveHeaderSha256:headerHash,appFiles:expectedAppDigests,files};
  fs.writeFileSync(path.join(targetRoot,'SIGNING_PLAN.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
  return plan;
}

