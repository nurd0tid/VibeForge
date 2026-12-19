// Deployment Manager (DEP-*): three separate steps. Build makes an artifact on this computer (artifacts.ts). Deploy
// uploads one approved artifact over SFTP into <remoteRoot>/releases/<id> and switches <remoteRoot>/current atomically.
// Restore switches back to an earlier release after checking its files against their recorded hashes.
// Every deploy or restore must echo the exact user@host:path target and the artifact checksum, and production
// additionally needs the target's name typed. Nothing runs against a server the user did not save and confirm.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { SFTPWrapper } from 'ssh2';
import { z } from 'zod';
import { open, openOrKeep, sealFor } from '../secret-box.ts';
import { artifactChecksum, ArtifactStore, buildEnvironment, manifestSchema, newStamp, runBuild, sourceRevision, type Manifest } from './artifacts.ts';
import { getProfile, type VpsProfile } from './profiles.ts';
import { closeSftp, connectSsh, openSftp, whileOpen } from './ssh.ts';

// SFTP servers on Windows use drive-qualified paths while Linux servers use POSIX
// paths. Store either form with forward slashes so the same target works through
// ssh2 on both platforms; traversal and system-folder checks stay server-side.
const remotePath = z.preprocess(
  (value) => typeof value === 'string' ? value.trim().replace(/\\/g, '/') : value,
  z.string().min(2).max(1024)
    .regex(/^(?:\/[A-Za-z0-9._\-/]+|[A-Za-z]:\/[A-Za-z0-9._\-/]+)$/, 'Use an absolute server path with letters, digits, dot, dash, underscore and slash.')
    .refine((value) => {
      const pathWithoutDrive = value.replace(/^[A-Za-z]:/, '');
      const folder = pathWithoutDrive.replace(/\/+$/, '');
      return !pathWithoutDrive.split('/').includes('..')
        && !['', '/', '/etc', '/usr', '/bin', '/sbin', '/var', '/home', '/root', '/opt', '/srv', '/windows', '/program files'].includes(folder.toLowerCase());
    }, 'Choose a dedicated deployment folder, not a system folder.'),
);

export const targetSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  environment: z.enum(['development', 'staging', 'production']),
  vpsId: z.uuid(),
  projectFolder: z.string().max(4096).refine(path.isAbsolute, 'Choose the project folder on this computer.'),
  buildCommand: z.string().trim().max(2000).optional(),
  outputFolder: z.string().trim().min(1).max(512).refine((value) => !path.isAbsolute(value) && !value.split(/[\\/]/).includes('..'), 'The output folder must be inside the project.'),
  remoteRoot: remotePath,
  keepReleases: z.number().int().min(2).max(30).default(5),
  /** Build variables of this target only. Saved encrypted; an empty value on save keeps what is stored. */
  variables: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, 'Use letters, digits and underscore in variable names.'), z.string().max(8192)).default({}),
});
export type DeployTarget = z.infer<typeof targetSchema> & { id: string };
export type DeployRecord = {
  id: string; targetId: string; kind: 'build' | 'deploy' | 'rollback'; release: string | null; previous: string | null;
  state: 'running' | 'succeeded' | 'failed' | 'cancelled'; startedAt: string; finishedAt: string | null; files: number; bytes: number; log: string[];
  environment?: DeployTarget['environment']; destination?: string;
  /** What ran: the kept build, its checksum and the commit it came from. */
  artifact?: string; checksum?: string; source?: Manifest['source'];
  /** The approval a deploy or restore ran under. */
  approval?: { at: string; destination: string; checksum: string | null; typedName: boolean };
};
type Store = { targets: DeployTarget[]; history: DeployRecord[] };

/** Release folder names: UTC time to the millisecond plus a short random suffix, e.g. 20261215T104512345Z-a1b2c3. */
const releasePattern = /^\d{8}T\d{9}Z-[0-9a-f]{6}$/;
const logLimit = 2000;

