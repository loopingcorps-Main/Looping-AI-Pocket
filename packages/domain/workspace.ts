import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { INSTITUTIONAL_DIRECTORIES, parseProfile } from '../contracts/deployment.ts';
import type { DeploymentProfile } from '../contracts/deployment.ts';

export const MANIFEST = 'pocket.manifest.json';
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
  atomicWrite(relative: string, content: string): void {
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
