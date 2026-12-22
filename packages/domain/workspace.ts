import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { INSTITUTIONAL_DIRECTORIES, parseProfile } from '../contracts/deployment.ts';
import type { DeploymentProfile } from '../contracts/deployment.ts';

export const MANIFEST = 'pocket.manifest.json';
export const PERSONAL_ACCESS_RECORD='config/personal-access.json';
export const PERSONAL_ACCESS_RECOVERY='backups/personal-access-recovery.json';
export const PERSONAL_PROFILES_RECORD='config/personal-profiles.enc';
export const PERSONAL_PROFILES_RECOVERY='backups/personal-profiles-recovery.enc';
const VAULT_MAGIC=Buffer.from('POCKENC1');
const VAULT_OVERHEAD=VAULT_MAGIC.length+12+16;
export const REQUIRED_DIRECTORIES = ['runtime', 'engines', 'models', 'vault', 'workspace', 'config', 'cache', 'temp', 'backups', 'logs', 'licences'] as const;
export const EARLY_DIRECTORIES = ['runtime/profile', 'runtime/session', 'runtime/crash', 'cache/chromium', 'temp', 'logs'] as const;
export const MIN_FREE_BYTES = 128 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveRelative(root: string, relative: string): string {
  if (!relative || relative.includes('\\') || relative.includes(':') || relative.includes('\0') ||
      relative.split('/').some(part => !part || part === '.' || part === '..' || /[<>|"?*\x00-\x1f]/.test(part) ||
        /[. ]$/.test(part) || /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error('Unsafe workspace-relative path');
  }
  const target = path.resolve(root, ...relative.split('/'));
  const difference = path.relative(root, target);
  if (!difference || difference.startsWith('..' + path.sep) || path.isAbsolute(difference)) throw new Error('Path escaped workspace');
  return target;
}

function inspectAncestors(root: string): void {
  for (let current = root; ; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Workspace may not use a symbolic link or junction');
    if (path.dirname(current) === current) break;
  }
}

export function readManifest(root: string): { formatVersion: 1; workspaceId: string; deploymentProfile: DeploymentProfile } {
  const file = path.join(root, MANIFEST);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > 4096) throw new Error('Invalid workspace manifest');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (manifest?.formatVersion !== 1 || typeof manifest.workspaceId !== 'string' || !UUID.test(manifest.workspaceId)) throw new Error('Unsupported or invalid workspace manifest');
  return { formatVersion: 1, workspaceId: manifest.workspaceId,
    deploymentProfile: manifest.deploymentProfile === undefined ? 'personal' : parseProfile(manifest.deploymentProfile) };
}

export function discoverWorkspace(startLocation: string): string {
  let current = path.resolve(startLocation);
  if (!fs.statSync(current).isDirectory()) current = path.dirname(current);
  for (;;) {
    if (fs.existsSync(path.join(current, MANIFEST))) {
      inspectAncestors(current);
      readManifest(current);
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error('No pocket.manifest.json found');
    current = parent;
  }
}

export class Workspace {
  readonly root: string;
  readonly id: string;
  readonly deploymentProfile: DeploymentProfile;
  private readonly device: bigint;
  private readonly inode: bigint;
  private protectedKey:Buffer|null=null;
  private personalProfile:{id:string;name:string;legacy:boolean}|null=null;
  constructor(root: string) {
    this.root = path.resolve(root);
    inspectAncestors(this.root);
    const manifest = readManifest(this.root);
    this.id = manifest.workspaceId;
    this.deploymentProfile = manifest.deploymentProfile;
    const stat = fs.statSync(this.root, { bigint: true });
    this.device = stat.dev;
    this.inode = stat.ino;
    if (!stat.isDirectory()) throw new Error('Workspace root is not a directory');
  }
  assertPresent(): void {
    inspectAncestors(this.root);
    const stat = fs.statSync(this.root, { bigint: true });
    const manifest = readManifest(this.root);
    if (stat.dev !== this.device || stat.ino !== this.inode || manifest.workspaceId !== this.id ||
        manifest.deploymentProfile !== this.deploymentProfile)
      throw new Error('Workspace was disconnected or replaced');
  }
  resolve(relative: string, allowMissing = false): string {
    this.assertPresent();
    resolveRelative(this.root,relative);
    relative=this.physicalRelative(relative);
    const target = resolveRelative(this.root, relative);
    let current = this.root;
    for (const component of relative.split('/')) {
      current = path.join(current, component);
      try {
        const stat = fs.lstatSync(current, { bigint: true });
        if (stat.isSymbolicLink() || stat.dev !== this.device || (stat.isFile() && stat.nlink > 1n))
          throw new Error('Link or mounted volume is outside the authorized workspace');
      } catch (error) {
        if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
    }
    return target;
  }
  private scoped(relative:string):boolean{return ['projects','workspace','backups/deleted-projects'].some(prefix=>relative===prefix||relative.startsWith(prefix+'/'));}
  private physicalRelative(relative:string):string{return this.personalProfile&&this.scoped(relative)?'profiles/'+this.personalProfile.id+'/'+relative:relative;}
  logicalPath(absolute:string):string{
    const relative=path.relative(this.root,absolute).split(path.sep).join('/');
    const prefix=this.personalProfile?'profiles/'+this.personalProfile.id+'/':null;
    return prefix&&relative.startsWith(prefix)?relative.slice(prefix.length):relative;
  }
  selectPersonalProfile(profile:{id:string;name:string;legacy:boolean}):void{
    if(this.deploymentProfile!=='personal'||!this.protectedKey||this.personalProfile||!UUID.test(profile.id))throw new Error('Invalid profile selection');
    for(const folder of ['projects','workspace','backups/deleted-projects'])if(!fs.statSync(this.resolve('profiles/'+profile.id+'/'+folder)).isDirectory())throw new Error('Profile storage is unavailable');
    this.personalProfile={...profile};
  }
  activePersonalProfile():{id:string;name:string}|null{return this.personalProfile?{id:this.personalProfile.id,name:this.personalProfile.name}:null;}
  hasPersonalProfiles():boolean{return [PERSONAL_PROFILES_RECORD,PERSONAL_PROFILES_RECOVERY].some(file=>fs.existsSync(this.resolve(file,true)));}
  availableBytes(): number {
    this.assertPresent();
    const stat = fs.statfsSync(this.root, { bigint: true });
    return Number(stat.bavail * stat.bsize);
  }
  validateStorage(minimumBytes = MIN_FREE_BYTES, available = () => this.availableBytes()): number {
    this.assertPresent();
    const bytes = available();
    if (!Number.isFinite(bytes) || bytes < minimumBytes) throw new Error('Insufficient workspace storage');
    const probe = this.resolve('.pocket-probe-' + randomUUID(), true);
    let fd: number | undefined;
    let created = false;
    try {
      fd = fs.openSync(probe, 'wx', 0o600);
      created = true;
      fs.writeFileSync(fd, 'storage validation');
      fs.fsyncSync(fd);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      if (created) {
        this.assertPresent();
        fs.unlinkSync(probe);
      }
    }
    return bytes;
  }
  createDirectory(relative: string): void {
    let partial = '';
    for (const part of relative.split('/')) {
      partial = partial ? partial + '/' + part : part;
      const target = this.resolve(partial, true);
      if (!fs.existsSync(target)) fs.mkdirSync(target);
      if (!fs.lstatSync(this.resolve(partial)).isDirectory()) throw new Error('Expected directory: ' + partial);
    }
  }
  initialize(): void {
    this.validateStorage();
    for (const directory of [...this.requiredDirectories(), ...EARLY_DIRECTORIES]) this.createDirectory(directory);
  }
  requiredDirectories(): readonly string[] {
    return this.deploymentProfile === 'personal' ? REQUIRED_DIRECTORIES :
      ['runtime', 'engines', 'models', 'cache', 'temp', 'logs', 'licences', ...INSTITUTIONAL_DIRECTORIES];
  }
  integrity(): boolean {
    this.assertPresent();
    return this.requiredDirectories().every(directory => {
      try { return fs.lstatSync(this.resolve(directory)).isDirectory(); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    });
  }
  flushDirectory(relative: string): void {
    this.assertPresent();
    if (process.platform === 'win32') return; // Node cannot open a directory handle for flushing on Windows.
    const fd = fs.openSync(this.resolve(relative), 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  isProtectionEnabled():boolean{return [PERSONAL_ACCESS_RECORD,PERSONAL_ACCESS_RECOVERY].some(relative=>fs.existsSync(this.resolve(relative,true)));}
  isProtectedStorageUnlocked():boolean{return this.protectedKey!==null;}
  unlockProtectedStorage(key:Buffer):void{
    if(this.deploymentProfile!=='personal'||key.length!==32)throw new Error('Invalid Personal vault key');
    this.lockProtectedStorage();this.protectedKey=Buffer.from(key);
  }
  lockProtectedStorage():void{this.protectedKey?.fill(0);this.protectedKey=null;this.personalProfile=null;}
  private dataKey():Buffer|null{
    if(this.protectedKey)return this.protectedKey;
    if(this.isProtectionEnabled())throw new Error('Unlock Pocket before accessing protected data');
    return null;
  }
  requireProtectedAccess():void{this.dataKey();}
  private associatedData(logicalRelative:string):Buffer{const identity=this.personalProfile&&!this.personalProfile.legacy&&this.scoped(logicalRelative)?this.personalProfile.id+'\0'+logicalRelative:logicalRelative;return Buffer.from('Pocket file v1\0'+this.id+'\0'+identity,'utf8');}
  private seal(content:Buffer,logicalRelative:string):Buffer{
    const key=this.dataKey();if(!key)return content;
    resolveRelative(this.root,logicalRelative);
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce,{authTagLength:16});
    cipher.setAAD(this.associatedData(logicalRelative));
    const encrypted=Buffer.concat([cipher.update(content),cipher.final()]);
    return Buffer.concat([VAULT_MAGIC,nonce,cipher.getAuthTag(),encrypted]);
  }
  isEncryptedFile(relative:string):boolean{
    const fd=fs.openSync(this.resolve(relative),'r');try{const magic=Buffer.alloc(VAULT_MAGIC.length);return fs.readSync(fd,magic,0,magic.length,null)===magic.length&&magic.equals(VAULT_MAGIC);}finally{fs.closeSync(fd);}
  }
  private openEnvelope(raw:Buffer,logicalRelative:string):Buffer{
    const key=this.dataKey();
    if(!key){if(raw.subarray(0,VAULT_MAGIC.length).equals(VAULT_MAGIC))throw new Error('Encrypted Pocket data requires the correct password');return raw;}
    if(raw.length<VAULT_OVERHEAD||!raw.subarray(0,VAULT_MAGIC.length).equals(VAULT_MAGIC))throw new Error('Unencrypted protected file; migration or recovery is required');
    const decipher=createDecipheriv('aes-256-gcm',key,raw.subarray(8,20),{authTagLength:16});
    decipher.setAAD(this.associatedData(logicalRelative));decipher.setAuthTag(raw.subarray(20,36));
    try{return Buffer.concat([decipher.update(raw.subarray(36)),decipher.final()]);}catch{throw new Error('Protected file authentication failed');}
  }
  protectedSize(relative:string):number{
    const stat=fs.lstatSync(this.resolve(relative));if(!stat.isFile()||stat.nlink>1)throw new Error('Invalid protected file');
    const key=this.dataKey();if(!key){if(this.isEncryptedFile(relative))throw new Error('Encrypted Pocket data requires the correct password');return stat.size;}
    if(stat.size<VAULT_OVERHEAD||!this.isEncryptedFile(relative))throw new Error('Invalid protected file envelope');
    return stat.size-VAULT_OVERHEAD;
  }
  readProtectedFile(relative:string,limit:number,logicalRelative=relative):Buffer{
    const target=this.resolve(relative),before=fs.lstatSync(target),key=this.dataKey();
    if(!before.isFile()||before.nlink>1||before.size>limit+(key?VAULT_OVERHEAD:0))throw new Error('Protected file exceeds its size limit');
    const handle=fs.openSync(target,'r');
    try{const start=fs.fstatSync(handle);if(start.ino!==before.ino||start.dev!==before.dev||start.size!==before.size||start.mtimeMs!==before.mtimeMs||start.nlink>1)throw new Error('Protected file changed before reading');
      const raw=fs.readFileSync(handle),end=fs.fstatSync(handle);if(raw.length!==start.size||end.size!==start.size||end.mtimeMs!==start.mtimeMs||end.nlink>1)throw new Error('Protected file changed during reading');
      return this.openEnvelope(raw,logicalRelative);
    }finally{fs.closeSync(handle);}
  }
  writeProtectedFile(relative:string,content:Buffer,exclusive=false,logicalRelative=relative):void{
    const raw=this.seal(content,logicalRelative);
    if(!exclusive){this.atomicWrite(relative,raw);return;}
    const target=this.resolve(relative,true);const handle=fs.openSync(target,'wx',0o600);let committed=false;
    try{fs.writeFileSync(handle,raw);fs.fsyncSync(handle);committed=true;}finally{fs.closeSync(handle);if(!committed)try{fs.unlinkSync(this.resolve(relative));}catch{/* interrupted storage */}}
  }
  migrateProtectedFile(relative:string,limit:number,logicalRelative=relative):void{
    if(!this.protectedKey)throw new Error('Vault must be unlocked for migration');
    if(this.isEncryptedFile(relative)){this.readProtectedFile(relative,limit,logicalRelative).fill(0);return;}
    const target=this.resolve(relative),before=fs.lstatSync(target);if(!before.isFile()||before.nlink>1||before.size>limit)throw new Error('Protected migration file is too large or invalid');
    const bytes=fs.readFileSync(target),after=fs.lstatSync(target);
    try{if(bytes.length!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino)throw new Error('File changed during privacy migration');
      const sealed=this.seal(bytes,logicalRelative);const verified=this.openEnvelope(sealed,logicalRelative);try{if(!verified.equals(bytes))throw new Error('Encrypted migration verification failed');}finally{verified.fill(0);}
      this.atomicWrite(relative,sealed);
      const persisted=this.readProtectedFile(relative,limit,logicalRelative);try{if(!persisted.equals(bytes))throw new Error('Encrypted file read-back mismatch');}finally{persisted.fill(0);}
    }finally{bytes.fill(0);}
  }
  atomicWrite(relative: string, content: string|Buffer): void {
    const target = this.resolve(relative, true);
    const temporaryRelative = relative + '.' + randomUUID() + '.partial';
    const temporary = this.resolve(temporaryRelative, true);
    let created = false;
    try {
      const handle = fs.openSync(temporary, 'wx', 0o600);
      created = true;
      try { fs.writeFileSync(handle, content); fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
      this.assertPresent();
      this.resolve(relative, true);
      fs.renameSync(temporary, target);
      created = false;
      this.flushDirectory(relative.split('/').slice(0, -1).join('/'));
    } finally {
      if (created) {
        this.assertPresent();
        fs.unlinkSync(temporary);
      }
    }
  }
}