export function storeFile() {
  return process.env.VIBEFORGE_DEPLOYMENTS_FILE
    || path.join(path.dirname(process.env.VIBEFORGE_CONNECTIONS_FILE || path.join(/* turbopackIgnore: true */ process.cwd(), '.vibeforge', 'x')), 'deployments.local.json');
}

export const artifacts = () => new ArtifactStore(path.join(path.dirname(storeFile()), 'deploy-artifacts'));

function readStore(): Store {
  try { 
    const stored = { targets: [], history: [], ...JSON.parse(readFileSync(storeFile(), 'utf8')) } as Store;
    return { ...stored, targets: stored.targets.map((target) => ({ ...target, variables: mapValues(target.variables, openOrKeep) })) };
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { targets: [], history: [] };
    throw new Error('Could not read the saved deployment targets.', { cause: error });
  }
}

const mapValues = (values: Record<string, string> | undefined, change: (value: string | undefined) => string | undefined) =>
  Object.fromEntries(Object.entries(values ?? {}).map(([name, value]) => [name, change(value) ?? '']));

function writeStore(store: Store) {
  const file = storeFile();
  const sealed = { ...store, targets: store.targets.map((target) => ({ ...target, variables: mapValues(target.variables, sealFor(file)) })) };
  const temporary = `${file}.${randomUUID()}.tmp`;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(temporary, JSON.stringify(sealed, null, 2), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally { rmSync(temporary, { force: true }); }
}

/** What the page sees: variable names, never their values. */
function publicTarget({ variables, ...target }: DeployTarget) {
  return { ...target, variableNames: Object.keys(variables), destination: destinationOf(target) };
}

export function listTargets() {
  const store = readStore();
  return store.targets.map(publicTarget);
}

/** Two profiles can point at the same account on the same server. */
function sameFolder(a: Pick<DeployTarget, 'vpsId' | 'remoteRoot'>, b: Pick<DeployTarget, 'vpsId' | 'remoteRoot'>) {
  if (a.remoteRoot !== b.remoteRoot) return false;
  if (a.vpsId === b.vpsId) return true;
  try {
    const [first, second] = [getProfile('vps', a.vpsId), getProfile('vps', b.vpsId)];
    return first.host === second.host && first.port === second.port;
  } catch { return false; }
}

export function saveTarget(input: unknown) {
  const parsed = targetSchema.parse(input);
  getProfile('vps', parsed.vpsId);
  const store = readStore();
  const previous = store.targets.find((entry) => entry.id === parsed.id);
  if (parsed.id && !previous) throw new Error('That deployment target no longer exists.');
  const missing = Object.keys(parsed.variables).filter((name) => !parsed.variables[name] && !previous?.variables[name]);
  if (missing.length) throw new Error(`Enter a value for ${missing.join(', ')}.`);
  // Values never move between environments: a target switched to another environment needs its values entered again.
  if (previous && previous.environment !== parsed.environment && Object.values(parsed.variables).some((value) => !value)) {
    throw new Error(`Enter the build variables for ${parsed.environment} again; saved ${previous.environment} values are not carried over.`);
  }
  const variables = Object.fromEntries(Object.entries(parsed.variables).map(([name, value]) => [name, value || previous!.variables[name]]));
  const remoteRoot = parsed.remoteRoot.replace(/\/+$/, '');
  const shared = store.targets.find((entry) => entry.id !== parsed.id && entry.environment !== parsed.environment && sameFolder(entry, { vpsId: parsed.vpsId, remoteRoot }));
  if (shared) throw new Error(`${shared.name} (${shared.environment}) already uses that server folder. Give each environment its own folder.`);
  const target = { ...parsed, remoteRoot, variables, id: parsed.id ?? randomUUID() } as DeployTarget;
  store.targets = [...store.targets.filter((entry) => entry.id !== target.id), target];
  writeStore(store);
  return publicTarget(target);
}

/** Removes the target, its kept builds and its history from this computer. The server is not contacted. */
export async function removeTarget(id: string) {
  if ([...jobs.values()].some((job) => job.record.targetId === id && job.record.state === 'running')) throw new Error('Wait for the running job to finish, or cancel it, first.');
  const store = readStore();
  store.targets = store.targets.filter((entry) => entry.id !== id);
  store.history = store.history.filter((entry) => entry.targetId !== id);
  writeStore(store);
  await artifacts().removeAll(id);
}

export function getTarget(id: string) {
  const target = readStore().targets.find((entry) => entry.id === id);
  if (!target) throw new Error('That deployment target no longer exists.');
  return target;
}

/** The exact string a user confirms: user@host:port:/path. */
export function destinationOf(target: Pick<DeployTarget, 'vpsId' | 'remoteRoot'>, profile: VpsProfile = getProfile('vps', target.vpsId)) {
  return `${profile.username}@${profile.host}:${profile.port}:${target.remoteRoot}`;
}

export type Confirmation = { destination?: string; checksum?: string; typedName?: string };

/** Throws unless the approval names this exact destination and artifact (and, for production, the target's typed name). */
export function assertConfirmed(target: Pick<DeployTarget, 'name' | 'environment' | 'vpsId' | 'remoteRoot'>, confirmation: Confirmation, checksum: string | null) {
  if (confirmation.destination !== destinationOf(target)) throw new Error(`Confirm the exact target ${destinationOf(target)} to continue.`);
  if (checksum && confirmation.checksum !== checksum) throw new Error('The approval is for a different build. Review the build and approve it again.');
  if (target.environment === 'production' && confirmation.typedName !== target.name) throw new Error(`Production needs the target name typed exactly: ${target.name}.`);
}

export function history(targetId: string) {
  return readStore().history.filter((entry) => entry.targetId === targetId).slice(-50).reverse();
}

function record(update: DeployRecord) {
  const store = readStore();
  store.history = [...store.history.filter((entry) => entry.id !== update.id), update].slice(-300);
  writeStore(store);
}

const jobs = new Map<string, { record: DeployRecord; controller: AbortController }>();

export function jobStatus(id: string) {
  const job = jobs.get(id);
  if (job) return job.record;
  const saved = readStore().history.find((entry) => entry.id === id);
  if (!saved) throw new Error('That deployment is no longer tracked.');
  return saved;
}

export function cancelJob(id: string) {
  const job = jobs.get(id);
  if (job && job.record.state === 'running') job.controller.abort();
  return jobStatus(id);
}

const sftpCall = <T>(work: (done: (error: Error | null | undefined, value?: T) => void) => void) =>
  new Promise<T>((resolve, reject) => work((error, value) => (error ? reject(error) : resolve(value as T))));

async function remoteExists(sftp: SFTPWrapper, file: string) {
  return sftpCall((done) => sftp.lstat(file, done)).then(() => true, () => false);
}

async function ensureDir(sftp: SFTPWrapper, dir: string) {
  const parts = dir.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current += `/${part}`;
    if (!await remoteExists(sftp, current)) await sftpCall((done) => sftp.mkdir(current, done));
  }
}

