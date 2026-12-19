// A FAKE Docker Engine API server for Docker Workbench tests. It is not Docker: it answers the Engine API calls the
// real `docker` CLI makes for the workbench's operations (containers, archives, exec with and without a TTY, helper
// containers, volumes, legacy builds, registry auth and push), over an in-memory model. It listens on a Unix socket in
// a throwaway folder and is reached only through a Docker context created in a throwaway DOCKER_CONFIG, so the user's
// own Docker context, engine, containers, volumes and images are never touched. Live-engine verification stays open.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTar, readTar } = require('../desktop/docker-tar.cjs');

const now = '2026-12-13T00:00:00Z';
const hex = (bytes = 32) => randomBytes(bytes).toString('hex');
const dirMode = 2147483648; // Go's os.ModeDir, as Docker reports it in path stats

function file(content, mode = 0o644) { return { type: 'file', content: Buffer.from(content), mode }; }
function dir(mode = 0o755) { return { type: 'directory', mode }; }

export async function startDockerEngineFixture({ registry = 'registry.fixture.test:5000', credentials = { username: 'fixture-user', password: 'fixture-pass' }, database = null, web = null } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vf-docker-engine-'));
  // Node cannot bind a Unix-domain socket on Windows. Docker Desktop's native
  // transport is a named pipe, which provides the same isolated fixture boundary.
  const pipeName = `vibeforge-docker-${hex(8)}`;
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\${pipeName}` : path.join(root, 'engine.sock');
  const endpoint = process.platform === 'win32' ? `npipe:////./pipe/${pipeName}` : `unix://${socket}`;
  const config = path.join(root, 'cli');
  mkdirSync(config, { mode: 0o700 });
  const state = {
    requests: [], containers: new Map(), volumes: new Map(), images: new Map(), execs: new Map(),
    pushed: [], builds: [], auths: [], removed: [], registry, credentials, resizes: [],
  };
  const image = (ref, size = 7800000) => {
    const id = `sha256:${hex()}`;
    state.images.set(ref, { Id: id, RepoTags: [ref], RepoDigests: [], Size: size, Created: 1765584000, Labels: {} });
    return id;
  };
  image('fixture/alpine:local');
  image('fixture/busybox:local', 4200000);
  state.volumes.set('vf-fixture-data', {
    Name: 'vf-fixture-data', Driver: 'local', Labels: { 'vibeforge.fixture': 'yes' }, Scope: 'local', CreatedAt: now, Mountpoint: '/var/lib/docker/volumes/vf-fixture-data/_data',
    files: new Map([['notes.txt', file('volume note\n')], ['nested', dir()], ['nested/data.bin', file(Buffer.from(Array.from({ length: 70000 }, (_, i) => i % 251)))], ['empty.txt', file('')]]),
  });
  state.volumes.set('vf-fixture-empty', { Name: 'vf-fixture-empty', Driver: 'local', Labels: {}, Scope: 'local', CreatedAt: now, Mountpoint: '/x', files: new Map() });
  const shellId = `c0ffee${hex(29)}`.slice(0, 64);
  state.containers.set(shellId, {
    Id: shellId, Name: '/vf-fixture-shell', Image: 'fixture/alpine:local', State: 'running', Labels: { 'vibeforge.fixture': 'yes' }, Mounts: [], Cmd: ['sleep', 'infinity'],
    // XWB-0004: a secret in the environment and log lines that contain it and other secrets (all fictional).
    Env: ['API_TOKEN=fixture-log-secret-7731', 'DATABASE_URL=postgres://app:fixture-db-pass-5521@db:5432/app', 'PATH=/usr/bin'],
    Logs: [
      [1, 'server listening on :8080'],
      [1, 'GET /health 200 2ms'],
      [2, 'ERROR upstream call failed: token fixture-log-secret-7731 rejected (401)'],
      [1, 'connecting to postgres://app:fixture-db-pass-5521@db:5432/app'],
      [2, 'ERROR request headers: Authorization: Bearer abcdefghijklmnop.qrstuvwx'],
      [1, 'login user=alice password=hunter2-fixture ok'],
      [2, 'ERROR payment worker crashed: timeout after 30s'],
      [1, 'GET /health 200 1ms'],
    ],
    fs: new Map([['etc', dir()], ['etc/hostname', file('vf-fixture-shell\n')], ['data', dir()], ['data/report.txt', file('fixture report\nline two\n')],
      ['data/sub', dir()], ['data/sub/deep.txt', file('deep\n')], ['root', dir(0o700)], ['root/secret', dir(0o700)], ['root/secret/key.txt', file('not for you')]]),
  });

  // Optional database container (XWB-0002): a PostgreSQL-looking container publishing `database.port` on 127.0.0.1.
  // It is metadata only; the port is served by a separate protocol fixture the test starts.
  if (database) {
    const dbId = `dbdb00${hex(29)}`.slice(0, 64);
    state.containers.set(dbId, {
      Id: dbId, Name: `/${database.name ?? 'vf-fixture-postgres'}`, Image: database.image ?? 'postgres:16-alpine', State: 'running', Mounts: [], Cmd: ['postgres'], fs: new Map(),
      Labels: { 'vibeforge.fixture': 'yes', 'com.docker.compose.project': 'vf-fixture-stack', 'com.docker.compose.service': 'db' },
      Env: database.env, Ports: { [`${database.containerPort ?? 5432}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: String(database.port) }] },
    });
  }

  // Optional web container (XWB-0003/XWB-0009): publishes `web.port` on all addresses; a local HTTP fixture serves it.
  if (web) {
    const webId = `bebe00${hex(29)}`.slice(0, 64);
    state.containers.set(webId, {
      Id: webId, Name: '/vf-fixture-web', Image: 'fixture/web:local', State: 'running', Mounts: [], Cmd: ['httpd'], fs: new Map(),
      Labels: { 'vibeforge.fixture': 'yes', 'com.docker.compose.project': 'vf-fixture-stack', 'com.docker.compose.service': 'web' },
      Env: ['PORT=80'], Ports: { '80/tcp': [{ HostIp: '0.0.0.0', HostPort: String(web.port) }] },
      Logs: [[1, 'web listening on :80'], [1, 'GET / 200'], [2, 'ERROR upstream db timeout (fixture)']],
    });
  }

  function findContainer(ref) {
    for (const container of state.containers.values()) if (container.Id.startsWith(ref) || container.Name === `/${ref}`) return container;
    return null;
  }

  /** Resolve an absolute container path to { store, key } where store is a Map of relative paths. */
  function locate(container, target) {
    const clean = path.posix.normalize(target).replace(/\/+$/, '') || '/';
    for (const mount of container.Mounts) {
      if (clean === mount.Destination || clean.startsWith(`${mount.Destination}/`)) {
        const volume = state.volumes.get(mount.Name);
        return { store: volume.files, key: clean.slice(mount.Destination.length).replace(/^\//, ''), mount, readOnly: !mount.RW };
      }
    }
    const mountRoot = container.Mounts.find((mount) => path.posix.dirname(mount.Destination) === clean);
    return { store: container.fs, key: clean.replace(/^\//, ''), mountRoot };
  }

  function stat(container, target) {
    const { store, key, mount } = locate(container, target);
    const node = key === '' ? { type: 'directory', mode: 0o755 } : store.get(key) ?? (mount && key === '' ? dir() : null);
    if (!node) return null;
    return { name: path.posix.basename(target) || '/', size: node.type === 'file' ? node.content.length : 4096, mode: ((node.mode ?? 0o644) & 0o7777) + (node.type === 'directory' ? dirMode : 0), mtime: now, linkTarget: '' };
  }

  function archive(container, target) {
    const { store, key } = locate(container, target);
    const base = path.posix.basename(path.posix.normalize(target)) || '.';
    const node = key === '' ? dir() : store.get(key);
    if (!node) return null;
    const entries = [];
    if (node.type === 'file') return createTar([{ name: base, type: 'file', content: node.content, mode: node.mode }]);
    entries.push({ name: `${base}/`, type: 'directory', mode: node.mode });
    const prefix = key ? `${key}/` : '';
    for (const [name, child] of [...store.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (!name.startsWith(prefix) || name === key) continue;
      entries.push({ name: `${base}/${name.slice(prefix.length)}${child.type === 'directory' ? '/' : ''}`, type: child.type, content: child.content, mode: child.mode, linkname: child.linkname });
    }
    // Mounted volumes below a container folder appear inside it, as on a real engine.
    if (store === container.fs) {
      for (const mount of container.Mounts) {
        const relative = mount.Destination.replace(/^\//, '');
        if (prefix && !relative.startsWith(prefix)) continue;
        const inside = `${base}/${relative.slice(prefix.length)}`;
        entries.push({ name: `${inside}/`, type: 'directory' });
        for (const [name, child] of [...state.volumes.get(mount.Name).files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
          entries.push({ name: `${inside}/${name}${child.type === 'directory' ? '/' : ''}`, type: child.type, content: child.content, mode: child.mode, linkname: child.linkname });
        }
      }
    }
    return createTar(entries.map((entry) => (entry.name.startsWith('./') || base === '.' ? { ...entry, name: entry.name.replace(/^\.\//, '') } : entry)));
  }

  function extract(container, target, tar) {
    for (const entry of readTar(tar, { content: true })) {
      const destination = path.posix.join(target, entry.name.replace(/\/+$/, ''));
      const { store, key, readOnly } = locate(container, destination);
      if (readOnly) throw Object.assign(new Error('container rootfs is marked read-only'), { status: 403 });
      if (!key) continue;
      if (entry.type === 'directory') store.set(key, dir(entry.mode));
      else if (entry.type === 'file') store.set(key, { type: 'file', content: entry.content, mode: entry.mode });
      else if (entry.type === 'symlink') store.set(key, { type: 'symlink', linkname: entry.linkname, mode: 0o777 });
    }
  }

  function lsOutput(container, target) {
    if (container.User !== 'root' && /^\/root\/secret/.test(target)) return { code: 1, stderr: `ls: can't open '${target}': Permission denied\n` };
    const { store, key } = locate(container, target);
    const node = key === '' ? dir() : store.get(key);
    if (!node) return { code: 1, stderr: `ls: ${target}: No such file or directory\n` };
    const line = (name, entry) => `${entry.type === 'directory' ? 'd' : entry.type === 'symlink' ? 'l' : '-'}rw-r--r--    1 root     root     ${String(entry.type === 'file' ? entry.content.length : 4096).padStart(9)} Dec 13 00:00 ${name}${entry.type === 'symlink' ? ` -> ${entry.linkname}` : ''}`;
    if (node.type === 'file') return { code: 0, stdout: `${line(target, node)}\n` };
    const prefix = key ? `${key}/` : '';
    const lines = [`total 8`, line('.', dir()), line('..', dir())];
    for (const [name, child] of [...store.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (name.startsWith(prefix) && name !== key && !name.slice(prefix.length).includes('/')) lines.push(line(name.slice(prefix.length), child));
    }
    if (store === container.fs) for (const mount of container.Mounts) if (path.posix.dirname(mount.Destination) === (key ? `/${key}` : '/')) lines.push(line(path.posix.basename(mount.Destination), dir()));
    return { code: 0, stdout: `${lines.join('\n')}\n` };
  }

  function runCommand(container, cmd) {
    if (cmd[0] === 'ls') return lsOutput(container, cmd.at(-1));
    if (cmd[0] === 'cat') {
      const { store, key } = locate(container, cmd[1]);
      const node = store.get(key);
      return node?.type === 'file' ? { code: 0, stdout: node.content.toString() } : { code: 1, stderr: `cat: can't open '${cmd[1]}': No such file or directory\n` };
    }
    if (cmd[0] === 'echo') return { code: 0, stdout: `${cmd.slice(1).join(' ')}\n` };
    return { code: 127, stderr: `sh: ${cmd[0]}: not found\n` };
  }

  const frame = (stream, data) => {
    const payload = Buffer.from(data);
    const head = Buffer.alloc(8);
    head[0] = stream;
    head.writeUInt32BE(payload.length, 4);
    return Buffer.concat([head, payload]);
  };

  const readBody = (request) => new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });

  function authOk(header) {
    if (!header) return false;
    try {
      const auth = JSON.parse(Buffer.from(header.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
      state.auths.push({ username: auth.username, serveraddress: auth.serveraddress, hasPassword: Boolean(auth.password) });
      return auth.username === credentials.username && auth.password === credentials.password;
    } catch { return false; }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://engine');
    const route = url.pathname.replace(/^\/v\d+\.\d+/, '');
    const method = request.method;
    state.requests.push(`${method} ${route}${url.search}`);
    response.setHeader('Api-Version', '1.47');
    response.setHeader('Ostype', 'linux');
    response.setHeader('Server', 'VibeForge-Engine-Fixture/1.0');
    const json = (status, body) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
    const fail = (status, message) => json(status, { message });
    try {
      if (route === '/_ping') { response.setHeader('Content-Type', 'text/plain'); response.end(method === 'HEAD' ? undefined : 'OK'); return; }
      if (route === '/version') return json(200, { Version: '27.0.0-fixture', ApiVersion: '1.47', MinAPIVersion: '1.24', Os: 'linux', Arch: 'amd64', GoVersion: 'go1.22', GitCommit: 'fixture', KernelVersion: 'fixture' });
      if (route === '/info') return json(200, { ID: 'fixture', Containers: state.containers.size, Images: state.images.size, ServerVersion: '27.0.0-fixture', OperatingSystem: 'VibeForge fixture', OSType: 'linux', Architecture: 'x86_64', NCPU: 2, MemTotal: 2147483648, Name: 'fixture', IndexServerAddress: 'https://index.docker.io/v1/' });
      if (method === 'GET' && route === '/containers/json') {
        const filters = JSON.parse(url.searchParams.get('filters') || '{}');
        let rows = [...state.containers.values()];
        if (filters.label) rows = rows.filter((c) => Object.keys(filters.label).every((label) => { const [key, value] = label.split('='); return key in c.Labels && (value === undefined || c.Labels[key] === value); }));
        if (filters.status) rows = rows.filter((c) => Object.keys(filters.status).includes(c.State));
        if (filters.volume) rows = rows.filter((c) => c.Mounts.some((m) => Object.keys(filters.volume).includes(m.Name)));
        return json(200, rows.map((c) => ({ Id: c.Id, Names: [c.Name], Image: c.Image, ImageID: state.images.get(c.Image)?.Id ?? '', Command: (c.Cmd ?? []).join(' '), Created: 1765584000, State: c.State, Status: c.State === 'running' ? 'Up 1 minute' : 'Created', Ports: c.State === 'running' ? Object.entries(c.Ports ?? {}).flatMap(([key, binds]) => binds.map((b) => ({ IP: b.HostIp, PrivatePort: Number(key.split('/')[0]), PublicPort: Number(b.HostPort), Type: key.split('/')[1] }))) : [], Labels: c.Labels, Mounts: c.Mounts.map((m) => ({ Type: 'volume', Name: m.Name, Destination: m.Destination, RW: m.RW })), NetworkSettings: { Networks: {} }, HostConfig: { NetworkMode: 'none' } })));
      }
      if (method === 'POST' && route === '/containers/create') {
        const body = JSON.parse((await readBody(request)).toString() || '{}');
        if (!state.images.has(body.Image)) return fail(404, `No such image: ${body.Image}`);
        const id = hex();
        const binds = body.HostConfig?.Binds ?? [];
        const mounts = [...binds.map((bind) => { const [name, destination, mode] = bind.split(':'); return { Name: name, Destination: destination, RW: mode !== 'ro' }; }),
          ...(body.HostConfig?.Mounts ?? []).map((mount) => ({ Name: mount.Source, Destination: mount.Target, RW: !mount.ReadOnly }))];
        for (const mount of mounts) if (!state.volumes.has(mount.Name)) state.volumes.set(mount.Name, { Name: mount.Name, Driver: 'local', Labels: {}, Scope: 'local', CreatedAt: now, Mountpoint: '/x', files: new Map() });
        const name = url.searchParams.get('name') || `fixture_${id.slice(0, 6)}`;
        state.containers.set(id, { Id: id, Name: `/${name}`, Image: body.Image, State: 'created', Labels: body.Labels ?? {}, Mounts: mounts, Cmd: body.Cmd, NetworkMode: body.HostConfig?.NetworkMode, User: body.User || 'root', fs: new Map() });
        return json(201, { Id: id, Warnings: [] });
      }
      const containerRoute = /^\/containers\/([^/]+)(\/.*)?$/.exec(route);
      if (containerRoute) {
        const container = findContainer(decodeURIComponent(containerRoute[1]));
        if (!container) return fail(404, `No such container: ${containerRoute[1]}`);
        const sub = containerRoute[2] ?? '';
        if (method === 'GET' && sub === '/json') {
          return json(200, { Id: container.Id, Name: container.Name, Created: now, Path: container.Cmd?.[0] ?? 'sh', Args: container.Cmd?.slice(1) ?? [], Image: state.images.get(container.Image)?.Id,
            State: { Status: container.State, Running: container.State === 'running', Paused: false, Restarting: false, Pid: container.State === 'running' ? 4242 : 0, ExitCode: 0, StartedAt: now, FinishedAt: now },
            Config: { Image: container.Image, Labels: container.Labels, Env: container.Env ?? [], Cmd: container.Cmd, Tty: false, User: container.User === 'root' ? '' : container.User },
            HostConfig: { NetworkMode: container.NetworkMode ?? 'bridge', Binds: container.Mounts.map((m) => `${m.Name}:${m.Destination}${m.RW ? '' : ':ro'}`), PortBindings: container.Ports ?? {} },
            Mounts: container.Mounts.map((m) => ({ Type: 'volume', Name: m.Name, Destination: m.Destination, RW: m.RW })), NetworkSettings: { Networks: {}, Ports: container.State === 'running' ? container.Ports ?? {} : {} } });
        }
        if (method === 'GET' && sub === '/logs') {
          // Non-TTY multiplexed stream: 8-byte header (stream, 0, 0, 0, size) then the payload.
          const all = (container.Logs ?? []).map(([stream, line], index) => [stream, `${url.searchParams.get('timestamps') === 'true' || url.searchParams.get('timestamps') === '1' ? `2026-12-15T10:00:${String(index).padStart(2, '0')}.000000000Z ` : ''}${line}\n`]);
          const tail = url.searchParams.get('tail');
          const picked = tail && tail !== 'all' ? all.slice(-Number(tail)) : all;
          state.logRequests = (state.logRequests ?? 0) + 1;
          response.writeHead(200, { 'Content-Type': 'application/vnd.docker.raw-stream' });
          for (const [stream, text] of picked) {
            const body = Buffer.from(text);
            const head = Buffer.alloc(8);
            head[0] = stream;
            head.writeUInt32BE(body.length, 4);
            response.write(Buffer.concat([head, body]));
          }
          response.end();
          return;
        }
        if (method === 'POST' && sub === '/start') { container.State = 'running'; response.writeHead(204).end(); return; }
        if (method === 'POST' && sub === '/stop') { container.State = 'exited'; (state.stopped ??= []).push(container.Name); response.writeHead(204).end(); return; }
        if (method === 'POST' && sub === '/wait') { container.State = 'exited'; return json(200, { StatusCode: 0 }); }
        if (method === 'DELETE' && sub === '') {
          if (container.State === 'running' && url.searchParams.get('force') !== '1' && url.searchParams.get('force') !== 'true') return fail(409, 'You cannot remove a running container. Stop the container before attempting removal or force remove');
          state.containers.delete(container.Id);
          state.removed.push(container.Name);
          response.writeHead(204).end();
          return;
        }
        if (sub === '/archive') {
          const target = url.searchParams.get('path') || '/';
          if (method === 'PUT') {
            const body = await readBody(request);
            try { extract(container, target, body); } catch (error) { return fail(error.status ?? 500, error.message); }
            response.writeHead(200).end();
            return;
          }
          if (method === 'GET' && state.archiveDelayMs) await new Promise((resolve) => setTimeout(resolve, state.archiveDelayMs));
          const info = stat(container, target);
          if (!info) return fail(404, `Could not find the file ${target} in container ${container.Name.slice(1)}`);
          response.setHeader('X-Docker-Container-Path-Stat', Buffer.from(JSON.stringify(info)).toString('base64'));
          if (method === 'HEAD') { response.writeHead(200).end(); return; }
          response.writeHead(200, { 'Content-Type': 'application/x-tar' });
          response.end(archive(container, target));
          return;
        }
        if (method === 'POST' && sub === '/exec') {
          if (container.State !== 'running') return fail(409, `container ${container.Id} is not running`);
          const body = JSON.parse((await readBody(request)).toString() || '{}');
          const id = hex();
          state.execs.set(id, { id, container, cmd: body.Cmd, tty: Boolean(body.Tty), env: body.Env ?? [], exitCode: null, running: false, input: '', size: null });
          return json(201, { Id: id });
        }
      }
      const execRoute = /^\/exec\/([0-9a-f]+)\/(json|resize|start)$/.exec(route);
      if (execRoute) {
        const exec = state.execs.get(execRoute[1]);
        if (!exec) return fail(404, 'No such exec instance');
        if (execRoute[2] === 'json') return json(200, { ID: exec.id, Running: exec.running, ExitCode: exec.exitCode ?? 0, ContainerID: exec.container.Id, ProcessConfig: { tty: exec.tty, entrypoint: exec.cmd[0], arguments: exec.cmd.slice(1) } });
        if (execRoute[2] === 'resize') { exec.size = { h: Number(url.searchParams.get('h')), w: Number(url.searchParams.get('w')) }; state.resizes.push(exec.size); response.writeHead(200).end(); return; }
        // A non-upgraded start (detached) just records the call.
        exec.exitCode = 0;
        response.writeHead(200).end();
        return;
      }
      if (method === 'GET' && route === '/images/json') {
        if (JSON.parse(url.searchParams.get('filters') || '{}').dangling?.true) return json(200, []);
        return json(200, [...state.images.entries()].map(([ref, img]) => ({ Id: img.Id, RepoTags: [ref], RepoDigests: img.RepoDigests, Created: img.Created, Size: img.Size, SharedSize: -1, Containers: [...state.containers.values()].filter((c) => c.Image === ref).length, Labels: img.Labels, ParentId: '' })));
      }
      const tagRoute = /^\/images\/(.+?)\/tag$/.exec(route);
      if (method === 'POST' && tagRoute) {
        const source = decodeURIComponent(tagRoute[1]);
        const img = state.images.get(source) ?? [...state.images.values()].find((entry) => entry.Id.startsWith(source) || entry.Id === `sha256:${source}`);
        if (!img) return fail(404, `No such image: ${source}`);
        const target = `${url.searchParams.get('repo')}:${url.searchParams.get('tag') || 'latest'}`;
        state.images.set(target, { ...img, RepoTags: [target], RepoDigests: [] });
        response.writeHead(201).end();
        return;
      }
      if (method === 'GET' && route === '/networks') return json(200, [{ Name: 'bridge', Id: 'b'.repeat(64), Driver: 'bridge', Scope: 'local', Internal: false, Labels: {}, Containers: {} }]);
      const imageRoute = /^\/images\/(.+?)\/(json|push|history)$/.exec(route);
      if (imageRoute) {
        const ref = decodeURIComponent(imageRoute[1]);
        const tag = url.searchParams.get('tag');
        const full = tag && !ref.split('/').pop().includes(':') ? `${ref}:${tag}` : ref;
        const img = state.images.get(full) ?? [...state.images.values()].find((entry) => entry.Id === ref || entry.Id === `sha256:${ref}`);
        if (imageRoute[2] === 'json') {
          if (!img) return fail(404, `No such image: ${ref}`);
          return json(200, { Id: img.Id, RepoTags: img.RepoTags, RepoDigests: img.RepoDigests, Created: now, Size: img.Size, Architecture: 'amd64', Os: 'linux', Config: { Labels: img.Labels }, RootFS: { Type: 'layers', Layers: [] } });
        }
        if (imageRoute[2] === 'history') return json(200, [{ Id: img?.Id ?? '<missing>', Created: 1765584000, CreatedBy: '/bin/sh -c #(nop) CMD ["sh"]', Size: 0, Comment: '' }]);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        if (!img) { response.end(JSON.stringify({ errorDetail: { message: `An image does not exist locally with the tag: ${full}` }, error: `An image does not exist locally with the tag: ${full}` }) + '\n'); return; }
        if (full.startsWith(`${registry}/`) && !authOk(request.headers['x-registry-auth'])) {
          response.end(JSON.stringify({ status: `The push refers to repository [${full.split(':')[0]}]` }) + '\n' + JSON.stringify({ errorDetail: { message: 'unauthorized: authentication required' }, error: 'unauthorized: authentication required' }) + '\n');
          return;
        }
        const digest = `sha256:${createHash('sha256').update(full + img.Id).digest('hex')}`;
        img.RepoDigests = [`${full.split(':')[0]}@${digest}`];
        state.pushed.push({ ref: full, digest });
        response.end([{ status: `The push refers to repository [${full.split(':')[0]}]` }, { status: 'Pushed', progressDetail: {}, id: img.Id.slice(7, 19) },
          { status: `${full.split(':').pop()}: digest: ${digest} size: 528` }, { progressDetail: {}, aux: { Tag: full.split(':').pop(), Digest: digest, Size: 528 } }].map((line) => JSON.stringify(line)).join('\n') + '\n');
        return;
      }
      if (method === 'POST' && route === '/images/create') {
        const from = url.searchParams.get('fromImage');
        const tag = url.searchParams.get('tag') || 'latest';
        const ref = `${from}:${tag}`;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        if (ref.startsWith(`${registry}/`) && !authOk(request.headers['x-registry-auth'])) { response.end(JSON.stringify({ errorDetail: { message: 'unauthorized: authentication required' }, error: 'unauthorized: authentication required' }) + '\n'); return; }
        if (!ref.startsWith(`${registry}/`)) { response.end(JSON.stringify({ errorDetail: { message: 'the fixture only serves its own registry' }, error: 'the fixture only serves its own registry' }) + '\n'); return; }
        image(ref);
        response.end(JSON.stringify({ status: `Status: Downloaded newer image for ${ref}` }) + '\n');
        return;
      }
      if (method === 'POST' && route === '/build') {
        const body = await readBody(request);
        const files = readTar(body);
        const dockerfileName = url.searchParams.get('dockerfile') || 'Dockerfile';
        const dockerfile = files.find((entry) => entry.name === dockerfileName);
        const tags = url.searchParams.getAll('t');
        const buildargs = JSON.parse(url.searchParams.get('buildargs') || '{}');
        state.builds.push({ tags, dockerfile: dockerfileName, files: files.map((entry) => entry.name), buildargs: Object.keys(buildargs), hasValues: Object.values(buildargs).every(Boolean) });
        response.writeHead(200, { 'Content-Type': 'application/json' });
        const lines = [{ stream: `Step 1/2 : FROM fixture/alpine:local\n` }, { stream: ' ---> 0123456789ab\n' }];
        if (!dockerfile) lines.push({ errorDetail: { message: `Cannot locate specified Dockerfile: ${dockerfileName}` }, error: `Cannot locate specified Dockerfile: ${dockerfileName}` });
        else if (/RUN false/.test(Buffer.from(body).toString('latin1'))) lines.push({ stream: 'Step 2/2 : RUN false\n' }, { errorDetail: { code: 1, message: "The command '/bin/sh -c false' returned a non-zero code: 1" }, error: "The command '/bin/sh -c false' returned a non-zero code: 1" });
        else {
          const id = image(tags[0] ?? `sha256-${hex(4)}`);
          for (const tag of tags.slice(1)) state.images.set(tag, { ...state.images.get(tags[0]), RepoTags: [tag] });
          lines.push({ stream: 'Step 2/2 : COPY . /app\n' }, { stream: ' ---> fedcba987654\n' }, { aux: { ID: id } }, { stream: `Successfully built ${id.slice(7, 19)}\n` }, ...tags.map((tag) => ({ stream: `Successfully tagged ${tag}\n` })));
        }
        for (const line of lines) response.write(JSON.stringify(line) + '\n');
        response.end();
        return;
      }
      if (method === 'POST' && route === '/auth') {
        const body = JSON.parse((await readBody(request)).toString() || '{}');
        state.auths.push({ login: true, username: body.username, serveraddress: body.serveraddress });
        if (body.username === credentials.username && body.password === credentials.password && String(body.serveraddress).includes(registry)) return json(200, { Status: 'Login Succeeded', IdentityToken: '' });
        return fail(401, 'unauthorized: incorrect username or password');
      }
      if (method === 'GET' && route === '/volumes') {
        const filters = JSON.parse(url.searchParams.get('filters') || '{}');
        let list = [...state.volumes.values()];
        if (filters.dangling?.true) list = list.filter((volume) => ![...state.containers.values()].some((c) => c.Mounts.some((m) => m.Name === volume.Name)));
        if (filters.label) list = list.filter((volume) => Object.keys(filters.label).every((label) => { const [key, value] = label.split('='); return key in volume.Labels && (value === undefined || volume.Labels[key] === value); }));
        return json(200, { Volumes: list.map(({ files, ...volume }) => ({ ...volume, Options: {} })), Warnings: [] });
      }
      if (method === 'POST' && route === '/volumes/create') {
        const body = JSON.parse((await readBody(request)).toString() || '{}');
        const volume = state.volumes.get(body.Name) ?? { Name: body.Name, Driver: 'local', Labels: body.Labels ?? {}, Scope: 'local', CreatedAt: now, Mountpoint: '/x', files: new Map() };
        state.volumes.set(volume.Name, volume);
        const { files, ...fields } = volume;
        return json(201, fields);
      }
      const volumeRoute = /^\/volumes\/([^/]+)$/.exec(route);
      if (volumeRoute) {
        const volume = state.volumes.get(decodeURIComponent(volumeRoute[1]));
        if (!volume) return fail(404, `get ${volumeRoute[1]}: no such volume`);
        if (method === 'DELETE') {
          const users = [...state.containers.values()].filter((c) => c.Mounts.some((m) => m.Name === volume.Name)).map((c) => c.Id);
          if (users.length) return fail(409, `remove ${volume.Name}: volume is in use - [${users.join(', ')}]`);
          state.volumes.delete(volume.Name);
          response.writeHead(204); return response.end();
        }
        const { files, ...fields } = volume;
        return json(200, { ...fields, Options: {} });
      }
      fail(404, `The engine fixture does not implement ${method} ${route}`);
    } catch (error) {
      fail(500, error.message);
    }
  });

  // Exec start hijacks the connection (Upgrade: tcp), as the real engine does.
  server.on('upgrade', (request, sock, head) => {
    const url = new URL(request.url, 'http://engine');
    const route = url.pathname.replace(/^\/v\d+\.\d+/, '');
    state.requests.push(`UPGRADE ${route}`);
    const match = /^\/exec\/([0-9a-f]+)\/start$/.exec(route);
    const exec = match && state.execs.get(match[1]);
    if (!exec) { sock.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'); return; }
    sock.write('HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n');
    exec.running = true;
    if (!exec.tty) {
      const result = runCommand(exec.container, exec.cmd);
      if (result.stdout) sock.write(frame(1, result.stdout));
      if (result.stderr) sock.write(frame(2, result.stderr));
      exec.exitCode = result.code;
      exec.running = false;
      sock.end();
      return;
    }
    // A tiny interactive shell: echoes keystrokes, runs `echo`, `tty`, `stty size`, `hostname`, `exit [code]`.
    let line = '';
    let bodySkipped = false;
    const prompt = () => sock.write('/ # ');
    const handle = (chunk) => {
      let textChunk = chunk.toString('utf8');
      // The JSON start body can arrive on the hijacked socket before keystrokes.
      if (!bodySkipped && textChunk.startsWith('{')) { const end = textChunk.indexOf('}'); textChunk = textChunk.slice(end + 1); }
      bodySkipped = true;
      for (const char of textChunk) {
        if (char === '\r' || char === '\n') {
          sock.write('\r\n');
          const command = line.trim();
          line = '';
          exec.input += `${command}\n`;
          const exit = /^exit(?:\s+(\d+))?$/.exec(command);
          if (exit) { exec.exitCode = Number(exit[1] ?? 0); exec.running = false; sock.end(); return; }
          if (command === 'tty') sock.write('/dev/pts/0\r\n');
          else if (command === 'stty size') sock.write(`${exec.size?.h ?? 24} ${exec.size?.w ?? 80}\r\n`);
          else if (command === 'hostname') sock.write(`${exec.container.Name.slice(1)}\r\n`);
          else if (command.startsWith('echo ')) sock.write(`${command.slice(5).replace(/^"|"$/g, '')}\r\n`);
          else if (command) sock.write(`sh: ${command.split(' ')[0]}: not found\r\n`);
          prompt();
        } else if (char === '\u007f') { if (line) { line = line.slice(0, -1); sock.write('\b \b'); } }
        else if (char === '\u0003') { line = ''; sock.write('^C\r\n'); prompt(); }
        else { line += char; sock.write(char); }
      }
    };
    if (head?.length) handle(head);
    sock.on('data', handle);
    sock.on('error', () => {});
    sock.on('close', () => { exec.running = false; if (exec.exitCode === null) exec.exitCode = 129; });
    prompt();
  });

  const sockets = new Set();
  server.on('connection', (connection) => { sockets.add(connection); connection.once('close', () => sockets.delete(connection)); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve); });
  const contextName = `vf-engine-fixture-${hex(3)}`;
  execFileSync('docker', ['--config', config, 'context', 'create', contextName, '--docker', `host=${endpoint}`], { stdio: 'ignore' });
  return {
    root, socket, endpoint, config, context: contextName, state, shellId,
    addImage: image,
    async stop() {
      // Upgraded exec/attach sockets are not covered by closeAllConnections; destroy every socket this server accepted.
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections?.();
      await new Promise((resolve) => { const timer = setTimeout(resolve, 2000); server.close(() => { clearTimeout(timer); resolve(); }); });
      rmSync(root, { recursive: true, force: true });
    },
  };
}

// Standalone: node scripts/docker-engine-fixture.mjs → prints { dockerConfig, context } and serves until Ctrl-C.
if (import.meta.url === `file://${process.argv[1]}`) {
  const fixture = await startDockerEngineFixture();
  console.log(JSON.stringify({ dockerConfig: fixture.config, context: fixture.context, endpoint: fixture.endpoint }));
  const stop = async () => { await fixture.stop(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
