// Build artifacts for the Deployment Manager (DEP-0002): the output of one local build, copied out of the project and
// kept with the SHA-256 of every file, the source revision and the command that produced it. A deployment uploads an
// artifact, never the live project folder, so what was approved is exactly what is uploaded.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { childEnvironment } from '../child-env.ts';

const maxFiles = 20000;
const maxBytes = 2 * 1024 ** 3;

export const fileEntry = z.object({ path: z.string().min(1).max(4096).refine((value) => !path.posix.isAbsolute(value) && !value.split('/').includes('..')), size: z.number().int().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/) });
export const manifestSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^\d{8}T\d{9}Z-[0-9a-f]{6}$/),
  targetId: z.string().max(64),
  environment: z.enum(['development', 'staging', 'production']),
  builtAt: z.string().max(40),
  command: z.string().max(2000).nullable(),
  /** Names only: values of build variables are never recorded. */
  variables: z.array(z.string().max(128)).max(100),
  source: z.object({ revision: z.string().max(64), branch: z.string().max(255), dirty: z.boolean() }).nullable(),
  files: z.array(fileEntry).min(1).max(maxFiles),
  bytes: z.number().int().nonnegative(),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Manifest = z.infer<typeof manifestSchema>;
export type ManifestFile = z.infer<typeof fileEntry>;

/** Millisecond ids sort in creation order. */
export const newStamp = () => `${new Date().toISOString().replace(/[-:.]/g, '')}-${randomUUID().slice(0, 6)}`;

/** One checksum for the whole artifact: SHA-256 over the sorted `<sha256>  <path>` lines (the `shasum` list format). */
export function artifactChecksum(files: ManifestFile[]) {
  const lines = files.map((file) => `${file.sha256}  ${file.path}\n`).sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1));
  return createHash('sha256').update(lines.join('')).digest('hex');
}

export async function hashFile(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Regular files below `root` with forward-slash paths. Links are counted, not followed. */
export async function walkFiles(root: string) {
  const files: { path: string; size: number }[] = [];
  let bytes = 0;
  let links = 0;
  const visit = async (dir: string) => {
    for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(relative);
      else if (entry.isSymbolicLink()) links++;
      else if (entry.isFile()) {
        const { size } = await fs.stat(path.join(root, relative));
        files.push({ path: relative, size });
        bytes += size;
        if (files.length > maxFiles || bytes > maxBytes) throw new Error('The output folder is larger than 20,000 files or 2 GB; choose a build output folder, not the whole project.');
      }
    }
  };
  await visit('');
  return { files, bytes, links };
}

const git = (cwd: string, args: string[]) => new Promise<string | null>((resolve) => {
  // --no-optional-locks: reading the state never writes to the project's repository.
  execFile('git', ['--no-optional-locks', '-C', cwd, ...args], { env: childEnvironment(), timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout.trim()));
});

/** The commit the project is at, and whether tracked or new files differ from it; null outside a Git repository. */
export async function sourceRevision(folder: string): Promise<Manifest['source']> {
  const revision = await git(folder, ['rev-parse', 'HEAD']);
  if (!revision) return null;
  const [branch, status] = await Promise.all([git(folder, ['rev-parse', '--abbrev-ref', 'HEAD']), git(folder, ['status', '--porcelain', '--', '.'])]);
  return { revision, branch: branch ?? 'HEAD', dirty: status === null || status !== '' };
}

/**
 * The environment of a build: the user's own shell environment plus this target's variables. VibeForge's settings and
 * stored credentials are left out, so a build never sees them or another environment's values.
 */
export function buildEnvironment(variables: Record<string, string>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return childEnvironment({ CI: '1', ...variables }, base);
}

export function runBuild(options: { command: string; cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal; log: (line: string) => void }) {
  return new Promise<void>((resolve, reject) => {
    const windows = process.platform === 'win32';
    // Its own process group, so cancelling ends the tools the command started, not only the shell.
    const child = spawn(options.command, { cwd: options.cwd, shell: true, env: options.env, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true });
    const stop = () => {
      if (!child.pid) return;
      if (windows) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
      else try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already ended */ }
    };
    options.signal.addEventListener('abort', stop, { once: true });
    if (options.signal.aborted) stop();
    let partial = '';
    const take = (chunk: string) => {
      const lines = (partial + chunk).split(/\r?\n/);
      partial = lines.pop() ?? '';
      for (const line of lines) options.log(line);
    };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    child.on('error', reject);
    child.on('close', (code) => {
      options.signal.removeEventListener('abort', stop);
      if (partial) options.log(partial);
      if (options.signal.aborted) reject(new Error('cancelled'));
      else if (code === 0) resolve();
      else reject(new Error(`The build command exited with ${code}. No artifact was kept from it.`));
    });
  });
}

