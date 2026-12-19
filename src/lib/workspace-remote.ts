// Remote development in the Code Workspace: a project folder on a saved VPS profile (src/lib/remote/profiles.ts),
// reached over the same verified SSH connection and SFTP the VPS workbench uses. The workspace lists folders, reads a
// text file and saves it back; the terminal is the existing SSH shell (src/lib/remote/terminal.ts, `vpsId`).
//
// Safety: every path is normalized and must stay inside the chosen remote project root, also after the server has
// followed links (a link to /etc inside the project cannot be read, written or deleted through). A save is refused when the
// file changed on the server since it was read (content hash), and it writes a temporary file next to the target
// and renames it over the target, so a dropped connection never leaves a half-written file.
import { createHash, randomUUID } from 'node:crypto';
import type { Client, SFTPWrapper, Stats } from 'ssh2';
import { closeSftp, connectSsh, execSsh, openSftp, whileOpen } from './remote/ssh.ts';
import type { VpsProfile } from './remote/profiles';
import { normalizeRemotePath, remoteJoin } from './remote/remote-parse.ts';
import { listRemoteDirectory } from './remote/sftp.ts';

export const MAX_REMOTE_TEXT = 4 * 1024 * 1024;
/** How a remote file is addressed in the workspace (open tabs, recent projects): vfs-remote://<profile id><path>. */
export const REMOTE_SCHEME = 'vfs-remote://';

export function remoteUri(profileId: string, path: string) {
  const normalized = normalizeRemotePath(path);
  return `${REMOTE_SCHEME}${profileId}${/^[A-Za-z]:\//.test(normalized) ? `/${normalized}` : normalized}`;
}

export function parseRemoteUri(uri: string): { profileId: string; path: string } | null {
  if (!uri.startsWith(REMOTE_SCHEME)) return null;
  const rest = uri.slice(REMOTE_SCHEME.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;
  const encodedPath = rest.slice(slash);
  return { profileId: rest.slice(0, slash), path: normalizeRemotePath(/^\/[A-Za-z]:\//.test(encodedPath) ? encodedPath.slice(1) : encodedPath) };
}

/** The normalized path, or an error when it leaves the remote project root. */
export function insideRemoteRoot(root: string, path: string) {
  const base = normalizeRemotePath(root).replace(/\/+$/, '') || '/';
  const absolute = path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);
  const target = normalizeRemotePath(absolute ? path : `${base}/${path}`);
  if (!base.startsWith('/') && !/^[A-Za-z]:\//.test(base)) throw new Error('Choose an absolute folder on the server as the remote project.');
  if (target !== base && !target.startsWith(base === '/' ? '/' : `${base}/`)) throw new Error(`${target} is outside the remote project ${base}.`);
  return target;
}

export const textHash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

function call<T>(work: (done: (error: Error | null | undefined, value?: T) => void) => void) {
  return new Promise<T>((resolve, reject) => work((error, value) => (error ? reject(error) : resolve(value as T))));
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
    // Close the SFTP channel before the SSH transport. This drains/cancels its
    // request table synchronously, avoiding a late ssh2 "No response from
    // server" callback after a cancelled transfer has already returned.
    closeSftp(sftp);
    connection.end();
  }
}

async function readAll(sftp: SFTPWrapper, path: string, size: number) {
  const handle = await call<Buffer>((done) => sftp.open(path, 'r', done));
  try {
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const read = await new Promise<number>((resolve, reject) => sftp.read(handle, buffer, offset, Math.min(65536, size - offset), offset, (error, bytes) => (error ? reject(error) : resolve(bytes))));
      if (!read) break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } finally {
    await call<void>((done) => sftp.close(handle, done)).catch(() => {});
  }
}

async function resolvedRoot(sftp: SFTPWrapper, root: string) {
  const real = normalizeRemotePath(await call<string>((done) => sftp.realpath(normalizeRemotePath(root), done)).catch((error) => { throw explain(error, root); }));
  const stats = await call<Stats>((done) => sftp.stat(real, done)).catch((error) => { throw explain(error, real); });
  if (!stats.isDirectory()) throw new Error(`${real} is not a folder.`);
  return real;
}

const within = (base: string, target: string) => target === base || target.startsWith(base === '/' ? '/' : `${base}/`);
const refused = (message: string, status = 400) => Object.assign(new Error(message), { status });

/**
 * The real location of a project path: the folder it is in, with links followed, must be inside the real root.
 * `followTarget` also follows the last part (reading and saving a linked file); otherwise the entry itself is meant
 * (renaming or deleting a link acts on the link, never on what it points to).
 */
async function resolveInside(sftp: SFTPWrapper, root: string, path: string, followTarget = false) {
  const target = insideRemoteRoot(root, path);
  const realRoot = await resolvedRoot(sftp, root);
  if (target === (normalizeRemotePath(root).replace(/\/+$/, '') || '/')) return { path: realRoot, root: realRoot };
  const slash = target.lastIndexOf('/');
  const parent = await call<string>((done) => sftp.realpath(target.slice(0, slash) || '/', done)).catch((error) => { throw explain(error, target); });
  let real = remoteJoin(parent, target.slice(slash + 1));
  if (followTarget) {
    const link = await lstat(sftp, real);
    if (link?.isSymbolicLink()) real = normalizeRemotePath(await call<string>((done) => sftp.realpath(real, done)).catch((error) => { throw explain(error, target); }));
  }
  if (!within(realRoot, real)) throw refused(`${target} leads outside the remote project ${realRoot}.`);
  return { path: real, root: realRoot };
}

/** The entry itself (a link is not followed); undefined only when it does not exist. */
function lstat(sftp: SFTPWrapper, path: string) {
  return call<Stats>((done) => sftp.lstat(path, done)).catch((error) => {
    if ((error as { code?: number }).code === 2) return undefined;
    throw explain(error, path);
  });
}

/** The remote project root as the server resolves it (links followed), checked to be a folder. */
export async function openRemoteProject(profile: VpsProfile, root: string, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20000)]);
  return withSftp(profile, signal, async (sftp) => ({ root: await resolvedRoot(sftp, root) }));
}

