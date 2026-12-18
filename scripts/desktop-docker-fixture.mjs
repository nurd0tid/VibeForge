import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import dockerInventory from '../desktop/docker-inventory.cjs';

const directory = mkdtempSync('/tmp/vf-docker-');
const config = join(directory, 'cli');
const id = 'a1b2c3d4e5f6' + '0'.repeat(52);
const created = '2026-12-13T00:00:00Z';
const args = process.argv.slice(2);
const check = args.includes('--check');
const existing = args.find((argument) => argument !== '--check');
const container = {
  Id: id,
  Names: ['/vibeforge-inventory-fixture'],
  Image: 'fixture/alpine:local',
  State: 'running',
  Status: 'Up 2 minutes (healthy)',
  Ports: [{ IP: '127.0.0.1', PrivatePort: 80, PublicPort: 18080, Type: 'tcp' }],
  Labels: {
    'com.docker.compose.project': 'web-stack',
    'com.docker.compose.service': 'web',
    'app.private': 'synthetic-private-label',
  },
};
const appContainers = [
  container,
  {
    Id: 'aaaabbbbcccc' + '1'.repeat(52),
    Names: ['/web-stack-db-1'],
    Image: 'fixture/postgres:local',
    State: 'exited',
    Status: 'Exited (0) 10 seconds ago',
    Ports: [],
    Labels: { 'com.docker.compose.project': 'web-stack', 'com.docker.compose.service': 'db' },
  },
  {
    Id: '111122223333' + '2'.repeat(52),
    Names: ['/worker-stack-queue-1'],
    Image: 'fixture/queue:local',
    State: 'paused',
    Status: 'Up 1 minute (Paused)',
    Ports: [],
    Labels: { 'com.docker.compose.project': 'worker-stack', 'com.docker.compose.service': 'queue' },
  },
  {
    Id: '444455556666' + '3'.repeat(52),
    Names: ['/diagnostic-standalone'],
    Image: 'fixture/alpine:local',
    State: 'running',
    Status: 'Up 30 seconds',
    Ports: [],
    Labels: {},
  },
];

mkdirSync(config, { mode: 0o700 });

function engine(rows, deny = false) {
  return createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const route = pathname.replace(/^\/v\d+\.\d+\//, '/');
    response.setHeader('Api-Version', '1.47');
    response.setHeader('Ostype', 'linux');
    if ((request.method === 'HEAD' || request.method === 'GET') && route === '/_ping') {
      response.end('OK');
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'GET' && route === '/containers/json') {
      if (deny) response.writeHead(403).end(JSON.stringify({ message: 'permission denied' }));
      else response.end(JSON.stringify(rows));
      return;
    }
    const requestedId = /^\/containers\/([a-f\d]{12,64})\/json$/.exec(route)?.[1];
    const found = requestedId && rows.find((row) => row.Id.startsWith(requestedId));
    if (request.method === 'GET' && found) {
      const database = found === appContainers[1];
      response.end(JSON.stringify({
        Id: found.Id, Name: found.Names[0], Created: created, RestartCount: 2,
        Config: {
          Image: found.Image, Env: ['FIXTURE_PASSWORD=private-fixture-value'],
          Labels: found.Labels, ExposedPorts: database ? { '5432/tcp': {} } : { '80/tcp': {}, '53/udp': {} },
        },
        HostConfig: { PortBindings: database ? { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '15432' }] } : {} },
        State: { Status: found.State, StartedAt: created, Health: { Status: found === container ? 'healthy' : 'none' } },
        Mounts: [{ Type: 'bind', Destination: '/data', Source: '/private-fixture-source', RW: false }],
        NetworkSettings: {
          Networks: { bridge: { IPAddress: '192.0.2.1' } },
          Ports: found.Ports.length ? { '80/tcp': [{ HostIp: '127.0.0.1', HostPort: '18080' }], '53/udp': null } : {},
        },
      }));
      return;
    }
    response.writeHead(404).end(JSON.stringify({ message: 'The fixture only supports inventory' }));
  });
}

const preview = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=UTF-8');
  response.end(`<!doctype html><html lang="en"><title>VibeForge Preview Fixture</title>
    <h1>VibeForge Preview Fixture</h1><p id="result">Checking preview...</p>
    <script>document.getElementById('result').textContent =
      window.vibeforgeDesktop || typeof require !== 'undefined'
        ? 'Preview has privileged globals' : 'Preview is isolated';</script>`);
});

