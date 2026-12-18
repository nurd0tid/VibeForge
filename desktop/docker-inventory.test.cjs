const assert = require('node:assert/strict');
const { test } = require('node:test');
const { makeInventory } = require('./docker-inventory.cjs');

const endpoint = 'unix:///tmp/vibeforge-inventory-test.sock';
const id = '123456abcdef';

test('Docker inventory reads contexts and sends only fixed operations to a verified local endpoint', async () => {
  const calls = [];
  const inventory = makeInventory(async (args) => {
    calls.push(args);
    if (args[1] === 'ls') {
      return [
        { Name: 'default', Current: true, DockerEndpoint: endpoint },
        { Name: 'remote', Current: false, DockerEndpoint: 'ssh://example.test' },
        { Name: '--unsafe', DockerEndpoint: endpoint },
      ].map((entry) => JSON.stringify(entry)).join('\n');
    }
    if (args[0] === 'context') return JSON.stringify({ Host: endpoint });
    return JSON.stringify({ ID: id, Names: 'example', Image: 'alpine', State: 'running', Status: 'Up', Ports: '', ComposeProject: 'hello-world', ComposeService: 'web' });
  });

  assert.deepEqual(await inventory.contexts(), [
    { name: 'default', current: true, transport: 'local' },
    { name: 'remote', current: false, transport: 'ssh' },
  ]);
  assert.deepEqual(await inventory.containers('default'), [
    { id, name: 'example', image: 'alpine', state: 'running', status: 'Up', ports: '', compose: { project: 'hello-world', service: 'web' } },
  ]);
  assert.deepEqual(calls.slice(0, 2), [
    ['context', 'ls', '--format', '{{json .}}'],
    ['context', 'inspect', 'default', '--format', '{{json .Endpoints.docker}}'],
  ]);
  assert.deepEqual(calls[2].slice(0, -1), ['--host', endpoint, 'container', 'ls', '--all', '--no-trunc', '--format']);
  assert.match(calls[2].at(-1), /\.Label "com\.docker\.compose\.project"/);
  assert.match(calls[2].at(-1), /\.Label "com\.docker\.compose\.service"/);
  assert.doesNotMatch(calls[2].at(-1), /\.Labels\b|\{\{json \.\}\}/);
});

test('Compose identity accepts only project and service labels shaped like Compose names', async () => {
  const inventory = makeInventory(async (args) => {
    if (args[0] === 'context') return JSON.stringify({ Host: endpoint });
    return [
      { ID: id, ComposeProject: 'project_2', ComposeService: 'web.v2' },
      { ID: '123456abcdef01', ComposeProject: 'project_2', ComposeService: 'malformed service' },
      { ID: '123456abcdef02', ComposeProject: '../private', ComposeService: 'web' },
      { ID: '123456abcdef03' },
    ].map((row) => JSON.stringify(row)).join('\n');
  });
  const rows = await inventory.containers('default');
  assert.deepEqual(rows.map(({ compose }) => compose), [
    { project: 'project_2', service: 'web.v2' }, { project: 'project_2', service: null }, null, null,
  ]);
});

test('Docker inventory blocks remote endpoints and argument injection before contacting an engine', async () => {
  const calls = [];
  const inventory = makeInventory(async (args) => {
    calls.push(args);
    return JSON.stringify({ Host: 'tcp://example.test:2375' });
  });

  await assert.rejects(inventory.containers('--host'), /valid Docker context/);
  await assert.rejects(inventory.inspect('remote', '-credential'), /valid container/);
  await assert.rejects(inventory.inspect('remote', id), /Unix sockets and Windows named pipes/);
  assert.deepEqual(calls, [
    ['context', 'inspect', 'remote', '--format', '{{json .Endpoints.docker}}'],
  ]);
});