/** One folder of the remote project. */
export async function listRemoteFolder(profile: VpsProfile, root: string, path: string, signal: AbortSignal) {
  const target = insideRemoteRoot(root, path || root);
  const listing = await listRemoteDirectory(profile, target, signal);
  // The listing follows links: one that leads out of the project is refused (the root itself may be a link).
  if (!within(normalizeRemotePath(root).replace(/\/+$/, '') || '/', listing.path)) {
    const real = await openRemoteProject(profile, root, signal);
    if (!within(real.root, listing.path)) throw refused(`${target} leads outside the remote project ${real.root}.`);
  }
  return { path: listing.path, entries: listing.entries, truncated: listing.truncated };
}

/** A text file of the remote project, with the hash a later save compares against. */
export async function readRemoteText(profile: VpsProfile, root: string, path: string, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]);
  return withSftp(profile, signal, async (sftp) => {
    const { path: target } = await resolveInside(sftp, root, path, true);
    const stats = await call<Stats>((done) => sftp.stat(target, done)).catch((error) => { throw explain(error, target); });
    if (!stats.isFile()) throw new Error(`${target} is not a file.`);
    if (stats.size > MAX_REMOTE_TEXT) throw new Error(`${target} is larger than 4 MB. Open it in a terminal instead.`);
    const bytes = await readAll(sftp, target, stats.size);
    if (bytes.includes(0)) throw new Error(`${target} looks like a binary file and is not opened as text.`);
    return { path: target, content: bytes.toString('utf8'), hash: textHash(bytes), size: stats.size, modified: stats.mtime * 1000 };
  });
}

/**
 * Save a text file. `expectedHash` is the hash from the read (or null for a new file): when the file on the server is
 * different, nothing is written and the error says so. The write goes to a temporary file, then replaces the target
 * (keeping its permissions).
 */
