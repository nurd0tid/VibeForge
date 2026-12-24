import { randomUUID } from 'node:crypto';
import { PassThrough, Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Client, SFTPWrapper, Stats } from 'ssh2';
import { closeSftp, connectSsh, openSftp, whileOpen } from './ssh.ts';
import type { VpsProfile } from './profiles';
import { normalizeRemotePath, remoteJoin, remoteParent } from './remote-parse.ts';

export interface RemoteEntry { name: string; path: string; type: 'directory' | 'file' | 'link' | 'other'; size: number; modified: number; mode: string }
const maxEntries = 5000;
export const maxUploadBytes = 2 * 1024 ** 3;

function call<T>(work: (done: (error: Error | null | undefined, value?: T) => void) => void) {
  return new Promise<T>((resolve, reject) => work((error, value) => error ? reject(error) : resolve(value as T)));
}

function kind(stats: Stats): RemoteEntry['type'] {
  if (stats.isDirectory()) return 'directory';
  if (stats.isFile()) return 'file';
  if (stats.isSymbolicLink()) return 'link';
  return 'other';
}

function permissions(mode: number) {
  const flags = 'rwxrwxrwx';
  return [...flags].map((flag, index) => (mode & (0o400 >> index) ? flag : '-')).join('');
}

function explain(error: unknown, target: string) {
  const code = (error as { code?: number }).code;
  if (code === 2) return new Error(`${target} does not exist on the server.`);
  if (code === 3) return new Error(`The server denied access to ${target}.`);
  return error instanceof Error ? error : new Error('The SFTP operation failed.');
}

async function withSftp<T>(profile: VpsProfile, signal: AbortSignal, work: (sftp: SFTPWrapper, connection: Client) => Promise<T>) {
  const connection = await connectSsh(profile, signal);
  let sftp: SFTPWrapper | undefined;
  const close = () => connection.end();
  signal.addEventListener('abort', close, { once: true });
  try {
    return await whileOpen(connection, async () => {
      sftp = await openSftp(connection);
      return work(sftp, connection);
    });
  } finally {
    signal.removeEventListener('abort', close);
    closeSftp(sftp);
    connection.end();
  }
}

/** List one remote directory. An empty path or `~` opens the login directory. */
export function listRemoteDirectory(profile: VpsProfile, input: unknown, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20000)]);
  return withSftp(profile, signal, async (sftp) => {
    const requested = typeof input === 'string' && input.trim() && input.trim() !== '~' ? normalizeRemotePath(input.trim()) : '.';
    const directory = normalizeRemotePath(await call<string>((done) => sftp.realpath(requested, done)).catch((error) => { throw explain(error, requested); }));
    const list = await call<{ filename: string; attrs: Stats }[]>((done) => sftp.readdir(directory, done)).catch((error) => { throw explain(error, directory); });
    const entries: RemoteEntry[] = list.filter((item) => item.filename !== '.' && item.filename !== '..').slice(0, maxEntries).map((item) => ({
      name: item.filename, path: remoteJoin(directory, item.filename), type: kind(item.attrs), size: item.attrs.size,
      modified: item.attrs.mtime * 1000, mode: permissions(item.attrs.mode),
    }));
    // Links are shown as folders when they point at one, so a user can follow them like a file manager does.
    await Promise.all(entries.filter((entry) => entry.type === 'link').map(async (entry) => {
      const target = await call<Stats>((done) => sftp.stat(entry.path, done)).catch(() => undefined);
      if (target?.isDirectory()) entry.type = 'directory';
    }));
    entries.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name));
    return { path: directory, parent: remoteParent(directory), entries, truncated: list.length > maxEntries + 2 };
  });
}

/**
 * Stream one remote file. The SSH connection stays open until the stream ends or the reader cancels.
 * Returns the file size so the caller can set Content-Length.
 */