async function currentRelease(sftp: SFTPWrapper, root: string) {
  return sftpCall<string>((done) => sftp.readlink(`${root}/current`, done)).then((link) => path.posix.basename(link), () => null);
}

/** Point <root>/current at releases/<release> with an atomic rename of a fresh symlink (posix-rename@openssh.com). */
async function activate(sftp: SFTPWrapper, root: string, release: string) {
  const temporary = `${root}/.current-${randomUUID().slice(0, 8)}`;
  await sftpCall((done) => sftp.symlink(`releases/${release}`, temporary, done));
  try {
    await sftpCall((done) => sftp.ext_openssh_rename(temporary, `${root}/current`, done));
  } catch (error) {
    // Windows OpenSSH refuses to replace an existing symlink with rename(2),
    // although it supports renaming the old link away first. Keep that short
    // fallback bounded and restore the old pointer if the second rename fails.
    const previous = `${root}/.previous-${randomUUID().slice(0, 8)}`;
    let movedPrevious = false;
    try {
      await sftpCall((done) => sftp.ext_openssh_rename(`${root}/current`, previous, done));
      movedPrevious = true;
      try {
        await sftpCall((done) => sftp.ext_openssh_rename(temporary, `${root}/current`, done));
      } catch (replacementError) {
        await sftpCall((done) => sftp.ext_openssh_rename(previous, `${root}/current`, done)).catch(() => {});
        throw replacementError;
      }
      await sftpCall((done) => sftp.unlink(previous, done)).catch(() => {});
    } catch (fallbackError) {
      await sftpCall((done) => sftp.unlink(temporary, done)).catch(() => {});
      throw new Error(`The server could not switch current (${(fallbackError as Error).message || (error as Error).message}).${movedPrevious ? ' The previous release was restored.' : ' The previous release stays live.'}`);
    }
  }
}

