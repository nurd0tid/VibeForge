const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const {
  makeDockerWorkbench, maskEnvironment, splitCommand, createArgs, classifyFailure, detectProvider, startPlan, discoverCompose, summariseConfig, parseJsonLines,
} = require('./docker-workbench.cjs');
const providers = require('./docker-inventory.cjs');

/**
 * A simulated machine for the provider catalog. `files` maps absolute paths to 'file', 'exec', 'socket', 'dir' or
 * { link: target }; parent folders are implied. Nothing touches the real file system.
 */
function fixtureHost({ platform = 'darwin', home = '/Users/dev', env = {}, uid = 501, files = {} } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const norm = (target) => (platform === 'win32' ? target.toLowerCase() : target);
  const entries = new Map(Object.entries(files).map(([key, value]) => [norm(key), value]));
  const follow = (target, depth = 0) => {
    const value = entries.get(norm(target));
    return value && typeof value === 'object' && value.link && depth < 8 ? follow(value.link, depth + 1) : target;
  };
  const kind = (target) => entries.get(norm(follow(target)));
  const isDir = (target) => kind(target) === 'dir' || [...entries.keys()].some((key) => key.startsWith(norm(target) + p.sep));
  const searchPath = String(env.PATH ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const host = {
    platform, home, env, uid, isolated: false,
    exists: (target) => Boolean(target) && (entries.has(norm(target)) || isDir(target)),
    isSocket: (target) => kind(target) === 'socket',
    isExecutable: (target) => kind(target) === 'exec',
    realpath: (target) => (host.exists(target) ? follow(target) : null),
    list: (target) => [...new Set([...entries.keys()].filter((key) => key.startsWith(norm(target) + p.sep)).map((key) => key.slice(norm(target).length + 1).split(p.sep)[0]))],
    which: (name) => searchPath.map((dir) => p.join(dir, platform === 'win32' ? `${name}.exe` : name)).find((candidate) => kind(candidate) === 'exec') ?? null,
  };
  return host;
}

/** A fake helper-tool runner: `replies` maps "<basename> <args>" prefixes to stdout. */
function fakeTool(replies = {}, calls = []) {
  return async (file, args) => {
    const key = `${file.split(/[\\/]/).pop()} ${args.join(' ')}`;
    calls.push(key);
    const match = Object.keys(replies).find((prefix) => key.startsWith(prefix));
    if (match === undefined) throw Object.assign(new Error(`unexpected ${key}`), { code: 1 });
    return replies[match];
  };
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  return child;
}

const endpoint = 'unix:///tmp/vibeforge-workbench-test.sock';

/** A fake CLI: `routes` maps a joined argument prefix to a reply or a thrown error. */
function fakeCli(routes, calls = []) {
  return async (args, options = {}) => {
    calls.push({ args, env: options.env ?? {} });
    if (args[0] === 'context' && args[1] === 'inspect') return JSON.stringify({ Host: endpoint });
    const key = Object.keys(routes).find((prefix) => args.join(' ').includes(prefix));
    if (!key) throw Object.assign(new Error('unexpected'), { stderr: `unexpected ${args.join(' ')}` });
    const reply = routes[key];
    if (reply instanceof Error) throw reply;
    return typeof reply === 'function' ? reply(args) : reply;
  };
}

test('Docker workbench masks secret-looking environment values and URL passwords', () => {
  assert.deepEqual(maskEnvironment(['POSTGRES_PASSWORD=local-test-only', 'API_TOKEN=', 'DATABASE_URL=postgres://app:hunter2@db:5432/app', 'PATH=/usr/bin', 'EMPTY']), [
    { key: 'POSTGRES_PASSWORD', value: '••••••', masked: true },
    { key: 'API_TOKEN', value: '', masked: false },
    { key: 'DATABASE_URL', value: 'postgres://app:••••••@db:5432/app', masked: true },
    { key: 'PATH', value: '/usr/bin', masked: false },
    { key: 'EMPTY', value: '', masked: false },
  ]);
});

test('Docker workbench splits commands with quotes and rejects an open quote', () => {
  assert.deepEqual(splitCommand(`sh -c "echo 'hi there'; ls" plain\\ space`), ['sh', '-c', "echo 'hi there'; ls", 'plain space']);
  assert.deepEqual(splitCommand('  '), []);
  assert.deepEqual(splitCommand(`echo ""`), ['echo', '']);
  assert.throws(() => splitCommand('echo "open'), /Close the quote/);
});

test('Docker workbench builds create arguments with loopback ports and env values kept out of argv', () => {
  const { args, env } = createArgs({
    image: 'nginx:alpine', name: 'vibeforge-test-web', command: 'nginx -g "daemon off;"', restart: 'unless-stopped', network: 'vibeforge-test-net',
    ports: [{ host: '18080', container: '80' }, { container: '53', protocol: 'udp', address: '::1', host: '' }],
    env: [{ key: 'SECRET_KEY', value: 'local-test-only' }],
    volumes: [{ source: 'vibeforge-test-data', target: '/data' }, { source: '/tmp/site', target: '/usr/share/nginx/html', readOnly: true }],
    labels: [{ key: 'vibeforge.test', value: '1' }],
  });
  assert.deepEqual(args, [
    'container', 'create', '--label', 'vibeforge.created-by=docker-workbench', '--name', 'vibeforge-test-web',
    '--publish', '127.0.0.1:18080:80/tcp', '--publish', '[::1]::53/udp',
    '--env', 'SECRET_KEY',
    '--mount', 'type=volume,source=vibeforge-test-data,target=/data',
    '--mount', 'type=bind,source=/tmp/site,target=/usr/share/nginx/html,readonly',
    '--label', 'vibeforge.test=1', '--network', 'vibeforge-test-net', '--restart', 'unless-stopped',
    '--', 'nginx:alpine', 'nginx', '-g', 'daemon off;',
  ]);
  assert.deepEqual(env, { SECRET_KEY: 'local-test-only' });
  assert.doesNotMatch(args.join(' '), /local-test-only/);
});

test('Docker workbench rejects unsafe create input before running Docker', () => {
  assert.throws(() => createArgs({ image: '--privileged' }), /valid image/);
  assert.throws(() => createArgs({ image: 'alpine', name: '-x' }), /Container names/);
  assert.throws(() => createArgs({ image: 'alpine', ports: [{ container: '70000' }] }), /between 1 and 65535/);
  assert.throws(() => createArgs({ image: 'alpine', ports: [{ container: '80', address: 'example.com' }] }), /IP addresses/);
  assert.throws(() => createArgs({ image: 'alpine', env: [{ key: '1BAD', value: 'x' }] }), /Environment names/);
  assert.throws(() => createArgs({ image: 'alpine', volumes: [{ source: 'data', target: 'relative' }] }), /absolute/);
  assert.throws(() => createArgs({ image: 'alpine', volumes: [{ source: '/a,b', target: '/data' }] }), /without commas/);
  assert.throws(() => createArgs({ image: 'alpine', restart: 'sometimes' }), /restart policy/);
});

test('Docker readiness distinguishes CLI missing, engine stopped, permission denied and ready', async () => {
  const notFound = Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' });
  const missing = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(), exec: async () => { throw notFound; }, executable: () => 'docker' });
  assert.equal((await missing.handle({ action: 'readiness', context: 'default' })).state, 'cli-missing');

  const client = JSON.stringify({ Version: '29.0.0' });
  const stopped = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    executable: () => '/usr/local/bin/docker', provider: () => 'orbstack', starter: () => ({ file: 'orb', args: ['start'], label: 'orb start' }),
    exec: fakeCli({ 'version --format {{json .Client}}': client, 'version --format {{json .Server}}': Object.assign(new Error('x'), { code: 1, stderr: 'Cannot connect to the Docker daemon at unix:///x.sock. Is the docker daemon running?' }) }),
  });
  const down = await stopped.handle({ action: 'readiness', context: 'orbstack' });
  assert.equal(down.state, 'engine-stopped');
  assert.equal(down.providerLabel, 'OrbStack');
  assert.equal(down.startSupported, true);
  assert.equal(down.startLabel, 'orb start');

  const denied = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    executable: () => 'docker', provider: () => 'docker-engine', starter: () => null,
    exec: fakeCli({ '{{json .Client}}': client, '{{json .Server}}': Object.assign(new Error('x'), { code: 1, stderr: 'permission denied while trying to connect to the Docker daemon socket' }) }),
  });
  const deniedState = await denied.handle({ action: 'readiness', context: 'default' });
  assert.equal(deniedState.state, 'permission-denied');
  assert.equal(deniedState.startSupported, false);

  const ready = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    executable: () => 'docker', provider: () => 'docker-desktop', starter: () => null,
    exec: fakeCli({ '{{json .Client}}': client, '{{json .Server}}': JSON.stringify({ Version: '29.0.0', ApiVersion: '1.50', Os: 'linux', Arch: 'arm64', Platform: { Name: 'Docker Desktop' } }) }),
  });
  const readyState = await ready.handle({ action: 'readiness', context: 'desktop-linux' });
  assert.equal(readyState.state, 'ready');
  assert.deepEqual(readyState.server, { version: '29.0.0', apiVersion: '1.50', os: 'linux', arch: 'arm64', platform: 'Docker Desktop' });
});