export async function openRemoteDownload(profile: VpsProfile, input: unknown, signal: AbortSignal) {
  const target = normalizeRemotePath(input);
  const connection = await connectSsh(profile, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
  try {
    const sftp = await openSftp(connection);
    const stats = await call<Stats>((done) => sftp.stat(target, done)).catch((error) => { throw explain(error, target); });
    if (!stats.isFile()) throw new Error(`${target} is not a regular file.`);
    const output = new PassThrough();
    const source = sftp.createReadStream(target);
    const end = () => { closeSftp(sftp); connection.end(); };
    signal.addEventListener('abort', () => { source.destroy(); output.destroy(); end(); }, { once: true });
    pipeline(source, output).catch(() => output.destroy()).finally(end);
    return { size: stats.size, name: target.split('/').pop() || 'download', stream: Readable.toWeb(output) as ReadableStream<Uint8Array> };
  } catch (error) {
    connection.end();
    throw error;
  }
}

/** Read a small remote text file for agent inspection without creating a browser download. */
export async function readRemoteFile(profile: VpsProfile, input: unknown, requestSignal: AbortSignal, maxBytes = 512 * 1024) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20000)]);
  const target = normalizeRemotePath(input);
  return withSftp(profile, signal, async (sftp) => {
    const stats = await call<Stats>((done) => sftp.stat(target, done)).catch((error) => { throw explain(error, target); });
    if (!stats.isFile()) throw new Error(`${target} is not a regular file.`);
    if (stats.size > maxBytes) throw new Error(`The remote file is ${stats.size} bytes; agent reads are limited to ${maxBytes} bytes.`);
    const source = sftp.createReadStream(target);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of source) {
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += value.length;
        if (size > maxBytes) throw new Error(`The remote file exceeded the ${maxBytes} byte read limit.`);
        chunks.push(value);
      }
    } finally {
      source.destroy();
    }
    return { path: target, size, content: Buffer.concat(chunks).toString('utf8') };
  });
}

/**
 * Upload `body` into `directory/name`. Bytes go to a temporary sibling first and are renamed into place only when the
 * transfer completes, so a cancelled upload never leaves a truncated file under the real name. An existing file is
 * replaced only with `overwrite`.
 */
export function uploadRemoteFile(profile: VpsProfile, options: { directory: unknown; name: unknown; overwrite?: boolean }, body: ReadableStream<Uint8Array> | Readable, requestSignal: AbortSignal) {
  const directory = normalizeRemotePath(options.directory);
  const target = remoteJoin(directory, typeof options.name === 'string' ? options.name : '');
  return withSftp(profile, requestSignal, async (sftp) => {
    const existing = await call<Stats>((done) => sftp.lstat(target, done)).catch(() => undefined);
    if (existing && !options.overwrite) {
      throw Object.assign(new Error(`${target} already exists on the server.`), { status: 409 });
    }
    if (existing && !existing.isFile()) throw new Error(`${target} is not a regular file and cannot be replaced.`);
    const partial = remoteJoin(directory, `.${target.split('/').pop()}.vibeforge-${randomUUID().slice(0, 8)}.part`);
    let written = 0;
    const source = body instanceof Readable ? body : Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>);
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        written += chunk.length;
        done(written > maxUploadBytes ? new Error('The file is larger than the 2 GiB upload limit.') : null, chunk);
      },
    });
    try {
      await pipeline(source, limit, sftp.createWriteStream(partial, { mode: existing ? existing.mode & 0o7777 : 0o644 }), { signal: requestSignal });
      if (existing) {
        await call<void>((done) => sftp.ext_openssh_rename(partial, target, done))
          .catch(async () => {
            await call<void>((done) => sftp.unlink(target, done));
            await call<void>((done) => sftp.rename(partial, target, done));
          });
      } else {
        await call<void>((done) => sftp.rename(partial, target, done));
      }
    } catch (error) {
      await call<void>((done) => sftp.unlink(partial, done)).catch(() => {});
      throw explain(error, directory);
    }
    return { path: target, size: written, replaced: Boolean(existing) };
  });
}