const manifestFile = (root: string, release: string) => `${root}/releases/${release}.json`;

/** The manifest uploaded beside a release; null when there is none or it is not one of ours. */
async function remoteManifest(sftp: SFTPWrapper, root: string, release: string) {
  const file = manifestFile(root, release);
  const stats = await sftpCall<{ size: number }>((done) => sftp.lstat(file, done as never)).catch(() => null);
  if (!stats || stats.size > 16 * 1024 * 1024) return null;
  try {
    const parsed = manifestSchema.safeParse(JSON.parse((await sftpCall<Buffer>((done) => sftp.readFile(file, done))).toString('utf8')));
    return parsed.success && artifactChecksum(parsed.data.files) === parsed.data.checksum ? parsed.data : null;
  } catch { return null; }
}

/** The checksum this computer recorded when it deployed a release; it outranks the manifest kept on the server. */
function recordedChecksum(targetId: string, release: string) {
  return readStore().history.find((entry) => entry.targetId === targetId && entry.kind === 'deploy' && entry.state === 'succeeded' && entry.release === release)?.checksum ?? null;
}

export async function listReleases(target: DeployTarget, signal: AbortSignal) {
  const connection = await connectSsh(getProfile('vps', target.vpsId), signal);
  let sftp: SFTPWrapper | undefined;
  try {
    return await whileOpen(connection, async () => {
      sftp = await openSftp(connection);
      const channel = sftp;
      const current = await currentRelease(channel, target.remoteRoot);
      const entries = await sftpCall<{ filename: string }[]>((done) => channel.readdir(`${target.remoteRoot}/releases`, done)).catch(() => []);
      const names = entries.map((entry) => entry.filename).filter((name) => releasePattern.test(name)).sort().reverse();
      const releases = [];
      for (const name of names) {
        const manifest = await remoteManifest(channel, target.remoteRoot, name);
        releases.push({ id: name, checksum: recordedChecksum(target.id, name) ?? manifest?.checksum ?? null, source: manifest?.source ?? null, builtAt: manifest?.builtAt ?? null, files: manifest?.files.length ?? null });
      }
      return { current, releases };
    });
  } finally { closeSftp(sftp); connection.end(); }
}

/** Reads every file of a release back from the server and compares it with the hashes recorded when it was built. */
async function verifyRelease(sftp: SFTPWrapper, root: string, release: string, manifest: Manifest, signal: AbortSignal) {
  for (const file of manifest.files) {
    signal.throwIfAborted();
    const hash = createHash('sha256');
    try {
      for await (const chunk of sftp.createReadStream(`${root}/releases/${release}/${file.path}`)) hash.update(chunk as Buffer);
    } catch { throw new Error(`${file.path} is missing from release ${release}. The live release was not changed.`); }
    if (hash.digest('hex') !== file.sha256) throw new Error(`${file.path} in release ${release} was changed on the server after it was deployed. The live release was not changed.`);
  }
}

