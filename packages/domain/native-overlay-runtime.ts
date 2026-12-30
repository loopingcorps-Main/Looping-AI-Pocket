import fs from 'node:fs';
import path from 'node:path';
import type {Workspace} from './workspace.ts';
import type {VerifiedSlot} from './update-package.ts';

export interface ApprovedOverlayRuntime {executable:string;host:string;marker:string}

// A runtime is never inferred from an installed Electron or from an arbitrary
// environment path. Only an explicitly accepted, authenticated release may carry
// this marker. The ordinary browser slot contains no marker and stays unchanged.
export function resolveApprovedOverlayRuntime(workspace:Workspace,slot:VerifiedSlot,platform:string,arch:string):ApprovedOverlayRuntime|null {
  if(!((platform==='win32'&&arch==='x64')||(platform==='darwin'&&['arm64','x64'].includes(arch))))return null;
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(slot.id))throw new Error('Invalid native overlay slot identity');
  const base='updates/slots/'+slot.id+'/payload/native-overlay';
  const markerRelative=base+'/activation.json',marker=workspace.resolve(markerRelative,true);
  if(!fs.existsSync(marker))return null;
  const checked=workspace.resolve(markerRelative);
  const info=fs.statSync(checked);
  if(!info.isFile()||info.size>4096)throw new Error('Invalid native overlay acceptance marker');
  const value=JSON.parse(fs.readFileSync(checked,'utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='accepted,arch,platform,schemaVersion,version'||value.schemaVersion!==1||value.accepted!==true||value.platform!==platform||value.arch!==arch||value.version!==slot.version)throw new Error('Native overlay acceptance does not match this release and target');
  const executable=workspace.resolve(base+(platform==='win32'?'/runtime/electron.exe':'/runtime/Electron.app/Contents/MacOS/Electron'));
  const host=workspace.resolve(base+'/host');
  if(!fs.statSync(executable).isFile()||!fs.statSync(host).isDirectory()||!fs.statSync(workspace.resolve(base+'/host/main.cjs')).isFile()||!fs.statSync(workspace.resolve(base+'/host/preload.cjs')).isFile()||!fs.statSync(workspace.resolve(base+'/host/package.json')).isFile())throw new Error('Approved native overlay runtime is incomplete');
  if(platform==='darwin'&&!(fs.statSync(executable).mode&0o100))throw new Error('Native Mac overlay runtime is not executable');
  if(!path.isAbsolute(executable)||!path.isAbsolute(host))throw new Error('Invalid portable overlay paths');
  return {executable,host,marker:checked};
}