export async function writeRemoteText(profile: VpsProfile, root: string, path: string, content: string, expectedHash: string | null, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  const data = Buffer.from(content, 'utf8');
  if (data.length > MAX_REMOTE_TEXT) throw new Error('The file is larger than 4 MB and was not saved.');
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]);
  return withSftp(profile, signal, async (sftp) => {
    const { path: target } = await resolveInside(sftp, root, path, true);
    const current = await lstat(sftp, target);
    if (current && !current.isFile()) throw new Error(`${target} is not a file.`);
    if (expectedHash === null && current) throw Object.assign(new Error(`${target} already exists on the server.`), { status: 409 });
    if (expectedHash !== null) {
      if (!current) throw Object.assign(new Error(`${target} was deleted on the server since it was opened.`), { status: 409 });
      const now = textHash(await readAll(sftp, target, current.size));
      if (now !== expectedHash) throw Object.assign(new Error(`${target} changed on the server since it was opened. Reload it or compare before saving.`), { status: 409 });
    }
    const slash = target.lastIndexOf('/');
    const temporary = remoteJoin(target.slice(0, slash) || '/', `.${target.slice(slash + 1)}.vibeforge-${randomUUID().slice(0, 8)}.tmp`);
    const handle = await call<Buffer>((done) => sftp.open(temporary, 'w', done)).catch((error) => { throw explain(error, temporary); });
    try {
      let offset = 0;
      while (offset < data.length) {
        const length = Math.min(65536, data.length - offset);
        await call<void>((done) => sftp.write(handle, data, offset, length, offset, (error) => done(error)));
        offset += length;
      }
    } catch (error) {
      await call<void>((done) => sftp.close(handle, done)).catch(() => {});
      await call<void>((done) => sftp.unlink(temporary, done)).catch(() => {});
      throw explain(error, target);
    }
    await call<void>((done) => sftp.close(handle, done));
    try {
      if (current) await call<void>((done) => sftp.chmod(temporary, current.mode & 0o7777, done)).catch(() => {});
      // OpenSSH's posix-rename replaces the target in one step; plain SFTP rename refuses an existing target.
      const extensions = (sftp as unknown as { _extensions?: Record<string, string> })._extensions ?? {};
      if (extensions['posix-rename@openssh.com']) await call<void>((done) => sftp.ext_openssh_rename(temporary, target, done));
      else {
        if (current) await call<void>((done) => sftp.unlink(target, done));
        await call<void>((done) => sftp.rename(temporary, target, done));
      }
    } catch (error) {
      await call<void>((done) => sftp.unlink(temporary, done)).catch(() => {});
      throw explain(error, target);
    }
    const saved = await call<Stats>((done) => sftp.stat(target, done));
    return { path: target, hash: textHash(data), size: saved.size, modified: saved.mtime * 1000 };
  });
}

/** Entries one delete may remove. A larger folder is refused: it belongs in a terminal. */
export const MAX_REMOTE_DELETE = 5000;

/** Create an empty file or a folder named `name` inside the project folder `parent`. Nothing existing is replaced. */
export async function createRemoteEntry(profile: VpsProfile, root: string, parent: string, name: string, kind: 'file' | 'directory', requestSignal: AbortSignal) {
  const wanted = remoteJoin(insideRemoteRoot(root, parent || root), name);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]);
  return withSftp(profile, signal, async (sftp) => {
    const { path: target } = await resolveInside(sftp, root, wanted);
    if (await lstat(sftp, target)) throw refused(`${target} already exists on the server.`, 409);
    if (kind === 'directory') await call<void>((done) => sftp.mkdir(target, done)).catch((error) => { throw explain(error, target); });
    else {
      const handle = await call<Buffer>((done) => sftp.open(target, 'wx', done)).catch((error) => { throw explain(error, target); });
      await call<void>((done) => sftp.close(handle, done));
    }
    return { path: target };
  });
}

/** Give an entry another name in the same folder. An existing entry is never replaced; a link is renamed itself. */
export async function renameRemoteEntry(profile: VpsProfile, root: string, path: string, name: string, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]);
  return withSftp(profile, signal, async (sftp) => {
    const source = await resolveInside(sftp, root, path);
    if (source.path === source.root) throw refused('The remote project folder itself is not renamed here.');
    if (!(await lstat(sftp, source.path))) throw refused(`${source.path} does not exist on the server.`);
    const target = remoteJoin(source.path.slice(0, source.path.lastIndexOf('/')) || '/', name);
    if (await lstat(sftp, target)) throw refused(`${target} already exists on the server.`, 409);
    await call<void>((done) => sftp.rename(source.path, target, done)).catch((error) => { throw explain(error, source.path); });
    return { from: source.path, path: target };
  });
}