process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));

function context(args) {
  return execFileSync('docker', ['--config', config, 'context', ...args], { encoding: 'utf8' });
}

async function fixture(name, server) {
  const socket = join(directory, `${name}.sock`);
  if (server) await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socket, resolve);
  });
  context(['create', name, '--docker', `host=unix://${socket}`]);
}

const globalContext = () => execFileSync('docker', ['context', 'show'], { encoding: 'utf8' }).trim();
const initialContext = globalContext();
await fixture('inventory-fixture', engine(appContainers));
await fixture('isolated-fixture', engine([{
  ...container, Names: ['/other-engine-container'], Labels: { 'com.docker.compose.project': 'other-engine' },
}]));
await fixture('empty-fixture', engine([]));
await fixture('paged-fixture', engine(Array.from({ length: 150 }, (_, index) => ({
  ...container,
  Id: index.toString(16).padStart(12, '0') + 'f'.repeat(52),
  Names: [`/page-fixture-${index + 1}`],
  Labels: { 'com.docker.compose.project': 'large-stack', 'com.docker.compose.service': 'web' },
}))));
await fixture('denied-fixture', engine([], true));
await fixture('offline-fixture');
if (existing) {
  const endpoint = execFileSync('docker', ['context', 'inspect', existing, '--format', '{{.Endpoints.docker.Host}}'], { encoding: 'utf8' }).trim();
  if (!endpoint.startsWith('unix://')) throw new Error('The optional existing context must use a Unix socket.');
  context(['create', existing, '--docker', `host=${endpoint}`]);
}
context(['use', 'inventory-fixture']);
assert.equal(globalContext(), initialContext);

if (check) {
  process.env.DOCKER_CONFIG = config;
  const inventory = dockerInventory.makeInventory();
  const rows = await inventory.containers('inventory-fixture');
  assert.deepEqual(rows.map(({ state, compose }) => [state, compose?.project, compose?.service]), [
    ['running', 'web-stack', 'web'], ['exited', 'web-stack', 'db'],
    ['paused', 'worker-stack', 'queue'], ['running', undefined, undefined],
  ]);
  assert.equal(rows[0].id, id);
  assert.match(rows[0].status, /healthy/);
  const otherRows = await inventory.containers('isolated-fixture');
  assert.equal(otherRows[0].id, id);
  assert.equal(otherRows[0].name, 'other-engine-container');
  assert.equal(otherRows[0].compose.project, 'other-engine');
  assert.equal((await inventory.inspect('isolated-fixture', id)).compose.project, 'other-engine');
  assert.deepEqual(await inventory.containers('empty-fixture'), []);
  const pagedRows = await inventory.containers('paged-fixture');
  assert.equal(pagedRows.length, 150);
  assert.equal(new Set(pagedRows.map(({ id }) => id)).size, 150);
  assert.ok(pagedRows.every(({ compose }) => compose?.project === 'large-stack'));
  await assert.rejects(inventory.containers('denied-fixture'), /cannot access/);
  await assert.rejects(inventory.containers('offline-fixture'), /offline/);
  const inspected = await inventory.inspect('inventory-fixture', id);
  assert.deepEqual(inspected.ports, [
    { containerPort: 53, protocol: 'udp', hosts: [], configuredHosts: [] },
    { containerPort: 80, protocol: 'tcp', hosts: [{ address: '127.0.0.1', port: 18080 }], configuredHosts: [] },
  ]);
  assert.equal(inspected.health, 'healthy');
  const stopped = await inventory.inspect('inventory-fixture', appContainers[1].Id);
  assert.deepEqual(stopped.ports, [
    { containerPort: 5432, protocol: 'tcp', hosts: [], configuredHosts: [{ address: '127.0.0.1', port: 15432 }] },
  ]);
  assert.doesNotMatch(JSON.stringify([rows, inspected]), /synthetic-private-label|private-fixture-value|private-fixture-source/);
  console.log('Docker CLI protocol fixture passed Compose identity, mixed states, context isolation with overlapping IDs, a 150-container list, empty, permissions, disconnect, bindings, and redaction.');
  process.exit(0);
} else {
  preview.listen(0, '127.0.0.1', () => {
    console.log(JSON.stringify({ dockerConfig: config, previewUrl: `http://127.0.0.1:${preview.address().port}` }));
  });
}