test('Docker readiness reports a stopped engine even when docker version exits non-zero', async () => {
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    executable: () => 'docker', provider: () => 'colima', starter: () => null,
    exec: fakeCli({ '{{json .Client}}': Object.assign(new Error('x'), { code: 1, stdout: JSON.stringify({ Version: '28.1' }), stderr: 'Cannot connect' }), '{{json .Server}}': Object.assign(new Error('x'), { code: 1, stderr: 'Cannot connect to the Docker daemon' }) }),
  });
  const state = await workbench.handle({ action: 'readiness', context: 'colima' });
  assert.equal(state.cli.version, '28.1');
  assert.equal(state.state, 'engine-stopped');
});

test('Docker workbench refuses remote SSH contexts and invalid names without contacting them', async () => {
  const calls = [];
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    exec: async (args) => { calls.push(args); return JSON.stringify({ Host: 'ssh://user@example.test' }); },
  });
  await assert.rejects(workbench.handle({ action: 'images', context: 'remote' }), /Remote SSH contexts/);
  await assert.rejects(workbench.handle({ action: 'images', context: '--host=tcp://x' }), /valid Docker context/);
  assert.equal(calls.length, 1);
});

test('Docker workbench scopes every resource command to the verified endpoint', async () => {
  const calls = [];
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    exec: fakeCli({
      'image ls': '{"ID":"abc123","Repository":"nginx","Tag":"alpine","Size":"20MB","CreatedSince":"2 days ago","Containers":"1"}\n{"ID":"def456","Repository":"<none>","Tag":"<none>","Size":"1MB","CreatedSince":"1 day ago","Containers":"0"}',
      'volume ls': '{"Name":"vibeforge-test-data","Driver":"local","Scope":"local","Labels":"vibeforge.test=1,com.docker.compose.project=demo"}',
      'network ls': '{"ID":"n1","Name":"bridge","Driver":"bridge","Scope":"local","Internal":"false","Labels":""}',
      'container stop': 'web\n',
      'volume rm': 'vibeforge-test-data\n',
      'network rm': Object.assign(new Error('x'), { code: 1, stderr: 'Error response from daemon: network has active endpoints' }),
    }, calls),
  });
  assert.deepEqual(await workbench.handle({ action: 'images', context: 'default' }), [
    { id: 'abc123', repository: 'nginx', tag: 'alpine', ref: 'nginx:alpine', size: '20MB', created: '2 days ago', containers: '1' },
    { id: 'def456', repository: '<none>', tag: '<none>', ref: 'def456', size: '1MB', created: '1 day ago', containers: '0' },
  ]);
  assert.deepEqual((await workbench.handle({ action: 'volumes', context: 'default' }))[0].labels, { 'vibeforge.test': '1', 'com.docker.compose.project': 'demo' });
  assert.equal((await workbench.handle({ action: 'networks', context: 'default' }))[0].internal, false);
  assert.deepEqual(await workbench.handle({ action: 'container', context: 'default', id: 'web', op: 'stop' }), { done: 'stop', id: 'web' });
  assert.deepEqual(await workbench.handle({ action: 'remove', context: 'default', kind: 'volume', ids: ['vibeforge-test-data'] }), [{ id: 'vibeforge-test-data', removed: true }]);
  const [failed] = await workbench.handle({ action: 'remove', context: 'default', kind: 'network', ids: ['vibeforge-test-net'] });
  assert.equal(failed.removed, false);
  assert.match(failed.error, /active endpoints/);
  await assert.rejects(workbench.handle({ action: 'remove', context: 'default', kind: 'network', ids: ['bridge'] }), /Built-in networks/);
  await assert.rejects(workbench.handle({ action: 'container', context: 'default', id: 'web', op: 'kill' }), /Unknown container action/);
  for (const { args } of calls.filter((call) => call.args[0] !== 'context')) assert.deepEqual(args.slice(0, 2), ['--host', endpoint]);
});