function startJob(target: DeployTarget, kind: DeployRecord['kind'], details: Partial<DeployRecord>, work: (job: DeployRecord, signal: AbortSignal, log: (line: string) => void) => Promise<void>) {
  if ([...jobs.values()].some((job) => job.record.targetId === target.id && job.record.state === 'running')) throw new Error('A build or deployment for this target is already running.');
  const job: DeployRecord = { id: randomUUID(), targetId: target.id, kind, release: null, previous: null, state: 'running', startedAt: new Date().toISOString(), finishedAt: null, files: 0, bytes: 0, log: [], environment: target.environment, destination: destinationOf(target), ...details };
  const controller = new AbortController();
  jobs.set(job.id, { record: job, controller });
  const log = (line: string) => { job.log.push(`${new Date().toISOString().slice(11, 19)} ${line}`); if (job.log.length > logLimit) job.log.splice(0, job.log.length - logLimit); };
  log(kind === 'build' ? `Building ${target.name} (${target.environment}) on this computer` : `${kind === 'deploy' ? 'Deploying' : 'Restoring'} ${target.name} (${target.environment}) → ${destinationOf(target)}`);
  record(job);
  void work(job, controller.signal, log).then(() => { job.state = 'succeeded'; }, (error: Error) => {
    job.state = controller.signal.aborted ? 'cancelled' : 'failed';
    log(controller.signal.aborted ? kind === 'build' ? 'Cancelled. Earlier builds are still kept.' : 'Cancelled.' : `Failed: ${error.message}`);
  }).finally(() => {
    job.finishedAt = new Date().toISOString();
    record(job);
    setTimeout(() => jobs.delete(job.id), 10 * 60000).unref?.();
  });
  return job;
}

/** Runs the build on this computer and keeps its output as an artifact. Nothing is sent anywhere. */
export function build(target: DeployTarget) {
  const variables = mapValues(target.variables, open);
  const missing = Object.keys(variables).filter((name) => !variables[name]);
  if (missing.length) throw new Error(`Enter a value for ${missing.join(', ')} again: choose Edit target.`);
  return startJob(target, 'build', {}, async (job, signal, log) => {
    const source = await sourceRevision(target.projectFolder);
    job.source = source;
    log(source ? `Source ${source.revision.slice(0, 12)} on ${source.branch}${source.dirty ? ', with uncommitted changes' : ''}` : 'Source: not a Git repository, so no revision is recorded');
    if (target.buildCommand) {
      log(`$ ${target.buildCommand}`);
      await runBuild({ command: target.buildCommand, cwd: target.projectFolder, env: buildEnvironment(variables), signal, log });
    }
    const output = path.resolve(target.projectFolder, target.outputFolder);
    if (!(await fs.stat(output).catch(() => null))?.isDirectory()) throw new Error(`The output folder ${target.outputFolder} does not exist${target.buildCommand ? ' after the build' : ''}.`);
    const store = artifacts();
    const earlier = await store.list(target.id);
    const manifest = await store.keep(output, { targetId: target.id, environment: target.environment, command: target.buildCommand ?? null, variables: Object.keys(variables), source }, signal, log);
    Object.assign(job, { artifact: manifest.id, checksum: manifest.checksum, files: manifest.files.length, bytes: manifest.bytes });
    log(`Kept build ${manifest.id}: ${manifest.files.length} files, ${manifest.bytes} bytes, SHA-256 ${manifest.checksum}`);
    const same = earlier.find((entry) => entry.checksum === manifest.checksum);
    if (same) log(`Identical to build ${same.id}.`);
    const deployed = readStore().history.filter((entry) => entry.targetId === target.id && entry.kind === 'deploy' && entry.state === 'succeeded').at(-1)?.artifact;
    for (const id of await store.prune(target.id, target.keepReleases, deployed ? [deployed] : [])) log(`Removed old build ${id}`);
  });
}

