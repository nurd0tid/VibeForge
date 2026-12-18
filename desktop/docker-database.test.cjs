// XWB-0002 detection rules for "Open in Database" (pure; the Docker E2E covers the inspect round trip).
const test = require('node:test');
const assert = require('node:assert/strict');
const { databaseCandidate } = require('./docker-database.cjs');

const local = 'unix:///var/run/docker.sock';
const container = (image, env, ports, extra = {}) => ({
  Id: 'a'.repeat(64), Name: '/db', State: { Running: true, Status: 'running' },
  Config: { Image: image, Env: env, Labels: extra.labels ?? {} }, HostConfig: { NetworkMode: extra.network ?? 'bridge' },
  NetworkSettings: { Ports: ports },
});

test('PostgreSQL: user, password and database from the official image environment; 0.0.0.0 maps to 127.0.0.1', () => {
  const found = databaseCandidate(container('postgres:16', ['POSTGRES_USER=app', 'POSTGRES_PASSWORD=s3cret', 'POSTGRES_DB=shop', 'PATH=/usr/bin'],
    { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '55432' }, { HostIp: '::', HostPort: '55432' }] }, { labels: { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': 'db' } }), local);
  assert.deepEqual({ ...found, container: undefined }, {
    engine: 'postgres', host: '127.0.0.1', port: 55432, username: 'app', database: 'shop', password: 's3cret', passwordSource: 'POSTGRES_PASSWORD', passwordKnown: true,
    container: undefined, compose: { project: 'shop', service: 'db' }, suggestedName: 'shop · db',
  });
  const defaults = databaseCandidate(container('docker.io/library/postgres@sha256:abc', ['POSTGRES_PASSWORD=x'], { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '5432' }] }), local);
  assert.deepEqual([defaults.username, defaults.database], ['postgres', 'postgres']);
});

test('MySQL and MariaDB: app user when both are set, otherwise root; allow-empty and secret files are explained', () => {
  const app = databaseCandidate(container('mysql:8.4', ['MYSQL_ROOT_PASSWORD=root', 'MYSQL_USER=app', 'MYSQL_PASSWORD=pw', 'MYSQL_DATABASE=shop'], { '3306/tcp': [{ HostIp: '127.0.0.1', HostPort: '33060' }] }), local);
  assert.deepEqual([app.engine, app.username, app.password, app.database, app.port], ['mysql', 'app', 'pw', 'shop', 33060]);
  const root = databaseCandidate(container('mariadb:11', ['MARIADB_ROOT_PASSWORD=r'], { '3306/tcp': [{ HostIp: '', HostPort: '3307' }] }), local);
  assert.deepEqual([root.username, root.password, root.passwordSource, root.database], ['root', 'r', 'MARIADB_ROOT_PASSWORD', '']);
  const empty = databaseCandidate(container('mysql:8', ['MYSQL_ALLOW_EMPTY_PASSWORD=yes'], { '3306/tcp': [{ HostIp: '127.0.0.1', HostPort: '3306' }] }), local);
  assert.deepEqual([empty.password, empty.passwordKnown], ['', true]);
  const file = databaseCandidate(container('mysql:8', ['MYSQL_ROOT_PASSWORD_FILE=/run/secrets/db'], { '3306/tcp': [{ HostIp: '127.0.0.1', HostPort: '3306' }] }), local);
  assert.equal(file.passwordKnown, false);
  assert.match(file.passwordSource, /MYSQL_ROOT_PASSWORD_FILE.*enter the password/);
});

test('refuses non-databases, unpublished or stopped servers, and remote SSH engines with a next step', () => {
  assert.throws(() => databaseCandidate(container('nginx:1', [], { '80/tcp': [{ HostIp: '0.0.0.0', HostPort: '8080' }] }), local), /does not look like a PostgreSQL or MySQL/);
  assert.throws(() => databaseCandidate(container('postgres:16', ['POSTGRES_PASSWORD=x'], { '5432/tcp': null }), local), /does not publish port 5432.*-p 127\.0\.0\.1:5432:5432/);
  assert.throws(() => databaseCandidate(container('postgres:16', [], {}, { network: 'host' }), local), /host network/);
  const stopped = container('postgres:16', [], { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] });
  stopped.State = { Running: false, Status: 'exited' };
  assert.throws(() => databaseCandidate(stopped, local), /Start db first; it is exited/);
  assert.throws(() => databaseCandidate(container('postgres:16', [], { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] }), 'ssh://deploy@example.test'), /remote Docker host over SSH.*VPS profile as an SSH tunnel/);
  const tcp = databaseCandidate(container('postgres:16', [], { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] }), 'tcp://10.0.0.5:2376');
  assert.equal(tcp.host, '10.0.0.5');
  // An unknown image is still detected from its environment.
  assert.equal(databaseCandidate(container('registry.example.test/team/db:1', ['POSTGRES_PASSWORD=x'], { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '5432' }] }), local).engine, 'postgres');
});