test('Docker inspector redacts process environment, mount sources and labels', async () => {
  const inventory = makeInventory(async (args) => {
    if (args[0] === 'context') return JSON.stringify({ Host: endpoint });
    return JSON.stringify([{
      Id: id + '0'.repeat(52), Name: '/example', RestartCount: 2,
      Config: {
        Image: 'alpine', Env: ['PASSWORD=fake-secret'],
        Labels: { 'com.docker.compose.project': 'example', 'com.docker.compose.service': 'web', token: 'fake-token' },
        ExposedPorts: { '80/tcp': {}, '53/udp': {}, '0/tcp': {} },
      },
      HostConfig: {
        PortBindings: {
          '80/tcp': [{ HostIp: '', HostPort: '' }],
          '443/tcp': [{ HostIp: '127.0.0.1', HostPort: '8443' }],
        },
      },
      State: { Status: 'running', Health: { Status: 'healthy', Log: ['fake-secret'] } },
      Mounts: [{ Type: 'bind', Source: '/private/source', Destination: '/work', RW: false }],
      NetworkSettings: {
        Networks: { bridge: { IPAddress: '192.0.2.3' } },
        Ports: {
          '80/tcp': [{ HostIp: '127.0.0.1', HostPort: '8080' }, { HostIp: '::', HostPort: '8080' }],
          '53/udp': null,
          '9090/tcp': [{ HostIp: '', HostPort: '19090' }, { HostIp: 'private-host', HostPort: '10000' }],
          '65536/tcp': [{ HostIp: '0.0.0.0', HostPort: '70000' }],
        },
      },
    }]);
  });
  const details = await inventory.inspect('default', id);
  assert.deepEqual(details.mounts, [{ type: 'bind', destination: '/work', writable: false }]);
  assert.deepEqual(details.networks, ['bridge']);
  assert.equal(details.health, 'healthy');
  assert.equal(details.restarts, 2);
  assert.deepEqual(details.compose, { project: 'example', service: 'web' });
  assert.deepEqual(details.ports, [
    { containerPort: 53, protocol: 'udp', hosts: [], configuredHosts: [] },
    {
      containerPort: 80, protocol: 'tcp', hosts: [{ address: '127.0.0.1', port: 8080 }, { address: '::', port: 8080 }],
      configuredHosts: [{ address: '', port: null }],
    },
    { containerPort: 443, protocol: 'tcp', hosts: [], configuredHosts: [{ address: '127.0.0.1', port: 8443 }] },
    { containerPort: 9090, protocol: 'tcp', hosts: [{ address: '', port: 19090 }], configuredHosts: [] },
  ]);
  assert.doesNotMatch(JSON.stringify(details), /fake-secret|fake-token|private\/source|192\.0\.2\.3|private-host/);
});

test('Docker inspector distinguishes host networking and automatically configured ports', async () => {
  const inventory = makeInventory(async (args) => {
    if (args[0] === 'context') return JSON.stringify({ Host: endpoint });
    return JSON.stringify([{
      Id: id + '0'.repeat(52),
      Config: { ExposedPorts: { '53/udp': {} } },
      HostConfig: { NetworkMode: 'host', PublishAllPorts: true },
      NetworkSettings: { Ports: {} },
    }]);
  });
  const details = await inventory.inspect('default', id);
  assert.equal(details.usesHostNetwork, true);
  assert.deepEqual(details.ports, [
    { containerPort: 53, protocol: 'udp', hosts: [], configuredHosts: [{ address: '', port: null }] },
  ]);
});

test('an invalid Docker reply does not expose raw CLI output in an error', async () => {
  const inventory = makeInventory(async () => 'fake-secret');
  await assert.rejects(inventory.contexts(), { message: 'Docker returned an unreadable response.' });
});

test('Docker inventory resolves an engine the workbench detected without a context and never inspects a context for it', async () => {
  const calls = [];
  const colima = 'unix:///Users/dev/.colima/default/docker.sock';
  const inventory = makeInventory(async (args) => {
    calls.push(args);
    return JSON.stringify({ ID: id, Names: 'web', Image: 'nginx', State: 'running', Status: 'Up', Ports: '' });
  }, async (name) => (name === '@colima' ? { endpoint: colima, provider: 'colima' } : null));
  assert.equal((await inventory.containers('@colima'))[0].name, 'web');
  assert.deepEqual(calls[0].slice(0, 2), ['--host', colima]);
  assert.ok(!calls.some((args) => args[0] === 'context'));
  await assert.rejects(inventory.containers('@podman'), /no longer detected/);
  await assert.rejects(inventory.containers('@BAD NAME'), /valid Docker context/);
});