export async function deploy(target: DeployTarget, artifactId: string, confirmation: Confirmation) {
  const manifest = await artifacts().read(target.id, artifactId);
  if (manifest.environment !== target.environment) throw new Error(`That build was made for ${manifest.environment}; this target is now ${target.environment}. Build again.`);
  assertConfirmed(target, confirmation, manifest.checksum);
  const details = { artifact: manifest.id, checksum: manifest.checksum, source: manifest.source, approval: approvalOf(target, confirmation, manifest.checksum) };
  return startJob(target, 'deploy', details, async (job, signal, log) => {
    await artifacts().verify(manifest, signal);
    log(`Build ${manifest.id} matches SHA-256 ${manifest.checksum}`);
    const output = artifacts().filesFolder(manifest);
    const { files, bytes } = manifest;
    const dirs = [...new Set(files.flatMap((file) => file.path.split('/').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('/'))))].sort();
    const connection = await connectSsh(getProfile('vps', target.vpsId), signal);
    const abort = () => connection.destroy();
    signal.addEventListener('abort', abort, { once: true });
    // Ids sort in deploy order (deploys to one target never overlap), which pruning relies on.
    const release = newStamp();
    const releaseDir = `${target.remoteRoot}/releases/${release}`;
    let activated = false;
    let sftp: SFTPWrapper | undefined;
    try {
      await whileOpen(connection, async () => {
        sftp = await openSftp(connection);
        const channel = sftp;
        job.previous = await currentRelease(channel, target.remoteRoot);
        await ensureDir(channel, releaseDir);
        job.release = release;
        for (const dir of dirs) await sftpCall((done) => channel.mkdir(`${releaseDir}/${dir}`, done));
        for (const file of files) {
          signal.throwIfAborted();
          // fastPut can acknowledge an empty upload on the Windows OpenSSH
          // SFTP server. Streaming the bytes through ssh2's write stream keeps
          // the same behavior as the workspace SFTP path on every platform.
          await pipeline(
            createReadStream(path.join(output, file.path)),
            channel.createWriteStream(`${releaseDir}/${file.path}`),
            { signal },
          );
          job.files++;
          job.bytes += file.size;
          if (job.files % 50 === 0 || job.files === files.length) log(`Uploaded ${job.files}/${files.length} files (${job.bytes} bytes)`);
        }
        await sftpCall((done) => channel.writeFile(manifestFile(target.remoteRoot, release), JSON.stringify(manifest), done));
        signal.throwIfAborted();
        await activate(channel, target.remoteRoot, release);
        activated = true;
        log(`current → releases/${release}${job.previous ? ` (previous ${job.previous})` : ''}`);
        const all = (await sftpCall<{ filename: string }[]>((done) => channel.readdir(`${target.remoteRoot}/releases`, done))).map((entry) => entry.filename).filter((name) => releasePattern.test(name)).sort();
        const keep = new Set([release, job.previous, ...all.slice(-target.keepReleases)]);
        for (const old of all.filter((name) => !keep.has(name))) {
          await removeTree(channel, `${target.remoteRoot}/releases/${old}`);
          await sftpCall((done) => channel.unlink(manifestFile(target.remoteRoot, old), done)).catch(() => {});
          log(`Removed old release ${old}`);
        }
        log(`Deployed ${files.length} files (${bytes} bytes).`);
      });
    } catch (error) {
      // An unfinished release is never activated. Remove it, over a new connection when cancelling closed this one.
      if (job.release && !activated) {
        const outcome = await removeRelease(target, release).catch(() => 'unknown' as const);
        log(outcome === 'removed' ? 'The live release was not changed; the partial upload was removed.'
          : outcome === 'live' ? `${release} had already become the live release when the deployment stopped.`
            : `The server could not be checked. Before this deployment the live release was ${job.previous ?? 'none'}; the partial upload ${release} may still be there.`);
        if (outcome !== 'live') job.release = null;
      } else if (activated) log(`${release} is live, but the deployment did not finish cleanly.`);
      else log('The server was not changed.');
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      closeSftp(sftp);
      connection.end();
    }
  });
}