export class ArtifactStore {
  readonly root: string;
  constructor(root: string) { this.root = root; }
  private folder(targetId: string) { return path.join(this.root, z.uuid().parse(targetId)); }
  filesFolder(manifest: Pick<Manifest, 'targetId' | 'id'>) { return path.join(this.folder(manifest.targetId), manifest.id, 'files'); }

  /** Copies `output` into the store. The artifact appears under its final name only once it is complete. */
  async keep(output: string, details: Omit<Manifest, 'version' | 'id' | 'files' | 'bytes' | 'checksum' | 'builtAt'>, signal: AbortSignal, log: (line: string) => void): Promise<Manifest> {
    const { files, bytes, links } = await walkFiles(output);
    if (!files.length) throw new Error('The output folder is empty; there is nothing to keep.');
    if (links) log(`Skipped ${links} symbolic link${links === 1 ? '' : 's'}; only regular files are deployed.`);
    const id = newStamp();
    const partial = path.join(this.folder(details.targetId), `.partial-${id}`);
    try {
      const entries: ManifestFile[] = [];
      for (const file of files) {
        signal.throwIfAborted();
        const copy = path.join(partial, 'files', file.path);
        await fs.mkdir(path.dirname(copy), { recursive: true, mode: 0o700 });
        await fs.copyFile(path.join(output, file.path), copy);
        // Hash the kept copy: that is what will be uploaded.
        entries.push({ path: file.path, size: (await fs.stat(copy)).size, sha256: await hashFile(copy) });
      }
      const manifest: Manifest = { version: 1, id, builtAt: new Date().toISOString(), ...details, files: entries, bytes, checksum: artifactChecksum(entries) };
      await fs.writeFile(path.join(partial, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
      await fs.rename(partial, path.join(this.folder(details.targetId), id));
      return manifest;
    } finally { await fs.rm(partial, { recursive: true, force: true }); }
  }

  async read(targetId: string, id: string): Promise<Manifest> {
    if (!/^\d{8}T\d{9}Z-[0-9a-f]{6}$/.test(id)) throw new Error('Choose a build from the list.');
    const text = await fs.readFile(path.join(this.folder(targetId), id, 'manifest.json'), 'utf8').catch(() => { throw new Error('That build is no longer kept on this computer. Build again.'); });
    const manifest = manifestSchema.safeParse(JSON.parse(text));
    if (!manifest.success || manifest.data.targetId !== targetId) throw new Error('The record of that build is damaged. Build again.');
    return manifest.data;
  }

  /** Newest first. Damaged entries are skipped here and reported when used. */
  async list(targetId: string) {
    const names = (await fs.readdir(this.folder(targetId)).catch(() => [] as string[])).filter((name) => !name.startsWith('.')).sort().reverse();
    const found = await Promise.all(names.map((name) => this.read(targetId, name).catch(() => null)));
    return found.filter((manifest) => manifest !== null);
  }

  /** Re-hashes every kept file and refuses an artifact that differs from its manifest. */
  async verify(manifest: Manifest, signal: AbortSignal) {
    const root = this.filesFolder(manifest);
    for (const file of manifest.files) {
      signal.throwIfAborted();
      if (await hashFile(path.join(root, file.path)).catch(() => null) !== file.sha256) throw new Error(`The kept build was changed after it was made (${file.path}). Nothing was uploaded. Build again.`);
    }
    if (artifactChecksum(manifest.files) !== manifest.checksum) throw new Error('The kept build does not match its checksum. Nothing was uploaded. Build again.');
  }

  /** Keeps the newest `count` builds and any in `protectedIds`; returns what was removed. */
  async prune(targetId: string, count: number, protectedIds: string[]) {
    const all = await this.list(targetId);
    const old = all.slice(count).filter((manifest) => !protectedIds.includes(manifest.id));
    for (const manifest of old) await fs.rm(path.join(this.folder(targetId), manifest.id), { recursive: true, force: true });
    return old.map((manifest) => manifest.id);
  }

  async removeAll(targetId: string) { await fs.rm(this.folder(targetId), { recursive: true, force: true }); }
}