/** Move an entry to another folder of the project. Nothing is replaced, and a folder cannot go into itself. */
export async function moveRemoteEntry(profile: VpsProfile, root: string, path: string, folder: string, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  insideRemoteRoot(root, folder || root);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]);
  return withSftp(profile, signal, async (sftp) => {
    const source = await resolveInside(sftp, root, path);
    if (source.path === source.root) throw refused('The remote project folder itself is not moved here.');
    const entry = await lstat(sftp, source.path);
    if (!entry) throw refused(`${source.path} does not exist on the server.`);
    const destination = (await resolveInside(sftp, root, folder || root, true)).path;
    if (!(await call<Stats>((done) => sftp.stat(destination, done)).catch((error) => { throw explain(error, destination); })).isDirectory()) throw refused(`${destination} is not a folder.`);
    if (entry.isDirectory() && within(source.path, destination)) throw refused('A folder cannot be moved into itself.');
    const target = remoteJoin(destination, source.path.slice(source.path.lastIndexOf('/') + 1));
    if (target === source.path) throw refused(`${target} is already in that folder.`);
    if (await lstat(sftp, target)) throw refused(`${target} already exists on the server.`, 409);
    await call<void>((done) => sftp.rename(source.path, target, done)).catch((error) => {
      // SFTP has no code of its own for a move to another disk; it answers with a general failure.
      throw (error as { code?: number }).code === 4 ? new Error(`The server could not move ${source.path}. If the folder is on another disk, move it in the terminal.`) : explain(error, source.path);
    });
    return { from: source.path, path: target };
  });
}

/** Folders a remote search does not enter: version control, dependencies and build output. */
export const REMOTE_SEARCH_SKIPS = ['.git', 'node_modules', '.next', 'dist', 'build', '.dart_tool', '__pycache__', '.venv', 'target', 'vendor'];
const MAX_REMOTE_MATCHES = 1000;

// Runs on the server as sh -c SCRIPT sh <folder> <text> <grep flags> <skipped names…>. The search text is an argument,
// never part of the script. One line, so that any login shell passes it on unchanged.
const SEARCH_SCRIPT = [
  'root=$1; text=$2; flags=$3; shift 3',
  'grep -I x /dev/null 2>/dev/null; [ $? -gt 1 ] || flags="$flags -I"',
  'limit=; command -v timeout >/dev/null 2>&1 && limit="timeout 45"',
  'first=$1; shift; for name do set -- "$@" -o -name "$name"; shift; done',
  `LC_ALL=C grep $flags -e "$text" /dev/null; [ $? -le 1 ] || exit 2`,
  `$limit find "$root" -type d "(" -name "$first" "$@" ")" -prune -o -type f -size -4096 -exec grep $flags -Hn -e "$text" "{}" + 2>/dev/null | head -n ${MAX_REMOTE_MATCHES + 1} | cut -c 1-1500`,
].join('; ');
const shellArgument = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

export type RemoteMatch = { path: string; line: number; text: string };
export function parseRemoteMatches(root: string, output: string): RemoteMatch[] {
  const prefix = root === '/' ? '/' : `${root}/`;
  return output.split('\n').flatMap((row) => {
    const match = /^(.+?):(\d+):(.*)$/.exec(row);
    return match && match[1].startsWith(prefix) ? [{ path: match[1], line: Number(match[2]), text: match[3].replace(/\r$/, '').slice(0, 500) }] : [];
  });
}