async function removeTree(sftp: SFTPWrapper, dir: string): Promise<void> {
  const entries = await sftpCall<{ filename: string; attrs: { isDirectory(): boolean } }[]>((done) => sftp.readdir(dir, done));
  for (const entry of entries) {
    const full = `${dir}/${entry.filename}`;
    if (entry.attrs.isDirectory()) await removeTree(sftp, full);
    else await sftpCall((done) => sftp.unlink(full, done));
  }
  await sftpCall((done) => sftp.rmdir(dir, done));
}

async function removeRelease(target: DeployTarget, release: string) {
  const connection = await connectSsh(getProfile('vps', target.vpsId), AbortSignal.timeout(20000));
  let sftp: SFTPWrapper | undefined;
  try {
    return await whileOpen(connection, async () => {
      sftp = await openSftp(connection);
      const channel = sftp;
      if (await currentRelease(channel, target.remoteRoot) === release) return 'live' as const;
      await removeTree(channel, `${target.remoteRoot}/releases/${release}`);
      await sftpCall((done) => channel.unlink(manifestFile(target.remoteRoot, release), done)).catch(() => {});
      return 'removed' as const;
    });
  } finally { closeSftp(sftp); connection.end(); }
}

const approvalOf = (target: DeployTarget, confirmation: Confirmation, checksum: string | null) =>
  ({ at: new Date().toISOString(), destination: destinationOf(target), checksum, typedName: target.environment === 'production' && confirmation.typedName === target.name });

/** Makes an earlier release live again, once its files are shown to be the ones that were deployed. */
export function rollback(target: DeployTarget, release: string, confirmation: Confirmation) {
  if (!releasePattern.test(release)) throw new Error('Choose a release from the list.');
  const recorded = recordedChecksum(target.id, release);
  assertConfirmed(target, confirmation, recorded);
  const details = { checksum: recorded ?? undefined, approval: approvalOf(target, confirmation, recorded ?? confirmation.checksum ?? null) };
  return startJob(target, 'rollback', details, async (job, signal, log) => {
    const connection = await connectSsh(getProfile('vps', target.vpsId), signal);
    const abort = () => connection.destroy();
    signal.addEventListener('abort', abort, { once: true });
    let live: string | null = null;
    let sftp: SFTPWrapper | undefined;
    try {
      await whileOpen(connection, async () => {
        sftp = await openSftp(connection);
        const channel = sftp;
        live = await currentRelease(channel, target.remoteRoot);
        job.previous = live;
        if (!await remoteExists(channel, `${target.remoteRoot}/releases/${release}`)) throw new Error(`Release ${release} no longer exists on the server.`);
        if (live === release) throw new Error(`${release} is already live.`);
        const manifest = await remoteManifest(channel, target.remoteRoot, release);
        if (!manifest) throw new Error(`Release ${release} has no readable checksum record, so it cannot be verified. The live release was not changed. Deploy a kept build instead.`);
        const expected = recorded ?? confirmation.checksum;
        if (manifest.checksum !== expected) throw new Error(`The checksum record of ${release} was changed on the server. The live release was not changed.`);
        await verifyRelease(channel, target.remoteRoot, release, manifest, signal);
        log(`Verified ${manifest.files.length} files of ${release} against SHA-256 ${manifest.checksum}`);
        Object.assign(job, { checksum: manifest.checksum, source: manifest.source, artifact: manifest.id, files: manifest.files.length, bytes: manifest.bytes });
        signal.throwIfAborted();
        await activate(channel, target.remoteRoot, release);
        const now = await currentRelease(channel, target.remoteRoot);
        if (now !== release) throw new Error(`The server reports ${now ?? 'no release'} as live instead of ${release}.`);
        job.release = release;
        log(`current → releases/${release} (was ${live ?? 'none'})`);
      });
    } catch (error) {
      log(`To recover, the release that was live before this is ${live ?? 'unknown'}.`);
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      closeSftp(sftp);
      connection.end();
    }
  });
}