test('Docker exec returns a non-zero exit code with output instead of failing', async () => {
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    exec: fakeCli({ 'container exec': Object.assign(new Error('x'), { code: 3, stdout: 'hi\n', stderr: '' }) }),
  });
  assert.deepEqual(await workbench.handle({ action: 'exec', context: 'default', id: 'web', command: 'sh -c "echo hi; exit 3"' }), { exitCode: 3, output: 'hi\n' });
  await assert.rejects(workbench.handle({ action: 'exec', context: 'default', id: 'web', command: '   ' }), /Enter a command/);
});

test('Docker create passes env values only through the child environment and starts the container', async () => {
  const calls = [];
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(), exec: fakeCli({ 'container create': 'abc123def456\n', 'container start': 'abc123def456\n' }, calls) });
  assert.deepEqual(await workbench.handle({ action: 'create-container', context: 'default', spec: { image: 'postgres:16-alpine', env: [{ key: 'POSTGRES_PASSWORD', value: 'local-test-only' }] } }), { id: 'abc123def456' });
  const create = calls.find((call) => call.args.includes('create'));
  assert.equal(create.env.POSTGRES_PASSWORD, 'local-test-only');
  assert.doesNotMatch(create.args.join(' '), /local-test-only/);
  assert.ok(calls.some((call) => call.args.includes('start')));
});

test('Docker failures are classified with a readable reason', () => {
  assert.equal(classifyFailure({ code: 'ENOENT' }).state, 'cli-missing');
  assert.equal(classifyFailure({ killed: true }).state, 'timeout');
  assert.equal(classifyFailure({ stderr: 'Got permission denied while trying to connect' }).state, 'permission-denied');
  assert.equal(classifyFailure({ stderr: 'failed to connect to the docker API at unix:///Users/a/.orbstack/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /Users/a/.orbstack/run/docker.sock: connect: no such file or directory' }).state, 'engine-stopped');
  assert.equal(classifyFailure({ stderr: 'error during connect: open //./pipe/docker_engine: The system cannot find the file specified.' }).state, 'engine-stopped');
  assert.deepEqual(classifyFailure({ stderr: '\u001b[31mError response from daemon: Conflict. The container name "/x" is already in use\u001b[0m' }), {
    state: 'failed', message: 'Error response from daemon: Conflict. The container name "/x" is already in use',
  });
});

test('Docker provider detection recognises common engines from their endpoints', () => {
  const same = (target) => target;
  assert.equal(detectProvider('unix:///Users/a/.orbstack/run/docker.sock', same), 'orbstack');
  assert.equal(detectProvider('unix:///Users/a/.colima/default/docker.sock', same), 'colima');
  assert.equal(detectProvider('unix:///Users/a/.config/colima/work/docker.sock', same), 'colima');
  assert.equal(detectProvider('unix:///Users/a/.docker/run/docker.sock', same), 'docker-desktop');
  assert.equal(detectProvider('unix:///home/a/.docker/desktop/docker.sock', same, 'linux'), 'docker-desktop');
  assert.equal(detectProvider('npipe:////./pipe/dockerDesktopLinuxEngine', same, 'win32'), 'docker-desktop');
  assert.equal(detectProvider('npipe:////./pipe/docker_engine', same, 'win32', ['docker-desktop']), 'docker-desktop');
  assert.equal(detectProvider('npipe:////./pipe/docker_engine', same, 'win32', ['rancher-desktop']), 'rancher-desktop');
  assert.equal(detectProvider('npipe:////./pipe/podman-machine-default', same, 'win32'), 'podman');
  assert.equal(detectProvider('unix:///Users/a/.rd/docker.sock', same), 'rancher-desktop');
  assert.equal(detectProvider('unix:///run/user/1000/podman/podman.sock', same, 'linux'), 'podman');
  assert.equal(detectProvider('unix:///var/folders/x/T/podman/podman-machine-default-api.sock', same), 'podman');
  // A symlinked default socket is attributed to the engine behind it (OrbStack, Docker Desktop, podman-mac-helper…).
  assert.equal(detectProvider('unix:///var/run/docker.sock', () => '/Users/a/.orbstack/run/docker.sock', 'darwin'), 'orbstack');
  assert.equal(detectProvider('unix:///var/run/docker.sock', () => '/Users/a/.docker/run/docker.sock', 'darwin'), 'docker-desktop');
  assert.equal(detectProvider('unix:///var/run/docker.sock', same, 'linux'), 'docker-engine');
  assert.equal(detectProvider('unix:///run/user/1000/docker.sock', same, 'linux'), 'docker-engine');
  // On macOS a dangling /var/run/docker.sock says nothing about the provider; it is not claimed to be Docker Engine.
  assert.equal(detectProvider('unix:///var/run/docker.sock', same, 'darwin'), 'unknown');
  assert.equal(startPlan('unknown', fixtureHost()).kind, 'manual');
  assert.deepEqual(providers.endpointTraits('colima', 'unix:///Users/a/.colima/work/docker.sock'), { profile: 'work' });
  assert.deepEqual(providers.endpointTraits('docker-engine', 'unix:///run/user/1000/docker.sock'), { mode: 'rootless' });
  assert.deepEqual(providers.endpointTraits('docker-engine', 'unix:///var/run/docker.sock'), { mode: 'rootful' });
});

