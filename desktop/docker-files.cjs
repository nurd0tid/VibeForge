// Docker Workbench: container files and shells, volume browse/backup/restore, registry sign-in, and image build/push
// arguments. Every command is scoped to one engine by its verified endpoint (`--host`). Volume work uses a short-lived
// helper container that VibeForge creates, labels, never starts, and always removes. Registry credentials live in a
// VibeForge-only Docker config folder, so the user's own ~/.docker credentials are never read or changed.
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTarParser, safeEntry } = require('./docker-tar.cjs');
const { makeSecretCipher } = require('./secret-cipher.cjs');

const imageRef = /^(?:sha256:[0-9a-f]{12,64}|(?:[a-z0-9][a-z0-9.-]{0,252}(?::\d{1,5})?\/)?[a-z0-9][a-z0-9._/-]{0,254}(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[0-9a-f]{64})?)$/;
const tagRef = /^(?:[a-z0-9][a-z0-9.-]{0,252}(?::\d{1,5})?\/)?[a-z0-9][a-z0-9._/-]{0,254}(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?$/;
const containerRef = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const resourceName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const registryHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/i;
const buildArgKey = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const shells = new Set(['sh', 'bash', 'ash', 'zsh', '/bin/sh', '/bin/bash', '/bin/ash', '/bin/zsh']);
const browseEntryLimit = 5000;
const browseByteLimit = 256 * 1024 * 1024;

function need(value, pattern, message) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(message);
  return value;
}

function containerPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 4096 || /[\0\r\n]/.test(value)) {
    throw new Error('Enter an absolute path inside the container, such as /app/config.json.');
  }
  return path.posix.normalize(value);
}

function volumeSubpath(value = '') {
  const text = String(value).replace(/^\/+|\/+$/g, '');
  if (!text) return '';
  const normal = path.posix.normalize(text);
  if (normal === '..' || normal.startsWith('../') || normal.split('/').includes('..') || /[\0\r\n]/.test(normal)) throw new Error('Choose a folder inside the volume.');
  return normal;
}

async function localFolder(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder on this computer.');
  const info = await fsp.stat(folder).catch(() => null);
  if (!info?.isDirectory()) throw new Error('That folder no longer exists. Choose another folder.');
  return folder;
}

const exists = (file) => fsp.access(file).then(() => true, () => false);

/** `ls -la` lines (busybox or GNU, LC_ALL=C) as entries. */
function parseLs(output) {
  const kinds = { d: 'directory', l: 'symlink', '-': 'file', c: 'device', b: 'device', p: 'fifo', s: 'socket' };
  const entries = [];
  for (const line of String(output).split('\n')) {
    const match = /^([dlcbps-])([rwxsStT-]{9})\S*\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)(?:,\s*\d+)?\s+(\w{3}\s+\d{1,2}\s+(?:\d{1,2}:\d{2}|\d{4}))\s+(.+)$/.exec(line.trimEnd());
    if (!match) continue;
    let name = match[7];
    let link;
    if (match[1] === 'l' && name.includes(' -> ')) [name, link] = name.split(' -> ');
    if (name === '.' || name === '..') continue;
    entries.push({ name, kind: kinds[match[1]] ?? 'other', permissions: match[1] + match[2], owner: match[3], group: match[4], size: Number(match[5]), modified: match[6], ...(link && { link }) });
  }
  return entries.sort((a, b) => (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1) || a.name.localeCompare(b.name));
}

