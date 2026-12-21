import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const [platform,arch,profile='personal'] = process.argv.slice(2);
if (platform !== process.platform || arch !== process.arch) throw new Error('Run packaging on the target native architecture.');
if (!['personal','institutional'].includes(profile)) throw new Error('Unknown deployment profile.');
if (profile === 'institutional' && platform !== 'darwin') throw new Error('Institutional native deployment is initially macOS only.');
await import('./build.mjs');
const source = path.resolve('node_modules/electron/dist');
const root = path.resolve('release', platform+'-'+arch+(profile === 'institutional' ? '-institutional' : ''));
const marker = path.join(root,'pocket.manifest.json');
fs.mkdirSync(root,{recursive:true});
if (!fs.existsSync(marker)) fs.writeFileSync(marker,JSON.stringify({formatVersion:1,workspaceId:randomUUID(),deploymentProfile:profile},null,2));
else {
  const existing=JSON.parse(fs.readFileSync(marker,'utf8'));
  if ((existing.deploymentProfile ?? 'personal') !== profile) throw new Error('Existing workspace profile mismatch.');
}
function copyApplication(target) {
  fs.cpSync('dist/app',target,{recursive:true});
  fs.writeFileSync(path.join(target,'deployment.json'),JSON.stringify({schemaVersion:1,profile}));
}
const licenses = path.join(root,'licences');
fs.mkdirSync(licenses,{recursive:true});
for (const [input,output] of [['LICENSE','Looping-AI-Pocket.txt'],['NOTICE','Looping-AI-Pocket-NOTICE.txt']]) {
  if (fs.existsSync(input)) fs.copyFileSync(input,path.join(licenses,output));
}
for(const name of ['react','react-dom','electron']) fs.copyFileSync('node_modules/'+name+'/LICENSE',path.join(licenses,name+'.txt'));
const reactDomRequire = createRequire(fs.realpathSync('node_modules/react-dom/package.json'));
fs.copyFileSync(path.join(path.dirname(reactDomRequire.resolve('scheduler/package.json')),'LICENSE'),path.join(licenses,'scheduler.txt'));
if(platform==='win32'){
  if(!fs.existsSync(path.join(source,'electron.exe'))) throw new Error('Install the official Electron runtime first.');
  const target=path.join(root,'applications','windows-x64');
  fs.cpSync(source,target,{recursive:true});
  copyApplication(path.join(target,'resources/app'));
  const compiler=path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const { version } = JSON.parse(fs.readFileSync('package.json','utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Launcher product version must be numeric major.minor.patch.');
  const metadataFile = path.resolve('dist/launcher-version.cs');
  fs.writeFileSync(metadataFile, [
    'using System.Reflection;',
    '[assembly: AssemblyTitle("Looping AI Pocket")]',
    '[assembly: AssemblyProduct("Looping AI Pocket")]',
    '[assembly: AssemblyDescription("Looping AI Pocket portable launcher")]',
    '[assembly: AssemblyVersion("' + version + '.0")]',
    '[assembly: AssemblyFileVersion("' + version + '.0")]',
    '[assembly: AssemblyInformationalVersion("' + version + '")]',
  ].join('\n'));
  execFileSync(compiler,['/nologo','/target:winexe','/platform:x64','/reference:System.Windows.Forms.dll','/reference:System.Web.Extensions.dll','/out:'+path.join(target,'Looping AI Pocket.exe'),path.resolve('native/launcher/Windows.cs'),metadataFile],{stdio:'inherit'});
} else if(platform==='darwin'){
  const app=path.join(root,'Looping AI Pocket.app');
  execFileSync('ditto',[path.join(source,'Electron.app'),app],{stdio:'inherit'});
  copyApplication(path.join(app,'Contents/Resources/app'));
  execFileSync('swiftc',['native/launcher/Mac.swift','-o',path.join(app,'Contents/MacOS/PocketLauncher')],{stdio:'inherit'});
  execFileSync('/usr/libexec/PlistBuddy',['-c','Set :CFBundleExecutable PocketLauncher',path.join(app,'Contents/Info.plist')]);
  const info = path.join(app,'Contents/Info.plist');
  try { execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleDisplayName',info],{stdio:'pipe'}); }
  catch { execFileSync('/usr/libexec/PlistBuddy',['-c','Add :CFBundleDisplayName string Looping AI Pocket',info]); }
  execFileSync('/usr/libexec/PlistBuddy',['-c','Set :CFBundleDisplayName Looping AI Pocket',info]);
  console.log('Unsigned development bundle. Follow signing and notarization instructions before distribution.');
} else throw new Error('Unsupported platform');
if (platform === 'win32') {
  fs.copyFileSync('docs/OWNER_ACCEPTANCE_CHECKLIST.md',path.join(root,'START HERE.md'));
  const files = [];
  function collect(directory) {
    for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const file = path.join(directory,entry.name);
      if (entry.isDirectory()) collect(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  collect(path.join(root,'applications'));
  collect(path.join(root,'licences'));
  files.push(path.join(root,'START HERE.md'));
  const hashes=files.sort().map(file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex') + '  ' + path.relative(root,file).split(path.sep).join('/'));
  fs.writeFileSync(path.join(root,'SHA256SUMS.txt'),hashes.join('\n')+'\n');
}
console.log('Portable package: '+root);