test('macOS: OrbStack, Docker Desktop, Colima, Rancher Desktop and Podman each get their own detection and start plan', async () => {
  const home = '/Users/dev';
  const host = fixtureHost({
    home, env: { PATH: '/usr/bin:/bin', TMPDIR: '/var/folders/x/T' },
    files: {
      '/Applications/OrbStack.app': 'dir', '/usr/local/bin/orb': 'exec',
      '/Applications/Docker.app': 'dir',
      '/opt/homebrew/bin/colima': 'exec', [`${home}/.colima/default/colima.yaml`]: 'file', [`${home}/.colima/work/colima.yaml`]: 'file', [`${home}/.colima/_lima/x`]: 'file',
      [`${home}/.colima/work/docker.sock`]: 'socket',
      '/Applications/Rancher Desktop.app': 'dir', [`${home}/.rd/bin/rdctl`]: 'exec',
      '/opt/podman/bin/podman': 'exec',
    },
  });
  const machines = JSON.stringify([{ Name: 'podman-machine-default', State: 'stopped', ConnectionInfo: { PodmanSocket: { Path: '/var/folders/x/T/podman/podman-machine-default-api.sock' } } }]);
  const discovery = await providers.discover(host, fakeTool({ 'podman machine list': JSON.stringify([{ Name: 'podman-machine-default*' }]), 'podman machine inspect podman-machine-default': machines }));
  const byId = Object.fromEntries(discovery.providers.map((entry) => [entry.id, entry]));
  assert.deepEqual(discovery.providers.map((entry) => entry.id), ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop', 'podman']);
  for (const id of Object.keys(byId)) assert.equal(byId[id].installed, true, id);
  assert.deepEqual(byId.colima.endpoints.map((entry) => [entry.profile, entry.present]), [['default', false], ['work', true]]);
  assert.equal(byId['docker-desktop'].endpoints[0].endpoint, `unix://${home}/.docker/run/docker.sock`);
  assert.equal(byId['rancher-desktop'].endpoints[0].endpoint, `unix://${home}/.rd/docker.sock`);
  assert.equal(byId.podman.endpoints[0].endpoint, 'unix:///var/folders/x/T/podman/podman-machine-default-api.sock');
  assert.deepEqual(byId.podman.machines, [{ name: 'podman-machine-default', state: 'stopped', socket: '/var/folders/x/T/podman/podman-machine-default-api.sock', pipe: null }]);

  assert.deepEqual(startPlan('orbstack', host), { kind: 'run', file: '/usr/local/bin/orb', args: ['start'], label: 'orb start', timeoutMs: 180000 });
  const desktop = startPlan('docker-desktop', host);
  assert.deepEqual([desktop.file, ...desktop.args, desktop.label], ['/usr/bin/open', '-a', '/Applications/Docker.app', 'open -a Docker']);
  const colima = startPlan('colima', host, { profile: 'work' });
  assert.deepEqual([colima.file, ...colima.args], ['/opt/homebrew/bin/colima', 'start', '--profile', 'work']);
  assert.deepEqual(colima.pathDirs, ['/opt/homebrew/bin']);
  assert.deepEqual(startPlan('colima', host, { profile: 'default' }).args, ['start']);
  const rancher = startPlan('rancher-desktop', host);
  assert.deepEqual(rancher.args, ['-a', '/Applications/Rancher Desktop.app']);
  assert.match(rancher.note, /moby/);
  assert.deepEqual(startPlan('podman', host, { machine: 'podman-machine-default' }).args, ['machine', 'start']);
  assert.deepEqual(startPlan('podman', host, { machine: 'dev' }).args, ['machine', 'start', 'dev']);
  const noMachine = startPlan('podman', host, { noMachine: true });
  assert.equal(noMachine.kind, 'manual');
  assert.deepEqual(noMachine.commands.map((entry) => entry.text), ['podman machine init', 'podman machine start']);
  // Nothing on macOS needs root to start.
  for (const id of ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop']) assert.equal(startPlan(id, host).kind, 'run', id);
  assert.equal(providers.detectedName('colima', { profile: 'work' }), '@colima-work');
  assert.equal(providers.detectedName('podman', { machine: 'podman-machine-default' }), '@podman');

  // Without OrbStack nothing is assumed: OrbStack falls back to its install link and no provider is reported installed.
  const bare = fixtureHost({ home, env: { PATH: '/usr/bin' } });
  const missing = startPlan('orbstack', bare);
  assert.equal(missing.kind, 'manual');
  assert.equal(missing.link, 'https://docs.orbstack.dev/install');
  assert.deepEqual((await providers.discover(bare, fakeTool())).providers.filter((entry) => entry.installed), []);
  // The docker CLI shipped inside a provider is found even when it is not on PATH.
  assert.equal(providers.findDockerCli(fixtureHost({ home, env: { PATH: '/usr/bin' }, files: { [`${home}/.rd/bin/docker`]: 'exec' } })), `${home}/.rd/bin/docker`);
});

test('Windows: Docker Desktop, Rancher Desktop, Podman pipes and WSL 2 distributions', async () => {
  const env = { PATH: 'C:\\Windows\\System32', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local', SystemRoot: 'C:\\Windows' };
  const host = fixtureHost({
    platform: 'win32', home: 'C:\\Users\\dev', env,
    files: {
      'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe': 'file',
      'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe': 'exec',
      '\\\\.\\pipe\\dockerDesktopLinuxEngine': 'file',
      'C:\\Program Files\\RedHat\\Podman\\podman.exe': 'exec',
      'C:\\Windows\\System32\\wsl.exe': 'file',
    },
  });
  // wsl.exe prints UTF-16; read as UTF-8 every character is followed by a NUL.
  const wslText = '  NAME            STATE           VERSION\r\n* Ubuntu-24.04    Running         2\r\n  docker-desktop  Stopped         2\r\n'.split('').join('\u0000');
  const calls = [];
  const discovery = await providers.discover(host, fakeTool({
    'podman.exe machine list': JSON.stringify([{ Name: 'podman-machine-default' }]),
    'podman.exe machine inspect': JSON.stringify([{ Name: 'podman-machine-default', State: 'running', ConnectionInfo: { PodmanPipe: { Path: '\\\\.\\pipe\\podman-machine-default' } } }]),
    'wsl.exe --list --verbose': wslText,
  }, calls));
  const byId = Object.fromEntries(discovery.providers.map((entry) => [entry.id, entry]));
  assert.deepEqual(discovery.providers.map((entry) => entry.id), ['docker-desktop', 'rancher-desktop', 'podman', 'wsl']);
  assert.equal(byId['docker-desktop'].installed, true);
  assert.deepEqual(byId['docker-desktop'].endpoints.map((entry) => [entry.endpoint, entry.present]), [['npipe:////./pipe/dockerDesktopLinuxEngine', true], ['npipe:////./pipe/docker_engine', false]]);
  assert.deepEqual(providers.groupEndpoints(byId['docker-desktop']).map((entry) => entry.endpoint), ['npipe:////./pipe/dockerDesktopLinuxEngine']);
  assert.equal(byId['rancher-desktop'].installed, false);
  assert.equal(byId.podman.endpoints[0].endpoint, 'npipe:////./pipe/podman-machine-default');
  assert.deepEqual(discovery.wsl, [{ name: 'Ubuntu-24.04', default: true, state: 'running', version: 2 }, { name: 'docker-desktop', default: false, state: 'stopped', version: 2 }]);
  assert.ok(calls.length === 3 && calls.every((call) => /machine (list|inspect)|--list --verbose/.test(call)), 'Only read-only list/inspect commands run during detection.');

  const desktop = startPlan('docker-desktop', host);
  assert.equal(desktop.file, 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe');
  assert.equal(desktop.detached, true);
  assert.deepEqual(startPlan('podman', host, {}).args, ['machine', 'start']);
  const wsl = startPlan('wsl', host, { distro: 'Ubuntu-24.04' });
  assert.equal(wsl.kind, 'manual');
  assert.equal(wsl.commands[0].text, 'wsl.exe -d Ubuntu-24.04 -u root -- service docker start');
  assert.equal(wsl.commands[0].privileged, true);
  assert.equal(providers.findDockerCli(host), 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe');

  const rancherOnly = fixtureHost({ platform: 'win32', home: 'C:\\Users\\dev', env, files: { 'C:\\Users\\dev\\AppData\\Local\\Programs\\Rancher Desktop\\Rancher Desktop.exe': 'file' } });
  const rancher = startPlan('rancher-desktop', rancherOnly);
  assert.equal(rancher.file, 'C:\\Users\\dev\\AppData\\Local\\Programs\\Rancher Desktop\\Rancher Desktop.exe');
  assert.equal(rancher.detached, true);
  assert.equal(startPlan('colima', rancherOnly).kind, 'manual');
  assert.deepEqual(providers.installOptions('win32').map((entry) => entry.id), ['docker-desktop', 'rancher-desktop', 'podman', 'wsl']);
});

test('Linux: Docker Engine and Podman, rootful starts are shown as commands and rootless ones run as the user', async () => {
  const host = fixtureHost({
    platform: 'linux', home: '/home/dev', uid: 1000, env: { PATH: '/usr/local/bin:/usr/bin:/bin', XDG_RUNTIME_DIR: '/run/user/1000' },
    files: {
      '/usr/bin/dockerd': 'exec', '/usr/bin/docker': 'exec', '/usr/bin/systemctl': 'exec', '/usr/bin/podman': 'exec',
      '/home/dev/bin/dockerd-rootless.sh': 'exec', '/run/user/1000/podman/podman.sock': 'socket',
      '/usr/lib/systemd/user/docker-desktop.service': 'file',
    },
  });
  const discovery = await providers.discover(host, fakeTool());
  const byId = Object.fromEntries(discovery.providers.map((entry) => [entry.id, entry]));
  assert.deepEqual(discovery.providers.map((entry) => entry.id), ['docker-engine', 'podman', 'docker-desktop', 'rancher-desktop', 'colima']);
  assert.deepEqual(byId['docker-engine'].endpoints.map((entry) => [entry.endpoint, entry.mode, entry.present]), [['unix:///var/run/docker.sock', 'rootful', false], ['unix:///run/user/1000/docker.sock', 'rootless', false]]);
  assert.deepEqual(byId.podman.endpoints.map((entry) => [entry.endpoint, entry.present]), [['unix:///run/user/1000/podman/podman.sock', true]]);
  assert.equal(byId['docker-desktop'].installed, true);

  const rootful = startPlan('docker-engine', host, { mode: 'rootful' });
  assert.equal(rootful.kind, 'manual');
  assert.deepEqual(rootful.commands.map((entry) => [entry.text, entry.privileged]), [['sudo systemctl start docker', true], ['sudo service docker start', true]]);
  assert.deepEqual(startPlan('docker-engine', host, { mode: 'rootless' }), { kind: 'run', file: '/usr/bin/systemctl', args: ['--user', 'start', 'docker'], label: 'systemctl --user start docker', timeoutMs: 120000 });
  assert.deepEqual(startPlan('podman', host, { mode: 'rootless' }).args, ['--user', 'start', 'podman.socket']);
  assert.equal(startPlan('podman', host, { mode: 'rootful' }).commands[0].text, 'sudo systemctl enable --now podman.socket');
  assert.deepEqual(startPlan('docker-desktop', host).args, ['--user', 'start', 'docker-desktop']);
  // No plan VibeForge runs itself ever uses sudo.
  for (const id of providers.ids) {
    for (const target of [{}, { mode: 'rootful' }, { mode: 'rootless' }]) {
      const plan = startPlan(id, host, target);
      if (plan.kind === 'run') assert.ok(!/sudo/.test(`${plan.file} ${plan.args.join(' ')}`), `${id} ${JSON.stringify(target)}`);
    }
  }
  assert.equal(providers.findDockerCli(host), '/usr/bin/docker');
  assert.match(providers.cliGuidance('linux').commands[0].text, /docker-ce-cli/);
  // Without rootless Docker set up, the rootless socket is not offered.
  const plain = fixtureHost({ platform: 'linux', home: '/home/dev', uid: 1000, env: { PATH: '/usr/bin' }, files: { '/usr/bin/dockerd': 'exec' } });
  assert.deepEqual((await providers.discover(plain, fakeTool())).providers[0].endpoints.map((entry) => entry.mode), ['rootful']);
});

test('Install guidance lists every option for the platform with an official link and a memory note', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const options = providers.installOptions(platform);
    assert.ok(options.length >= 4, platform);
    for (const option of options) {
      assert.match(option.link, /^https:\/\/(docs\.orbstack\.dev|docs\.docker\.com|github\.com\/abiosoft|docs\.rancherdesktop\.io|podman\.io|learn\.microsoft\.com)\//, `${platform} ${option.id}`);
      assert.ok(option.memory.length > 20, `${platform} ${option.id}`);
    }
  }
  assert.deepEqual(providers.installOptions('darwin').map((entry) => entry.id), ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop', 'podman']);
  assert.deepEqual(providers.installOptions('linux').map((entry) => entry.id).slice(0, 2), ['docker-engine', 'podman']);
});

/** A workbench on a simulated macOS with Colima installed next to an OrbStack context; the CLI is faked per endpoint. */
function colimaMachine({ running = new Set(), calls = [], spawned = [], spawnImpl, startTimeoutMs } = {}) {
  const home = '/Users/dev';
  const colimaSock = `unix://${home}/.colima/default/docker.sock`;
  const orbSock = `unix://${home}/.orbstack/run/docker.sock`;
  const host = fixtureHost({
    home, env: { PATH: '/usr/bin' },
    files: { '/opt/homebrew/bin/colima': 'exec', '/Applications/OrbStack.app': 'dir', '/usr/local/bin/orb': 'exec', [orbSock.slice(7)]: 'socket', '/var/run/docker.sock': { link: orbSock.slice(7) } },
  });
  const exec = async (args, options = {}) => {
    calls.push({ args, env: options.env ?? {} });
    const joined = args.join(' ');
    if (joined === 'context ls --format {{json .}}') {
      return [
        { Current: false, Name: 'default', DockerEndpoint: 'unix:///var/run/docker.sock' },
        { Current: true, Name: 'orbstack', DockerEndpoint: orbSock },
      ].map((row) => JSON.stringify(row)).join('\n');
    }
    if (args[0] === 'context' && args[1] === 'inspect') return JSON.stringify({ Host: args[2] === 'orbstack' ? orbSock : 'unix:///var/run/docker.sock' });
    if (joined.startsWith('version --format {{json .Client}}')) return JSON.stringify({ Version: '29.1.0' });
    if (args[0] === '--host' && args[2] === 'version') {
      if (running.has(args[1])) return JSON.stringify({ Version: '29.1.0', ApiVersion: '1.51', Os: 'linux', Arch: 'amd64' });
      throw Object.assign(new Error('x'), { code: 1, stderr: `Cannot connect to the Docker daemon at ${args[1]}. Is the docker daemon running?` });
    }
    if (args[0] === '--host' && args[2] === 'image') return '';
    throw Object.assign(new Error('unexpected'), { stderr: `unexpected ${joined}` });
  };
  const spawn = spawnImpl ?? ((file, args, options) => {
    spawned.push({ file, args, options });
    const child = fakeChild();
    setImmediate(() => {
      child.stderr.emit('data', 'INFO[0000] starting colima\nINFO[0010] done\n');
      running.add(colimaSock);
      child.emit('close', 0, null);
    });
    return child;
  });
  const workbench = makeDockerWorkbench({ exec, spawn, executable: () => '/usr/local/bin/docker', host: () => host, tool: fakeTool(), sleep: async () => {}, startTimeoutMs });
  return { workbench, colimaSock, orbSock, calls, spawned, running, home };
}

async function settle(workbench, id) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const status = await workbench.handle({ action: 'start-status', id });
    if (status.state !== 'running') return status;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('The start job did not finish.');
}

test('Workbench targets list contexts with their provider and add detected engines that have no context', async () => {
  const { workbench } = colimaMachine();
  const found = await workbench.handle({ action: 'targets' });
  assert.equal(found.platform, 'darwin');
  assert.deepEqual(found.contexts.map((entry) => [entry.name, entry.provider, entry.current]), [['default', 'orbstack', false], ['orbstack', 'orbstack', true]]);
  // OrbStack is covered by its context; Colima has never been started, so it has no context yet and is offered as @colima.
  assert.deepEqual(found.detected.map((entry) => [entry.name, entry.provider, entry.present, entry.endpoint]), [['@colima', 'colima', false, 'unix:///Users/dev/.colima/default/docker.sock']]);
  assert.ok(!JSON.stringify(found).includes('endpointRaw'));
  assert.equal(found.providers.find((entry) => entry.id === 'colima').start.label, 'colima start');
  assert.equal(found.providers.find((entry) => entry.id === 'orbstack').running, true);
  assert.equal(found.providers.find((entry) => entry.id === 'podman').installed, false);
  assert.ok(found.install.length >= 4);
});

test('A non-OrbStack engine is selectable, reports stopped with its own start command, starts with progress and is then used per call', async () => {
  const { workbench, colimaSock, calls, spawned } = colimaMachine();
  const stopped = await workbench.handle({ action: 'readiness', context: '@colima' });
  assert.equal(stopped.state, 'engine-stopped');
  assert.equal(stopped.providerLabel, 'Colima');
  assert.equal(stopped.source, 'detected');
  assert.equal(stopped.startSupported, true);
  assert.deepEqual(stopped.start, { kind: 'run', label: 'colima start', launchesApp: false, note: null });
  assert.ok(stopped.guidance.alternatives.some((entry) => entry.name === 'orbstack'), 'The card offers the other engines.');
  assert.ok(!stopped.guidance.alternatives.some((entry) => entry.name === '@colima'));

  const job = await workbench.handle({ action: 'start-engine', context: '@colima' });
  assert.equal(job.state, 'running');
  assert.equal(job.command, 'colima start');
  const again = await workbench.handle({ action: 'start-engine', context: '@colima' });
  assert.equal(again.id, job.id, 'A second click joins the running start instead of launching twice.');
  const done = await settle(workbench, job.id);
  assert.equal(done.state, 'ready');
  assert.ok(done.lines.includes('INFO[0000] starting colima'));
  assert.equal(spawned.length, 1);
  assert.deepEqual([spawned[0].file, ...spawned[0].args], ['/opt/homebrew/bin/colima', 'start']);
  assert.ok(spawned[0].options.env.PATH.split(':').includes('/opt/homebrew/bin'), 'colima finds limactl and docker next to it.');
  assert.equal(spawned[0].options.env.DOCKER_HOST, undefined);
  assert.equal(spawned[0].options.detached, false);

  assert.equal((await workbench.handle({ action: 'readiness', context: '@colima' })).state, 'ready');
  await workbench.handle({ action: 'images', context: '@colima' });
  const imageCall = calls.find((call) => call.args.includes('image'));
  assert.deepEqual(imageCall.args.slice(0, 2), ['--host', colimaSock]);
  // VibeForge never switches, creates or removes the user's Docker contexts.
  assert.ok(!calls.some((call) => call.args[0] === 'context' && ['use', 'create', 'rm', 'update'].includes(call.args[1])));
  await assert.rejects(workbench.handle({ action: 'images', context: '@not-there' }), /no longer detected/);
  await assert.rejects(workbench.handle({ action: 'start-status', id: 999 }), /no longer tracked/);
});

test('Engine start can be cancelled, times out and reports a failing start command with its output', async () => {
  const killed = [];
  const hanging = colimaMachine({
    spawnImpl: () => {
      const child = fakeChild();
      child.kill = () => { killed.push(true); setImmediate(() => child.emit('close', null, 'SIGTERM')); };
      return child;
    },
  });
  const job = await hanging.workbench.handle({ action: 'start-engine', context: '@colima' });
  await hanging.workbench.handle({ action: 'start-cancel', id: job.id });
  assert.equal(killed.length, 1);
  const cancelled = await settle(hanging.workbench, job.id);
  assert.equal(cancelled.state, 'cancelled');
  assert.match(cancelled.message, /Cancelled colima start/);

  const failing = colimaMachine({
    spawnImpl: () => {
      const child = fakeChild();
      setImmediate(() => { child.stderr.emit('data', 'FATA[0001] error starting vm: insufficient memory\n'); child.emit('close', 1, null); });
      return child;
    },
  });
  const failed = await settle(failing.workbench, (await failing.workbench.handle({ action: 'start-engine', context: '@colima' })).id);
  assert.equal(failed.state, 'failed');
  assert.match(failed.message, /colima start exited with code 1/);
  assert.ok(failed.lines.some((line) => /insufficient memory/.test(line)));

  // The command succeeds but the engine never answers: the job ends as a timeout instead of waiting forever.
  const slow = colimaMachine({
    startTimeoutMs: 40,
    spawnImpl: () => {
      const child = fakeChild();
      setImmediate(() => child.emit('close', 0, null));
      return child;
    },
  });
  const timedOut = await settle(slow.workbench, (await slow.workbench.handle({ action: 'start-engine', context: '@colima' })).id);
  assert.equal(timedOut.state, 'timeout');
  assert.match(timedOut.message, /did not become ready/);

  // An app launch (open -a) cannot be undone by VibeForge: cancelling while waiting only stops waiting and says so.
  const app = colimaMachine({ spawnImpl: () => { const child = fakeChild(); setImmediate(() => child.emit('close', 0, null)); return child; } });
  const appBench = makeDockerWorkbench({
    exec: async (args) => {
      if (args[0] === 'context') return JSON.stringify({ Host: app.orbSock });
      if (args.includes('{{json .Client}}')) return JSON.stringify({ Version: '29' });
      throw Object.assign(new Error('x'), { code: 1, stderr: 'Cannot connect to the Docker daemon' });
    },
    spawn: () => { const child = fakeChild(); setImmediate(() => child.emit('close', 0, null)); return child; },
    starter: () => ({ kind: 'run', file: '/usr/bin/open', args: ['-a', 'OrbStack'], label: 'open -a OrbStack', launchesApp: true }),
    host: () => fixtureHost(), tool: fakeTool(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
  });
  const launch = await appBench.handle({ action: 'start-engine', context: 'orbstack' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await appBench.handle({ action: 'start-cancel', id: launch.id });
  const waited = await settle(appBench, launch.id);
  assert.equal(waited.state, 'cancelled');
  assert.match(waited.message, /may still be starting/);
});

test('A start that needs root is refused with the command to run, and readiness explains it', async () => {
  const host = fixtureHost({ platform: 'linux', home: '/home/dev', uid: 1000, env: { PATH: '/usr/bin' }, files: { '/usr/bin/dockerd': 'exec', '/usr/bin/systemctl': 'exec' } });
  const spawned = [];
  const workbench = makeDockerWorkbench({
    host: () => host, tool: fakeTool(), executable: () => '/usr/bin/docker', sleep: async () => {},
    spawn: (...args) => { spawned.push(args); throw new Error('must not spawn'); },
    exec: async (args) => {
      if (args.join(' ') === 'context ls --format {{json .}}') return JSON.stringify({ Current: true, Name: 'default', DockerEndpoint: 'unix:///var/run/docker.sock' });
      if (args[0] === 'context') return JSON.stringify({ Host: 'unix:///var/run/docker.sock' });
      if (args.includes('{{json .Client}}')) return JSON.stringify({ Version: '28.5.0' });
      throw Object.assign(new Error('x'), { code: 1, stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?' });
    },
  });
  const state = await workbench.handle({ action: 'readiness', context: 'default' });
  assert.equal(state.state, 'engine-stopped');
  assert.equal(state.provider, 'docker-engine');
  assert.equal(state.startSupported, false);
  assert.equal(state.start.kind, 'manual');
  assert.equal(state.start.commands[0].text, 'sudo systemctl start docker');
  assert.deepEqual(state.guidance.alternatives, [], 'No rootless socket is invented when rootless Docker is not set up.');
  await assert.rejects(workbench.handle({ action: 'start-engine', context: 'default' }), (error) => error.state === 'manual-start' && /administrator rights/.test(error.message));
  assert.equal(spawned.length, 0);
});

test('Readiness without a CLI or without any engine returns install guidance instead of a dead end', async () => {
  const host = fixtureHost({ home: '/Users/dev', env: { PATH: '/usr/bin' }, files: { '/opt/podman/bin/podman': 'exec' } });
  const missing = makeDockerWorkbench({
    host: () => host, tool: fakeTool({ 'podman machine list': '[]' }), executable: () => 'docker',
    exec: async () => { throw Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }); },
  });
  const noCli = await missing.handle({ action: 'readiness', context: '' });
  assert.equal(noCli.state, 'cli-missing');
  assert.deepEqual(noCli.guidance.installed.map((entry) => entry.id), ['podman']);
  assert.equal(noCli.guidance.installed[0].start.kind, 'manual', 'No Podman machine exists yet, so init is shown as a command.');
  assert.match(noCli.guidance.cliInstall.commands[0].text, /brew install docker/);
  assert.deepEqual(noCli.guidance.install.map((entry) => entry.id), ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop', 'podman']);
  const found = await missing.handle({ action: 'targets' });
  assert.equal(found.cli, null);
  assert.deepEqual(found.detected.map((entry) => entry.name), ['@podman']);

  const empty = makeDockerWorkbench({
    host: () => fixtureHost({ platform: 'linux', home: '/home/dev', env: { PATH: '/usr/bin' } }), tool: fakeTool(), executable: () => '/usr/bin/docker',
    exec: async (args) => (args[0] === 'context' ? '' : JSON.stringify({ Version: '28.5.0' })),
  });
  const none = await empty.handle({ action: 'readiness', context: '' });
  assert.equal(none.state, 'no-engine');
  assert.deepEqual(none.guidance.install.map((entry) => entry.id), ['docker-engine', 'podman', 'docker-desktop', 'rancher-desktop', 'colima']);
  assert.deepEqual(none.guidance.installed, []);
});

test('Compose discovery follows file precedence, reports ignored and override files, and scans direct subfolders', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-compose-test-'));
  try {
    fs.writeFileSync(path.join(root, 'docker-compose.yml'), 'services: {}\n');
    fs.writeFileSync(path.join(root, 'compose.yaml'), 'services: {}\n');
    fs.writeFileSync(path.join(root, 'compose.override.yaml'), 'services: {}\n');
    fs.mkdirSync(path.join(root, 'api'));
    fs.writeFileSync(path.join(root, 'api', 'docker-compose.yaml'), 'services: {}\n');
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'compose.yaml'), 'services: {}\n');
    const found = discoverCompose(root);
    assert.deepEqual(found.map((entry) => path.relative(root, entry.file)), ['compose.yaml', path.join('api', 'docker-compose.yaml')]);
    assert.deepEqual(found[0].ignored, ['docker-compose.yml']);
    assert.deepEqual(found[0].overrides, [path.join(root, 'compose.override.yaml')]);
    assert.throws(() => discoverCompose('relative/path'), /Choose a folder/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Compose config summary lists services, ports and profiles without environment values', () => {
  const summary = summariseConfig({
    name: 'vibeforge-test-stack',
    services: {
      web: { image: 'nginx:alpine', ports: [{ host_ip: '127.0.0.1', published: '18081', target: 80, protocol: 'tcp' }], depends_on: { db: {} } },
      db: { image: 'postgres:16-alpine', environment: { POSTGRES_PASSWORD: 'local-test-only' } },
      adminer: { image: 'adminer', profiles: ['tools'] },
    },
    volumes: { data: {} }, networks: { default: {} },
  });
  assert.equal(summary.name, 'vibeforge-test-stack');
  assert.deepEqual(summary.services[0].ports, ['127.0.0.1:18081:80/tcp']);
  assert.deepEqual(summary.services[0].dependsOn, ['db']);
  assert.deepEqual(summary.services[1].environmentKeys, ['POSTGRES_PASSWORD']);
  assert.deepEqual(summary.profiles, ['tools']);
  assert.doesNotMatch(JSON.stringify(summary), /local-test-only/);
});

test('Compose commands target the chosen file through a per-process DOCKER_HOST and report invalid YAML', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-compose-cmd-'));
  const file = path.join(root, 'compose.yaml');
  fs.writeFileSync(file, 'services: {}\n');
  const calls = [];
  try {
    const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
      exec: fakeCli({
        'config --format json': Object.assign(new Error('x'), { code: 15, stderr: 'yaml: line 3: mapping values are not allowed in this context' }),
        ' down ': 'removed\n',
      }, calls),
    });
    const config = await workbench.handle({ action: 'compose-config', context: 'default', file });
    assert.deepEqual(config, { valid: false, error: 'yaml: line 3: mapping values are not allowed in this context' });
    await workbench.handle({ action: 'compose', context: 'default', file, project: 'vibeforge-test-stack', op: 'down', volumes: true, profiles: ['tools'] });
    const down = calls.find((call) => call.args.includes('down'));
    assert.deepEqual(down.args, ['compose', '-f', file, '--project-directory', root, '-p', 'vibeforge-test-stack', '--profile', '*', 'down', '--remove-orphans', '--volumes']);
    assert.equal(down.env.DOCKER_HOST, endpoint);
    await assert.rejects(workbench.handle({ action: 'compose', context: 'default', file: path.join(root, 'missing.yaml'), op: 'down' }), /no longer exists/);
    await assert.rejects(workbench.handle({ action: 'compose', context: 'default', file, project: 'Bad Name', op: 'down' }), /Invalid Compose project/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Docker streams batch output, report exit, and stop on request', async () => {
  const children = [];
  const workbench = makeDockerWorkbench({ host: () => fixtureHost(), tool: fakeTool(),
    exec: fakeCli({}),
    spawn: (file, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.args = args;
      child.kill = () => setImmediate(() => child.emit('close', null, 'SIGTERM'));
      children.push(child);
      return child;
    },
  });
  const events = [];
  const { id } = await workbench.startStream({ kind: 'logs', context: 'default', id: 'web', tail: 50 }, (event) => events.push(event));
  assert.deepEqual(children[0].args, ['--host', endpoint, 'container', 'logs', '--timestamps', '--tail', '50', '--follow', 'web']);
  children[0].stdout.emit('data', 'one\n\u001b[2Jtwo\n');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(events, [{ id, type: 'data', text: 'one\ntwo\n' }]);
  assert.deepEqual(workbench.stopStream(id), { stopped: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events.at(-1), { id, type: 'exit', code: null, stopped: true, error: null });
  await assert.rejects(workbench.startStream({ kind: 'pull', context: 'default', ref: '--all-tags' }, () => {}), /valid image reference/);
  await assert.rejects(workbench.startStream({ kind: 'shell', context: 'default' }, () => {}), /Unknown stream/);
});

test('Docker JSON output parser accepts arrays and JSON lines', () => {
  assert.deepEqual(parseJsonLines('[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(parseJsonLines('{"a":1}\n{"a":2}\n'), [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(parseJsonLines(''), []);
  assert.throws(() => parseJsonLines('not json'), /unreadable/);
});