/** Text search in the remote project with the server's own find and grep; files over 2 MB and binary files are left out. */
export async function searchRemoteText(profile: VpsProfile, root: string, query: string, options: { caseSensitive?: boolean; regex?: boolean; wholeWord?: boolean }, requestSignal: AbortSignal) {
  if (!query || query.length > 500 || /[\0\r\n]/.test(query)) throw refused('Enter one line of text to search for.');
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(60000)]);
  return withSftp(profile, signal, async (sftp, connection) => {
    const real = await resolvedRoot(sftp, root);
    const flags = `-${options.regex ? 'E' : 'F'}${options.caseSensitive ? '' : 'i'}${options.wholeWord ? 'w' : ''}`;
    const command = ['sh', '-c', SEARCH_SCRIPT, 'sh', real, query, flags, ...REMOTE_SEARCH_SKIPS].map(shellArgument).join(' ');
    const { code, stdout, stderr } = await execSsh(connection, command, signal, 4 << 20);
    if (code === 2) throw refused(options.regex ? 'The server cannot read that regular expression.' : `The server could not search: ${stderr.trim().slice(0, 300) || 'grep failed.'}`);
    if (code !== 0) throw new Error(`The server could not search: ${stderr.trim().slice(0, 300) || 'it offers no POSIX shell.'}`);
    const matches = parseRemoteMatches(real, stdout);
    return { root: real, matches: matches.slice(0, MAX_REMOTE_MATCHES), truncated: matches.length > MAX_REMOTE_MATCHES };
  });
}

/** Everything a delete of `path` removes, deepest first. Links are listed as links and never entered. */
async function deletePlan(sftp: SFTPWrapper, path: string) {
  const stats = await lstat(sftp, path);
  if (!stats) throw refused(`${path} does not exist on the server.`);
  const plan: { path: string; directory: boolean }[] = [];
  const walk = async (current: string, directory: boolean) => {
    if (directory) {
      const list = await call<{ filename: string; attrs: Stats }[]>((done) => sftp.readdir(current, done)).catch((error) => { throw explain(error, current); });
      for (const item of list) {
        if (item.filename === '.' || item.filename === '..') continue;
        const child = current === '/' ? `/${item.filename}` : `${current}/${item.filename}`;
        await walk(child, item.attrs.isDirectory() && !item.attrs.isSymbolicLink());
      }
    }
    plan.push({ path: current, directory });
    if (plan.length > MAX_REMOTE_DELETE) throw refused(`${path} holds more than ${MAX_REMOTE_DELETE} entries. Delete it in the terminal instead.`);
  };
  await walk(path, stats.isDirectory());
  return plan;
}

/** What deleting `path` would remove, for the confirmation. Changes nothing. */
export async function describeRemoteDelete(profile: VpsProfile, root: string, path: string, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(60000)]);
  return withSftp(profile, signal, async (sftp) => {
    const target = await resolveInside(sftp, root, path);
    if (target.path === target.root) throw refused('The remote project folder itself is not deleted here.');
    const plan = await deletePlan(sftp, target.path);
    return { path: target.path, directory: plan.at(-1)!.directory, entries: plan.length };
  });
}

/**
 * Permanently delete an entry (a folder with its contents). `expectedEntries` is the number the user confirmed: when
 * the folder holds another number by now, nothing is deleted. A link is removed itself, never what it points to.
 */
export async function deleteRemoteEntry(profile: VpsProfile, root: string, path: string, expectedEntries: number, requestSignal: AbortSignal) {
  insideRemoteRoot(root, path);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(120000)]);
  return withSftp(profile, signal, async (sftp) => {
    const target = await resolveInside(sftp, root, path);
    if (target.path === target.root) throw refused('The remote project folder itself is not deleted here.');
    const plan = await deletePlan(sftp, target.path);
    if (plan.length !== expectedEntries) throw refused(`${target.path} changed since you confirmed (${expectedEntries} entries then, ${plan.length} now). Nothing was deleted.`, 409);
    let deleted = 0;
    for (const item of plan) {
      await call<void>((done) => (item.directory ? sftp.rmdir(item.path, done) : sftp.unlink(item.path, done))).catch((error) => {
        throw new Error(`Deleted ${deleted} of ${plan.length} entries, then stopped: ${explain(error, item.path).message}`);
      });
      deleted++;
    }
    return { path: target.path, deleted };
  });
}