function parseSize(text) {
  const match = /^([\d.]+)\s*([kMGT]?B)$/i.exec(String(text ?? '').trim());
  if (!match) return Number.MAX_SAFE_INTEGER;
  return Number(match[1]) * ({ B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[match[2].toUpperCase()] ?? 1);
}

function makeDockerFiles({ run, spawn, executable, baseEnv, endpoint, json, scoped, createdBy, registryConfig, safeStorage, getUserData }) {
  const configDir = () => registryConfig ?? process.env.VIBEFORGE_DOCKER_REGISTRY_CONFIG ?? path.join(os.homedir(), '.vibeforge', 'docker-registries');
  const helperName = () => ({ darwin: 'osxkeychain', win32: 'wincred', linux: 'secretservice' })[process.platform];

  // Registry credentials, by default, live in VibeForge's own store: each entry encrypted with the OS-backed
  // safeStorage key and written to userData, or kept for this session only when OS encryption is unavailable or
  // disabled (see secret-cipher.cjs; tests use a per-run key and never reach the OS store). Docker's shared credential helper is used
  // only after the user explicitly chooses "Use Docker's credential store".
  const cipher = makeSecretCipher(safeStorage);
  const encryption = () => Boolean(getUserData && cipher.available());
  const storeFile = () => path.join(getUserData(), 'docker-workbench', 'registries.json');
  const session = { mode: 'vibeforge', entries: new Map() };
  let loaded = false;
  function loadStore() {
    if (loaded) return;
    loaded = true;
    if (!getUserData) return;
    try {
      const stored = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
      if (stored.mode === 'docker') session.mode = 'docker';
      if (encryption()) {
        for (const [server, value] of Object.entries(stored.entries ?? {})) {
          try { session.entries.set(server, JSON.parse(cipher.decrypt(value))); } catch { /* Written by another OS account; ask again. */ }
        }
      }
    } catch { /* Nothing saved yet. */ }
  }
  function saveStore() {
    if (!getUserData) return;
    const entries = {};
    if (encryption()) for (const [server, value] of session.entries) entries[server] = cipher.encrypt(JSON.stringify(value));
    const file = storeFile();
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ mode: session.mode, entries }, null, 2), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  }

  /** The persistent config used only in "Docker's credential store" mode. */
  async function dockerStoreConfig() {
    const dir = configDir();
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'config.json');
    if (!await exists(file)) {
      const helper = process.env.VIBEFORGE_DOCKER_CREDS_STORE === 'none' ? null : helperName();
      const onPath = helper && String(process.env.PATH ?? '').split(path.delimiter).some((folder) => fs.existsSync(path.join(folder, `docker-credential-${helper}${process.platform === 'win32' ? '.exe' : ''}`)));
      await fsp.writeFile(file, JSON.stringify(onPath ? { credsStore: helper } : {}, null, 2), { mode: 0o600, flag: 'wx' }).catch(() => {});
    }
    return dir;
  }

  /**
   * The CLI falls back to the platform credential helper whenever one is on PATH, even with an explicit auths entry.
   * Outside Docker-store mode (and always when VIBEFORGE_DOCKER_CREDS_STORE=none) it therefore runs with an absolute
   * docker path and a PATH without credential-helper folders.
   */
  function credentialScope() {
    loadStore();
    if (session.mode === 'docker' && process.env.VIBEFORGE_DOCKER_CREDS_STORE !== 'none') return { command: executable(), env: {} };
    const folders = String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    const hasHelper = (folder) => { try { return fs.readdirSync(folder).some((name) => name.startsWith('docker-credential-')); } catch { return false; } };
    let command = executable();
    if (!path.isAbsolute(command)) {
      const found = folders.map((folder) => path.join(folder, command)).find((file) => fs.existsSync(file));
      if (found) command = found;
    }
    return { command, env: { PATH: folders.filter((folder) => !hasHelper(folder)).join(path.delimiter) } };
  }

  /** A private, short-lived Docker config holding only `server`'s credential (or none). Remove it with `cleanup`. */
  async function scopedConfig(server) {
    loadStore();
    if (session.mode === 'docker') return { dir: await dockerStoreConfig(), cleanup: async () => {} };
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vf-registry-'));
    const credential = server && session.entries.get(server);
    const auths = credential ? { [server]: { auth: Buffer.from(`${credential.username}:${credential.password}`).toString('base64') } } : {};
    await fsp.writeFile(path.join(dir, 'config.json'), JSON.stringify({ auths }), { mode: 0o600 });
    return { dir, cleanup: () => fsp.rm(dir, { recursive: true, force: true }) };
  }

  async function registries() {
    loadStore();
    if (session.mode === 'docker') {
      const dir = await dockerStoreConfig();
      const config = JSON.parse(await fsp.readFile(path.join(dir, 'config.json'), 'utf8').catch(() => '{}'));
      return { mode: 'docker', servers: Object.keys(config.auths ?? {}).sort(), store: config.credsStore ? `${config.credsStore} (Docker credential helper)` : 'Docker config file', configFolder: dir };
    }
    return { mode: 'vibeforge', servers: [...session.entries.keys()].sort(), store: encryption() ? 'VibeForge encrypted store' : 'this session only (OS encryption unavailable)', configFolder: null };
  }

  /** Switch between VibeForge's store and Docker's credential store. Saved sign-ins are not moved; sign in again. */
  async function setRegistryMode(mode) {
    if (mode !== 'vibeforge' && mode !== 'docker') throw new Error('Choose VibeForge or Docker credential storage.');
    loadStore();
    session.mode = mode;
    saveStore();
    return registries();
  }

  function runWithInput(args, input, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const scope = credentialScope();
      const child = spawn(scope.command, args, { env: { ...baseEnv(), ...scope.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => child.kill(), timeout);
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(stdout); else reject(Object.assign(new Error(stderr.trim() || `docker exited with ${code}`), { stderr, code })); });
      child.stdin.end(input);
    });
  }

  /** Verifies the credential with the registry (docker login in a private config), then saves it in the chosen store. */
  async function registryLogin(context, server, username, password) {
    need(server, registryHost, 'Enter a registry host such as registry.example.com or localhost:5000.');
    if (typeof username !== 'string' || !username.trim() || username.length > 255) throw new Error('Enter the registry user name.');
    if (typeof password !== 'string' || !password || password.length > 8192) throw new Error('Enter the password or access token.');
    loadStore();
    const scope = session.mode === 'docker' ? { dir: await dockerStoreConfig(), cleanup: async () => {} } : await scopedConfig(null);
    try {
      await runWithInput(['--config', scope.dir, '--host', await endpoint(context), 'login', server, '--username', username.trim(), '--password-stdin'], password);
    } catch (error) {
      const text = String(error.stderr || error.message);
      throw new Error(/unauthorized|incorrect username or password|401/i.test(text) ? `${server} rejected the user name or password.` : text.replace(/\s+/g, ' ').slice(0, 300));
    } finally {
      await scope.cleanup();
    }
    if (session.mode === 'vibeforge') { session.entries.set(server, { username: username.trim(), password }); saveStore(); }
    return { server, ...(await registries()) };
  }

  async function registryLogout(server) {
    need(server, registryHost, 'Select a registry.');
    loadStore();
    if (session.mode === 'docker') await run(['--config', await dockerStoreConfig(), 'logout', server], { timeout: 30000, env: credentialScope().env }).catch(() => {});
    else { session.entries.delete(server); saveStore(); }
    return registries();
  }

  async function execTarget(context, id) {
    need(id, containerRef, 'Select a valid container.');
    const [container] = await json(context, ['container', 'inspect', id]);
    if (!container?.State?.Running) throw new Error('Start the container to open a shell in it.');
    return { endpoint: await endpoint(context), id: container.Id, name: String(container.Name ?? '').replace(/^\//, '') };
  }

  async function listContainerFiles(context, id, folder) {
    need(id, containerRef, 'Select a valid container.');
    const target = containerPath(folder || '/');
    try {
      const stdout = await run(['--host', await endpoint(context), 'container', 'exec', '--env', 'LC_ALL=C', id, 'ls', '-la', '--', target], { timeout: 20000 });
      return { path: target, entries: parseLs(stdout).slice(0, browseEntryLimit) };
    } catch (error) {
      const text = String(error.stderr ?? error.message);
      if (/Permission denied/i.test(text) && typeof error.code === 'number') throw new Error(`Permission denied: the container's user cannot read ${target}.`);
      if (/No such file or directory/i.test(text) && typeof error.code === 'number' && !/daemon|docker API/i.test(text)) throw new Error(`${target} does not exist in the container.`);
      if (/is not running/i.test(text)) throw new Error('Start the container to browse its files, or copy a known path.');
      if (/executable file not found|"ls": not found|exec: "ls"/i.test(text)) throw new Error('This container image has no ls command, so its files cannot be listed. Copy a known path instead.');
      throw new Error(text.trim().split('\n').slice(-2).join(' ').slice(0, 300) || 'Could not list the folder.');
    }
  }

  async function digestPath(target) {
    const info = await fsp.stat(target);
    if (info.isFile()) {
      const hash = createHash('sha256');
      await new Promise((resolve, reject) => fs.createReadStream(target).on('data', (chunk) => hash.update(chunk)).on('end', resolve).on('error', reject));
      return { kind: 'file', bytes: info.size, sha256: hash.digest('hex') };
    }
    let bytes = 0;
    let files = 0;
    const walk = async (folder) => {
      for (const entry of await fsp.readdir(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.isFile()) { files++; bytes += (await fsp.stat(full)).size; }
      }
    };
    await walk(target);
    return { kind: 'directory', bytes, files };
  }

  /** Copies one container path into a chosen local folder. An existing file or folder there is never replaced. */
  async function copyFromContainer(context, id, source, folder) {
    need(id, containerRef, 'Select a valid container.');
    const from = containerPath(source);
    if (from === '/') throw new Error('Choose a file or folder, not the whole container filesystem.');
    const destinationFolder = await localFolder(folder);
    const target = path.join(destinationFolder, path.posix.basename(from));
    if (path.dirname(target) !== destinationFolder) throw new Error('That name cannot be saved in the chosen folder.');
    if (await exists(target)) throw new Error(`${path.basename(target)} already exists in that folder. Choose another folder or rename the existing item.`);
    try {
      await run(['--host', await endpoint(context), 'container', 'cp', `${id}:${from}`, target], { timeout: 300000 });
    } catch (error) {
      await fsp.rm(target, { recursive: true, force: true });
      const text = String(error.stderr ?? error.message);
      if (/Could not find the file|No such container:path|no such file/i.test(text)) throw new Error(`${from} does not exist in the container.`);
      throw new Error(text.trim().split('\n').pop()?.slice(0, 300) || 'The copy failed.');
    }
    return { path: target, ...(await digestPath(target)) };
  }

  /** A local image to back a helper container: the requested one, else the smallest tagged local image. */
  async function helperImage(context, requested) {
    if (requested) {
      need(requested, imageRef, 'Select a valid helper image.');
      await scoped(context, ['image', 'inspect', '--format', '{{.Id}}', requested]).catch(() => { throw new Error(`${requested} is not available locally. Pull it first or choose another image.`); });
      return requested;
    }
    const images = (await json(context, ['image', 'ls', '--format', 'json'])).filter((item) => item.Repository && item.Repository !== '<none>' && item.Tag !== '<none>');
    if (!images.length) throw new Error('Reading a volume needs any local image for a stopped helper container, and this engine has none. Pull a small image such as busybox first.');
    const smallest = images.sort((a, b) => parseSize(a.Size) - parseSize(b.Size))[0];
    return `${smallest.Repository}:${smallest.Tag}`;
  }

  // Docker refuses to delete a volume while a helper mounts it, and creating a helper for a missing volume would create
  // that volume again. So VibeForge knows which volumes its helpers use and which ones it is deleting.
  const volumeUse = new Map();
  const deletingVolumes = new Set();
  const volumeKey = (context, volume) => `${context}\n${volume}`;

  /** Deletes a volume after VibeForge's own quick reads of it end; refuses while a backup or restore runs. */
  async function removeVolume(context, volume, work) {
    const key = volumeKey(context, volume);
    const uses = [...(volumeUse.get(key) ?? [])];
    if (uses.some((use) => use.job)) throw new Error('A backup or restore of this volume is running in VibeForge. Wait for it or cancel it first.');
    if (deletingVolumes.has(key)) throw new Error('This volume is already being deleted.');
    deletingVolumes.add(key);
    try {
      await Promise.all(uses.map((use) => use.ended));
      return await work();
    } finally {
      deletingVolumes.delete(key);
    }
  }

  /** Runs `work(helperId)` with a never-started helper container that mounts `volume` at /v, then removes it. */
  async function withHelper(context, volume, options, work) {
    need(volume, resourceName, 'Select a valid volume.');
    const key = volumeKey(context, volume);
    if (deletingVolumes.has(key)) throw new Error('This volume is being deleted.');
    const running = runHelper(context, volume, options, work);
    const use = { job: options.job === true, ended: running.then(() => {}, () => {}) };
    if (!volumeUse.has(key)) volumeUse.set(key, new Set());
    volumeUse.get(key).add(use);
    try {
      return await running;
    } finally {
      const uses = volumeUse.get(key);
      uses.delete(use);
      if (!uses.size) volumeUse.delete(key);
    }
  }

  async function runHelper(context, volume, { readOnly, image }, work) {
    const chosen = await helperImage(context, image);
    await scoped(context, ['volume', 'inspect', '--format', '{{.Name}}', volume]);
    const id = (await scoped(context, ['container', 'create', '--label', createdBy, '--label', 'vibeforge.helper=volume', '--network', 'none',
      '--volume', `${volume}:/v${readOnly ? ':ro' : ''}`, chosen, 'true'], { timeout: 60000 })).trim();
    try {
      return await work(id, chosen);
    } finally {
      await scoped(context, ['container', 'rm', '--force', id], { timeout: 60000 }).catch(() => {});
    }
  }

  /** Streams `docker cp <ref> -` through `onChunk`; `limit()` returning true stops it early. */
  function archiveStream(host, ref, onChunk, { signal, limit } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(executable(), ['--host', host, 'container', 'cp', ref, '-'], { env: baseEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let stderr = '';
      let stopped = false;
      const stop = () => { stopped = true; child.kill(); };
      signal?.addEventListener('abort', stop, { once: true });
      child.stdout.on('data', (chunk) => {
        try { onChunk(chunk); } catch (error) { stderr = error.message; stop(); }
        if (limit?.()) stop();
      });
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
      child.on('error', reject);
      child.on('close', (code) => {
        signal?.removeEventListener('abort', stop);
        if (signal?.aborted) reject(Object.assign(new Error('cancelled'), { cancelled: true }));
        else if (code === 0 || stopped) resolve({ truncated: stopped });
        else reject(new Error(stderr.trim().split('\n').pop() || `docker cp exited with ${code}`));
      });
    });
  }

  async function volumeBrowse(context, volume, folder, image) {
    const sub = volumeSubpath(folder);
    const host = await endpoint(context);
    return withHelper(context, volume, { readOnly: true, image }, async (helper, helperImageName) => {
      const source = sub ? `/v/${sub}` : '/v';
      const base = path.posix.basename(source);
      const entries = new Map();
      let bytes = 0;
      let seen = 0;
      const parser = createTarParser({
        onEntry: (entry) => {
          seen++;
          const relative = entry.name.replace(/\/+$/, '').slice(base.length + 1);
          if (!relative) return;
          const [first, ...rest] = relative.split('/');
          const existing = entries.get(first);
          if (!rest.length) entries.set(first, { name: first, kind: entry.type, size: entry.type === 'file' ? entry.size : existing?.size ?? 0, items: existing?.items ?? 0 });
          else entries.set(first, { name: first, kind: 'directory', size: (existing?.size ?? 0) + (entry.type === 'file' ? entry.size : 0), items: (existing?.items ?? 0) + 1 });
        },
      });
      let result;
      try {
        result = await archiveStream(host, `${helper}:${source}`, (chunk) => { bytes += chunk.length; parser.write(chunk); }, { limit: () => seen > browseEntryLimit || bytes > browseByteLimit });
      } catch (error) {
        if (/Could not find the file/i.test(error.message)) throw new Error(`${sub || '/'} does not exist in ${volume}.`);
        throw error;
      }
      return { volume, path: sub, helperImage: helperImageName, truncated: result.truncated, entries: [...entries.values()].sort((a, b) => (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1) || a.name.localeCompare(b.name)) };
    });
  }

  // Backup and restore run as jobs so the page can show progress and cancel them.
  const jobs = new Map();
  function jobView(job) {
    return { id: job.id, kind: job.kind, state: job.state, message: job.message, bytes: job.bytes, result: job.result ?? null };
  }
  function startJob(kind, work) {
    const job = { id: randomUUID(), kind, state: 'running', message: 'Starting…', bytes: 0, controller: new AbortController(), result: null };
    jobs.set(job.id, job);
    for (const [id, old] of jobs) if (jobs.size > 20 && old.state !== 'running') jobs.delete(id);
    work(job).then((result) => { job.state = 'done'; job.result = result; job.message = result.message ?? 'Done.'; }, (error) => {
      job.state = error.cancelled || job.controller.signal.aborted ? 'cancelled' : 'failed';
      job.message = job.state === 'cancelled' ? error.cancelMessage ?? 'Cancelled. Nothing was changed.' : error.message;
    });
    return jobView(job);
  }

  async function hashArchive(file, onEntry) {
    const whole = createHash('sha256');
    const fileHashes = new Map();
    const entries = [];
    const parser = createTarParser({
      onEntry: (entry) => { entries.push(entry); onEntry?.(entry); if (entry.type === 'file') fileHashes.set(entry, createHash('sha256')); },
      onData: (entry, chunk) => fileHashes.get(entry)?.update(chunk),
    });
    await new Promise((resolve, reject) => fs.createReadStream(file).on('data', (chunk) => { whole.update(chunk); parser.write(chunk); }).on('end', resolve).on('error', reject));
    parser.end();
    return { sha256: whole.digest('hex'), entries: entries.map((entry) => ({ name: entry.name, type: entry.type, size: entry.size, ...(entry.linkname && { linkname: entry.linkname }), ...(fileHashes.has(entry) && { sha256: fileHashes.get(entry).digest('hex') }) })) };
  }

  /** Backs up a volume to `<folder>/<name>.tar` plus `<name>.tar.manifest.json` (bytes, sha256, per-file hashes). */
  async function volumeBackup(context, volume, folder, name, image) {
    need(volume, resourceName, 'Select a valid volume.');
    const destination = await localFolder(folder);
    const base = (name && String(name).trim()) || `${volume}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
    need(base, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}$/, 'Use a backup name with letters, digits, dot, dash and underscore.');
    const archive = path.join(destination, base.endsWith('.tar') ? base : `${base}.tar`);
    const manifest = `${archive}.manifest.json`;
    if (await exists(archive) || await exists(manifest)) throw new Error(`${path.basename(archive)} already exists there. Choose another name; existing backups are never replaced.`);
    const host = await endpoint(context);
    return startJob('backup', async (job) => {
      const partial = `${archive}.partial-${randomUUID().slice(0, 8)}`;
      try {
        await withHelper(context, volume, { readOnly: true, image, job: true }, async (helper) => {
          job.message = `Reading ${volume}…`;
          const out = fs.createWriteStream(partial, { flags: 'wx', mode: 0o600 });
          await archiveStream(host, `${helper}:/v`, (chunk) => { job.bytes += chunk.length; out.write(chunk); }, { signal: job.controller.signal });
          await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
        });
        job.message = 'Verifying the archive…';
        const summary = await hashArchive(partial);
        const unsafe = summary.entries.filter((entry) => !safeEntry(entry, 'v'));
        if (unsafe.length) throw new Error(`The engine returned entries outside the volume (${unsafe[0].name}); the backup was discarded.`);
        const body = { format: 'vibeforge-volume-backup/1', volume, createdAt: new Date().toISOString(), archive: path.basename(archive), bytes: job.bytes, sha256: summary.sha256, entries: summary.entries };
        await fsp.writeFile(`${manifest}.partial`, JSON.stringify(body, null, 2), { flag: 'wx', mode: 0o600 });
        await fsp.rename(partial, archive);
        await fsp.rename(`${manifest}.partial`, manifest);
        const files = summary.entries.filter((entry) => entry.type === 'file').length;
        return { archive, manifest, bytes: job.bytes, sha256: summary.sha256, files, message: `Backed up ${files} files (${job.bytes} bytes) from ${volume}.` };
      } catch (error) {
        await fsp.rm(partial, { force: true });
        await fsp.rm(`${manifest}.partial`, { force: true });
        if (job.controller.signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true, cancelMessage: 'Backup cancelled. The volume is unchanged and no backup file was written.' });
        throw error;
      }
    });
  }

  /**
   * Restores a verified backup into a volume. The archive must match its manifest hash and stay inside the volume;
   * a volume that already has content needs `overwrite`. Afterwards every restored file is hashed against the manifest.
   */
  async function volumeRestore(context, volume, archive, { overwrite = false, image } = {}) {
    need(volume, resourceName, 'Select a valid volume.');
    if (typeof archive !== 'string' || !path.isAbsolute(archive) || !archive.endsWith('.tar')) throw new Error('Choose a .tar backup made by VibeForge.');
    const manifestFile = `${archive}.manifest.json`;
    let manifest;
    try { manifest = JSON.parse(await fsp.readFile(manifestFile, 'utf8')); } catch { throw new Error(`${path.basename(manifestFile)} is missing or unreadable next to the backup, so it cannot be verified.`); }
    if (manifest?.format !== 'vibeforge-volume-backup/1') throw new Error('That manifest is not a VibeForge volume backup.');
    const summary = await hashArchive(archive);
    if (summary.sha256 !== manifest.sha256) throw new Error('The backup does not match its manifest (sha256 differs). It may be damaged or changed; nothing was restored.');
    const unsafe = summary.entries.filter((entry) => !safeEntry(entry, 'v'));
    if (unsafe.length) throw new Error(`The backup contains unsafe paths (${unsafe.slice(0, 3).map((entry) => entry.name).join(', ')}); nothing was restored.`);
    const current = await volumeBrowse(context, volume, '', image);
    if (current.entries.length && !overwrite) {
      throw Object.assign(new Error(`${volume} already holds ${current.entries.length} top-level items. Restoring writes the backup's files over them. Confirm overwriting to continue.`), { code: 'NOT_EMPTY' });
    }
    const host = await endpoint(context);
    return startJob('restore', async (job) => {
      await withHelper(context, volume, { readOnly: false, image, job: true }, async (helper) => {
        job.message = `Writing into ${volume}…`;
        await new Promise((resolve, reject) => {
          const child = spawn(executable(), ['--host', host, 'container', 'cp', '-', `${helper}:/`], { env: baseEnv(), stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
          let stderr = '';
          const stop = () => child.kill();
          job.controller.signal.addEventListener('abort', stop, { once: true });
          child.stderr.on('data', (chunk) => { stderr += chunk; });
          child.on('error', reject);
          child.on('close', (code) => {
            job.controller.signal.removeEventListener('abort', stop);
            if (job.controller.signal.aborted) reject(Object.assign(new Error('cancelled'), { cancelled: true, cancelMessage: 'Restore cancelled. Some files may already have been written; run the restore again or check the volume.' }));
            else if (code === 0) resolve();
            else reject(new Error(stderr.trim().split('\n').pop() || `docker cp exited with ${code}`));
          });
          fs.createReadStream(archive).on('data', (chunk) => { job.bytes += chunk.length; }).pipe(child.stdin);
        });
      });
      job.message = 'Verifying restored files…';
      const expected = new Map(manifest.entries.filter((entry) => entry.type === 'file').map((entry) => [entry.name, entry.sha256]));
      const actual = new Map();
      await withHelper(context, volume, { readOnly: true, image, job: true }, async (helper) => {
        const hashes = new Map();
        const parser = createTarParser({
          onEntry: (entry) => { if (entry.type === 'file') hashes.set(entry, createHash('sha256')); },
          onData: (entry, chunk) => hashes.get(entry)?.update(chunk),
          onEnd: () => { for (const [entry, hash] of hashes) actual.set(entry.name, hash.digest('hex')); },
        });
        await archiveStream(host, `${helper}:/v`, (chunk) => parser.write(chunk));
        parser.end();
      });
      const mismatched = [...expected].filter(([name, hash]) => actual.get(name) !== hash).map(([name]) => name);
      if (mismatched.length) throw new Error(`Restored files differ from the backup: ${mismatched.slice(0, 5).join(', ')}.`);
      return { volume, files: expected.size, verified: true, message: `Restored and verified ${expected.size} files into ${volume}.` };
    });
  }

  function jobStatus(id) {
    const job = jobs.get(String(id));
    if (!job) throw new Error('That backup or restore is no longer tracked.');
    return jobView(job);
  }

  function jobCancel(id) {
    const job = jobs.get(String(id));
    if (!job) throw new Error('That backup or restore is no longer tracked.');
    if (job.state === 'running') job.controller.abort();
    return jobView(job);
  }

  async function imageInspect(context, ref) {
    need(ref, imageRef, 'Select a valid image.');
    const [image] = await json(context, ['image', 'inspect', ref]);
    return { id: image?.Id ?? null, repoTags: image?.RepoTags ?? [], repoDigests: image?.RepoDigests ?? [], size: image?.Size ?? null };
  }

  /** Arguments and environment for an image build. Build-arg values travel in the child's environment, never argv. */
  async function buildArgs(request) {
    const root = await localFolder(request.root);
    const dockerfile = path.resolve(root, String(request.dockerfile || 'Dockerfile'));
    if (path.relative(root, dockerfile).startsWith('..') || path.isAbsolute(path.relative(root, dockerfile))) throw new Error('The Dockerfile must be inside the build folder.');
    if (!(await fsp.stat(dockerfile).catch(() => null))?.isFile()) throw new Error(`${path.relative(root, dockerfile)} was not found in the build folder.`);
    need(request.tag, tagRef, 'Enter an image tag such as my-app:dev.');
    const args = ['--host', await endpoint(request.context), 'image', 'build', '--file', dockerfile, '--tag', request.tag];
    const env = {};
    for (const entry of (Array.isArray(request.buildArgs) ? request.buildArgs : []).slice(0, 64)) {
      need(entry?.key, buildArgKey, 'Build argument names use letters, digits and underscore.');
      args.push('--build-arg', entry.key);
      env[entry.key] = String(entry.value ?? '');
    }
    args.push(root);
    return { args, env, redact: Object.values(env).filter((value) => value.length >= 4) };
  }

  async function pushArgs(request) {
    need(request.ref, tagRef, 'Select an image tag to push.');
    const registry = request.ref.includes('/') && /[.:]|^localhost$/.test(request.ref.split('/')[0]) ? request.ref.split('/')[0] : 'docker.io';
    if (request.registry !== registry) throw new Error(`Confirm the push target: ${request.ref} goes to ${registry}.`);
    const config = await scopedConfig(registry);
    const scope = credentialScope();
    return { args: ['--config', config.dir, '--host', await endpoint(request.context), 'image', 'push', request.ref], command: scope.command, env: scope.env, cleanup: config.cleanup };
  }

  async function pullArgs(request) {
    need(request.ref, imageRef, 'Enter a valid image reference, for example nginx:alpine.');
    const first = request.ref.split('/')[0];
    const config = await scopedConfig(request.ref.includes('/') && /[.:]|^localhost$/.test(first) ? first : 'docker.io');
    const scope = credentialScope();
    return { args: ['--config', config.dir, '--host', await endpoint(request.context), 'image', 'pull', request.ref], command: scope.command, env: scope.env, cleanup: config.cleanup };
  }

  return {
    registries, registryLogin, registryLogout, setRegistryMode, execTarget, listContainerFiles, copyFromContainer, volumeBrowse, volumeBackup, volumeRestore, removeVolume,
    jobStatus, jobCancel, imageInspect, buildArgs, pushArgs, pullArgs, shells,
  };
}

module.exports = { makeDockerFiles, parseLs, volumeSubpath, containerPath };
