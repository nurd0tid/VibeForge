// Docker Workbench operations through the real `docker` CLI against a FAKE Engine API server
// (scripts/docker-engine-fixture.mjs). The fixture's context lives in a throwaway DOCKER_CONFIG; the user's Docker
// context, engine (OrbStack stays stopped), containers, volumes, images and credentials are never touched.
// Live-engine behavior (BuildKit builds, real registries, real filesystems) is a separate, open verification.
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { makeDockerWorkbench } = require('./docker-workbench.cjs');
const { createTar, readTar } = require('./docker-tar.cjs');
const { parseLs } = require('./docker-files.cjs');

const hasCli = spawnSync('docker', ['--version'], { encoding: 'utf8' }).status === 0;
const live = { skip: hasCli ? false : 'Docker CLI is not installed' };
let fixture;
let workbench;
let work;
const saved = {};
const sha = (data) => createHash('sha256').update(data).digest('hex');
const call = (request) => workbench.handle({ context: fixture.context, ...request });

function stream(request) {
  return new Promise((resolve, reject) => {
    let text = '';
    workbench.startStream({ context: fixture.context, ...request }, (event) => {
      if (event.type === 'data') text += event.text;
      else resolve({ text, code: event.code, error: event.error });
    }).catch(reject);
  });
}

async function finish(job) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const view = await call({ action: 'job-status', id: job.id });
    if (view.state !== 'running') return view;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('job did not finish');
}

before(async () => {
  if (!hasCli) return;
  ({ startDockerEngineFixture: saved.start } = await import('../scripts/docker-engine-fixture.mjs'));
  fixture = await saved.start();
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-docker-engine-test-'));
  saved.env = { ...process.env };
  // Standing rule: no OS credential store, SSH agent or real docker/git config is reachable from these tests.
  const { isolateCredentials, assertCredentialIsolation } = await import('../scripts/credential-guard.mjs');
  const isolated = isolateCredentials(process.env, { dockerConfig: fixture.config });
  saved.cleanup = isolated.cleanup;
  for (const key of Object.keys(process.env)) if (!(key in isolated.env)) delete process.env[key];
  Object.assign(process.env, isolated.env);
  assertCredentialIsolation(process.env);
  process.env.VIBEFORGE_DOCKER_REGISTRY_CONFIG = path.join(work, 'registry-config');
  // The fixture implements the classic build endpoint; BuildKit needs a live engine.
  process.env.DOCKER_BUILDKIT = '0';
  workbench = makeDockerWorkbench();
});

after(async () => {
  workbench?.stopAll();
  await fixture?.stop();
  if (saved.env) { for (const key of Object.keys(process.env)) if (!(key in saved.env)) delete process.env[key]; Object.assign(process.env, saved.env); }
  saved.cleanup?.();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('ls -la output parses into typed entries', () => {
  const entries = parseLs('total 8\ndrwxr-xr-x    2 root     root          4096 Dec 13 00:00 .\n-rw-r--r--    1 app      app             24 Dec 13 00:00 report.txt\nlrwxrwxrwx    1 root     root             7 Jan  2  2025 link -> target\ndrwx------    2 root     root          4096 Dec 13 00:00 sub dir\n');
  assert.deepEqual(entries.map((entry) => [entry.name, entry.kind, entry.size]), [['sub dir', 'directory', 4096], ['link', 'symlink', 7], ['report.txt', 'file', 24]]);
  assert.equal(entries[1].link, 'target');
});

test('a shell target is resolved for a running container only', live, async () => {
  const target = await call({ action: 'exec-target', id: fixture.shellId.slice(0, 12) });
  assert.deepEqual(target, { endpoint: fixture.endpoint, id: fixture.shellId, name: 'vf-fixture-shell' });
  await assert.rejects(call({ action: 'exec-target', id: 'no-such-thing' }));
});

test('container files list with kinds and sizes, and permission or missing paths are explained', live, async () => {
  const listing = await call({ action: 'container-files', id: fixture.shellId.slice(0, 12), path: '/data' });
  assert.deepEqual(listing.entries.map((entry) => [entry.name, entry.kind, entry.size]), [['sub', 'directory', 4096], ['report.txt', 'file', 24]]);
  await assert.rejects(call({ action: 'container-files', id: fixture.shellId.slice(0, 12), path: '/root/secret' }), /Permission denied: the container's user cannot read \/root\/secret/);
  await assert.rejects(call({ action: 'container-files', id: fixture.shellId.slice(0, 12), path: '/nope' }), /does not exist/);
  await assert.rejects(call({ action: 'container-files', id: fixture.shellId.slice(0, 12), path: 'relative' }), /absolute path/);
});

test('copying a container file saves identical bytes and never replaces an existing file', live, async () => {
  const folder = fs.mkdtempSync(path.join(work, 'copy-'));
  const copied = await call({ action: 'container-copy', id: fixture.shellId.slice(0, 12), source: '/data/report.txt', folder });
  assert.equal(copied.path, path.join(folder, 'report.txt'));
  assert.equal(fs.readFileSync(copied.path, 'utf8'), 'fixture report\nline two\n');
  assert.equal(copied.sha256, sha('fixture report\nline two\n'));
  await assert.rejects(call({ action: 'container-copy', id: fixture.shellId.slice(0, 12), source: '/data/report.txt', folder }), /already exists/);
  await assert.rejects(call({ action: 'container-copy', id: fixture.shellId.slice(0, 12), source: '/missing.txt', folder }), /does not exist/);
  await assert.rejects(call({ action: 'container-copy', id: fixture.shellId.slice(0, 12), source: '/', folder }), /not the whole container/);
  const tree = await call({ action: 'container-copy', id: fixture.shellId.slice(0, 12), source: '/data/sub', folder });
  assert.deepEqual([tree.kind, tree.files], ['directory', 1]);
});

test('volume browsing uses a stopped, labelled helper that is always removed', live, async () => {
  const before = fixture.state.containers.size;
  const listing = await call({ action: 'volume-browse', name: 'vf-fixture-data' });
  assert.equal(listing.helperImage, 'fixture/busybox:local', 'the smallest local image backs the helper');
  assert.deepEqual(listing.entries.map((entry) => [entry.name, entry.kind]), [['nested', 'directory'], ['empty.txt', 'file'], ['notes.txt', 'file']]);
  assert.equal(listing.entries.find((entry) => entry.name === 'nested').size, 70000);
  const nested = await call({ action: 'volume-browse', name: 'vf-fixture-data', path: 'nested' });
  assert.deepEqual(nested.entries.map((entry) => [entry.name, entry.size]), [['data.bin', 70000]]);
  await assert.rejects(call({ action: 'volume-browse', name: 'vf-fixture-data', path: '../etc' }), /inside the volume/);
  assert.equal(fixture.state.containers.size, before, 'helper containers are removed');
  const creates = fixture.state.requests.filter((line) => line.startsWith('POST /containers/create'));
  assert.ok(creates.length >= 2);
  assert.ok(!fixture.state.requests.some((line) => /\/containers\/[0-9a-f]+\/start/.test(line)), 'helpers are never started');
});

test('deleting a volume waits for a listing that is still reading it, and the listing cannot create it again', live, async () => {
  await call({ action: 'volume-create', name: 'vf-race' });
  const listing = call({ action: 'volume-browse', name: 'vf-race' }).catch((error) => error);
  const helperMounts = () => [...fixture.state.containers.values()].some((container) => container.Mounts.some((mount) => mount.Name === 'vf-race'));
  for (let tries = 0; tries < 2000 && !helperMounts(); tries++) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.ok(helperMounts(), 'the listing is in progress');
  const [result] = await call({ action: 'remove', kind: 'volume', ids: ['vf-race'] });
  assert.equal(result.removed, true, result.error);
  await listing;
  const requests = fixture.state.requests;
  const deleted = requests.findLastIndex((line) => /^DELETE \/volumes\/vf-race/.test(line));
  assert.ok(requests.findLastIndex((line) => /^DELETE \/containers\//.test(line)) < deleted, 'the helper is gone before the volume is deleted');
  await assert.rejects(call({ action: 'volume-browse', name: 'vf-race' }), /vf-race|no such volume/i);
  assert.ok(!(await call({ action: 'volumes' })).some((volume) => volume.name === 'vf-race'));
});

test('volume backup writes a verified archive and manifest; cancel keeps existing artifacts', live, async () => {
  const folder = fs.mkdtempSync(path.join(work, 'backup-'));
  const done = await finish(await call({ action: 'volume-backup', name: 'vf-fixture-data', folder, fileName: 'data-backup' }));
  assert.equal(done.state, 'done', done.message);
  const archive = path.join(folder, 'data-backup.tar');
  const manifest = JSON.parse(fs.readFileSync(`${archive}.manifest.json`, 'utf8'));
  const bytes = fs.readFileSync(archive);
  assert.equal(manifest.sha256, sha(bytes));
  assert.equal(manifest.bytes, bytes.length);
  const entries = readTar(bytes, { content: true });
  const data = entries.find((entry) => entry.name === 'v/nested/data.bin');
  assert.equal(data.sha256, sha(Buffer.from(Array.from({ length: 70000 }, (_, i) => i % 251))));
  assert.equal(manifest.entries.find((entry) => entry.name === 'v/nested/data.bin').sha256, data.sha256);
  await assert.rejects(call({ action: 'volume-backup', name: 'vf-fixture-data', folder, fileName: 'data-backup' }), /already exists/);
  fixture.state.archiveDelayMs = 3000;
  try {
    const started = await call({ action: 'volume-backup', name: 'vf-fixture-data', folder, fileName: 'cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await call({ action: 'job-cancel', id: started.id });
    const cancelled = await finish(started);
    assert.equal(cancelled.state, 'cancelled');
    assert.match(cancelled.message, /no backup file was written/);
  } finally {
    fixture.state.archiveDelayMs = 0;
  }
  assert.deepEqual(fs.readdirSync(folder).sort(), ['data-backup.tar', 'data-backup.tar.manifest.json']);
  assert.equal(sha(fs.readFileSync(archive)), manifest.sha256, 'the earlier backup is untouched');
  assert.equal(fixture.state.volumes.get('vf-fixture-data').files.size, 4, 'the volume is unchanged');
});

test('restore verifies the manifest, refuses unsafe archives, needs approval for a populated volume and checks every file', live, async () => {
  const folder = fs.mkdtempSync(path.join(work, 'restore-'));
  const made = await finish(await call({ action: 'volume-backup', name: 'vf-fixture-data', folder, fileName: 'source' }));
  const archive = made.result.archive;
  const restored = await finish(await call({ action: 'volume-restore', name: 'vf-fixture-empty', archive }));
  assert.equal(restored.state, 'done', restored.message);
  assert.deepEqual(restored.result, { volume: 'vf-fixture-empty', files: 3, verified: true, message: 'Restored and verified 3 files into vf-fixture-empty.' });
  const target = fixture.state.volumes.get('vf-fixture-empty').files;
  assert.equal(target.get('notes.txt').content.toString(), 'volume note\n');
  assert.equal(target.get('nested/data.bin').content.length, 70000);
  await assert.rejects(call({ action: 'volume-restore', name: 'vf-fixture-empty', archive }), (error) => error.code === 'NOT_EMPTY' && /Confirm overwriting/.test(error.message));
  const again = await finish(await call({ action: 'volume-restore', name: 'vf-fixture-empty', archive, overwrite: true }));
  assert.equal(again.state, 'done');
  const tampered = path.join(folder, 'tampered.tar');
  const bytes = fs.readFileSync(archive);
  bytes[bytes.indexOf('volume note')] = 'V'.charCodeAt(0);
  fs.writeFileSync(tampered, bytes);
  fs.copyFileSync(`${archive}.manifest.json`, `${tampered}.manifest.json`);
  await assert.rejects(call({ action: 'volume-restore', name: 'vf-fixture-empty', archive: tampered, overwrite: true }), /does not match its manifest/);
  const evil = path.join(folder, 'evil.tar');
  const evilBytes = createTar([{ name: 'v/', type: 'directory' }, { name: 'v/../escape.txt', type: 'file', content: 'x' }]);
  fs.writeFileSync(evil, evilBytes);
  fs.writeFileSync(`${evil}.manifest.json`, JSON.stringify({ format: 'vibeforge-volume-backup/1', sha256: sha(evilBytes), entries: [] }));
  await assert.rejects(call({ action: 'volume-restore', name: 'vf-fixture-empty', archive: evil, overwrite: true }), /unsafe paths/);
  await assert.rejects(call({ action: 'volume-restore', name: 'vf-fixture-empty', archive: path.join(folder, 'missing.tar') }), /missing or unreadable/);
});

test('registry sign-in is kept in the VibeForge encrypted store by default; push and pull use a private per-run config', live, async () => {
  const userData = fs.mkdtempSync(path.join(work, 'user-data-'));
  const open = () => makeDockerWorkbench({ getUserData: () => userData, safeStorage: { isEncryptionAvailable: () => { throw new Error('the OS store must not be used in tests'); } } });
  let bench = open();
  const run = (request) => bench.handle({ context: fixture.context, ...request });
  const push = (ref) => new Promise((resolve, reject) => {
    let text = '';
    bench.startStream({ context: fixture.context, kind: 'push', ref, registry: fixture.state.registry }, (event) => { if (event.type === 'data') text += event.text; else resolve({ ...event, text }); }).catch(reject);
  });
  const privateConfigs = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('vf-registry-'));
  const before = privateConfigs().length;
  const ref = `${fixture.state.registry}/team/app:1.0`;
  await run({ action: 'image-tag', source: 'fixture/alpine:local', target: ref });
  const initial = await run({ action: 'registries' });
  assert.deepEqual([initial.mode, initial.store, initial.servers], ['vibeforge', 'VibeForge encrypted store', []]);
  await assert.rejects(new Promise((resolve, reject) => bench.startStream({ context: fixture.context, kind: 'push', ref, registry: 'docker.io' }, resolve).catch(reject)), /Confirm the push target/);
  const denied = await push(ref);
  assert.notEqual(denied.code, 0, `push without sign-in: ${denied.text} ${denied.error}`);
  assert.match(denied.text + denied.error, /authentication required/);
  await assert.rejects(run({ action: 'registry-login', server: fixture.state.registry, username: 'fixture-user', password: 'wrong' }), /rejected the user name or password/);
  assert.deepEqual((await run({ action: 'registries' })).servers, [], 'a rejected sign-in is not saved');
  const login = await run({ action: 'registry-login', server: fixture.state.registry, username: 'fixture-user', password: 'fixture-pass' });
  assert.deepEqual(login.servers, [fixture.state.registry]);
  const file = fs.readFileSync(path.join(userData, 'docker-workbench', 'registries.json'), 'utf8');
  assert.doesNotMatch(file, /fixture-pass|fixture-user/, 'the credential is encrypted at rest');
  assert.match(JSON.parse(file).entries[fixture.state.registry], /^t1:/);
  assert.ok(!fs.existsSync(path.join(process.env.VIBEFORGE_DOCKER_REGISTRY_CONFIG, 'config.json')), "Docker's store is not used unless chosen");

  bench = open(); // restart: the saved sign-in is read back from the encrypted store
  const pushed = await push(ref);
  assert.equal(pushed.code, 0, pushed.text);
  const digest = fixture.state.pushed.at(-1).digest;
  assert.match(pushed.text, new RegExp(digest));
  assert.doesNotMatch(pushed.text, /fixture-pass/);
  assert.ok((await run({ action: 'image-inspect', ref })).repoDigests.some((entry) => entry.endsWith(digest)));
  const pulled = await new Promise((resolve, reject) => {
    let text = '';
    bench.startStream({ context: fixture.context, kind: 'pull', ref: `${fixture.state.registry}/team/other:2.0` }, (event) => { if (event.type === 'data') text += event.text; else resolve({ ...event, text }); }).catch(reject);
  });
  assert.equal(pulled.code, 0, pulled.text);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(privateConfigs().length, before, 'per-run registry configs are removed when the command ends');

  const out = await run({ action: 'registry-logout', server: fixture.state.registry });
  assert.deepEqual(out.servers, []);
  assert.notEqual((await push(ref)).code, 0, 'signing out removes the credential');

  // Opting into Docker's credential store is explicit and persisted; in tests it resolves to a file (no helper).
  const docker = await run({ action: 'registry-mode', mode: 'docker' });
  assert.deepEqual([docker.mode, docker.configFolder], ['docker', process.env.VIBEFORGE_DOCKER_REGISTRY_CONFIG]);
  bench = open();
  assert.equal((await run({ action: 'registries' })).mode, 'docker');
  await run({ action: 'registry-login', server: fixture.state.registry, username: 'fixture-user', password: 'fixture-pass' });
  assert.equal((await push(ref)).code, 0);
  assert.equal((await run({ action: 'registry-logout', server: fixture.state.registry })).servers.length, 0);
  assert.equal((await run({ action: 'registry-mode', mode: 'vibeforge' })).mode, 'vibeforge');
  await assert.rejects(run({ action: 'registry-mode', mode: 'elsewhere' }), /Choose VibeForge or Docker/);
});

test('image build streams output, keeps build-arg values out of argv and output, and reports failures', live, async () => {
  const root = fs.mkdtempSync(path.join(work, 'build-'));
  fs.writeFileSync(path.join(root, 'Dockerfile'), 'FROM fixture/alpine:local\nARG TOKEN\nCOPY . /app\n');
  fs.writeFileSync(path.join(root, 'app.txt'), 'hello');
  const secret = 'build-secret-value-42';
  const built = await stream({ kind: 'build', root, dockerfile: 'Dockerfile', tag: 'vf-built:dev', buildArgs: [{ key: 'TOKEN', value: secret }] });
  assert.equal(built.code, 0, built.text);
  assert.match(built.text, /Successfully tagged vf-built:dev/);
  assert.doesNotMatch(built.text, new RegExp(secret));
  const build = fixture.state.builds.at(-1);
  assert.deepEqual([build.buildargs, build.hasValues], [['TOKEN'], true]);
  assert.ok(build.files.includes('app.txt'));
  assert.match((await call({ action: 'image-inspect', ref: 'vf-built:dev' })).id, /^sha256:/);
  fs.writeFileSync(path.join(root, 'Broken.Dockerfile'), 'FROM fixture/alpine:local\nRUN false\n');
  const failed = await stream({ kind: 'build', root, dockerfile: 'Broken.Dockerfile', tag: 'vf-broken:dev' });
  assert.notEqual(failed.code, 0);
  assert.match(failed.text + failed.error, /returned a non-zero code/);
  await assert.rejects(stream({ kind: 'build', root, dockerfile: '../outside/Dockerfile', tag: 'x:y' }), /inside the build folder/);
});

test('cleanup lists only exited labelled containers and removes exactly the selected ones', live, async () => {
  const created = (await call({ action: 'create-container', spec: { image: 'fixture/alpine:local', name: 'vf-cleanup-target', labels: [{ key: 'vibeforge.cleanup', value: 'yes' }], start: false } })).id;
  const keep = (await call({ action: 'create-container', spec: { image: 'fixture/alpine:local', name: 'vf-cleanup-keep', labels: [{ key: 'vibeforge.cleanup', value: 'yes' }], start: false } })).id;
  for (const id of [created, keep]) fixture.state.containers.get(id).State = 'exited';
  const plan = await call({ action: 'cleanup-candidates', label: 'vibeforge.cleanup=yes' });
  assert.deepEqual(plan.containers.map((entry) => entry.name).sort(), ['vf-cleanup-keep', 'vf-cleanup-target']);
  assert.deepEqual(plan.volumes, []);
  const removed = await call({ action: 'remove', kind: 'container', ids: [created] });
  assert.deepEqual(removed, [{ id: created, removed: true }]);
  assert.ok(fixture.state.containers.has(keep), 'unselected candidates stay');
  assert.ok(fixture.state.volumes.has('vf-fixture-data'), 'no implicit volume removal');
  assert.ok(!fixture.state.requests.some((line) => /prune/.test(line)), 'no global prune');
});

test('Compose build targets the selected file, project, profiles and service on the scoped engine only', live, async () => {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  const root = fs.mkdtempSync(path.join(work, 'compose-'));
  const file = path.join(root, 'compose.yaml');
  fs.writeFileSync(file, 'services:\n  web:\n    build: .\n');
  const calls = [];
  const capturing = makeDockerWorkbench({
    spawn: (command, args, options) => {
      calls.push({ command, args, env: options.env });
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
      setImmediate(() => { child.stdout.end('Built web\n'); child.stderr.end(); child.emit('close', 0); });
      return child;
    },
  });
  const done = await new Promise((resolve, reject) => {
    let text = '';
    capturing.startStream({ kind: 'compose-build', context: fixture.context, file, project: 'vf-stack', profiles: ['tools'], services: ['web'] }, (event) => {
      if (event.type === 'data') text += event.text; else resolve({ ...event, text });
    }).catch(reject);
  });
  assert.equal(done.code, 0);
  assert.match(done.text, /Built web/);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['compose', '-f', file, '--project-directory', root, '-p', 'vf-stack', '--profile', 'tools', 'build', 'web']);
  assert.equal(calls[0].env.DOCKER_HOST, fixture.endpoint, 'compose uses the selected engine endpoint, not the global context');
  assert.equal(calls[0].env.DOCKER_CONTEXT, undefined);
  await assert.rejects(capturing.startStream({ kind: 'compose-build', context: fixture.context, file, services: ['web; rm -rf /'] }, () => {}), /Invalid service/);
});

test('fixture sign-in never reaches an OS credential helper', live, () => {
  // The registry test above signs in and out; nothing may be left in (or ever written to) the platform helper.
  // The helper is deliberately unreachable from the isolated test environment; ask it directly, read-only (list).
  const name = { darwin: 'docker-credential-osxkeychain', win32: 'docker-credential-wincred.exe' }[process.platform];
  const helper = name && String(saved.env.PATH).split(path.delimiter).map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file));
  assert.equal(spawnSync(name ?? 'none', ['list']).error?.code ?? 'reachable', 'ENOENT', 'the credential helper cannot be resolved from the test environment');
  if (!helper) return;
  const entries = JSON.parse(spawnSync(helper, ['list'], { encoding: 'utf8' }).stdout || '{}');
  assert.deepEqual(Object.keys(entries).filter((server) => server.includes(fixture.state.registry)), []);
});

test('log excerpt for the agent: stdout and stderr in order, filtered, capped and redacted in the main process', live, async () => {
  const all = await call({ action: 'log-excerpt', id: fixture.shellId, tail: 100 });
  assert.equal(all.container.name, 'vf-fixture-shell');
  assert.equal(all.lines, 8);
  assert.match(all.text, /server listening on :8080[\s\S]*ERROR upstream call failed/);
  for (const leak of ['fixture-log-secret-7731', 'fixture-db-pass-5521', 'abcdefghijklmnop', 'hunter2-fixture']) assert.ok(!all.text.includes(leak), `${leak} leaked`);
  assert.match(all.text, /token \[redacted API_TOKEN\] rejected/);
  assert.ok(all.redactions['value of API_TOKEN'] === 1 && all.redactions['value of DATABASE_URL'] === 1 && all.redactions['secret field'] >= 1);
  const errors = await call({ action: 'log-excerpt', id: fixture.shellId, tail: 100, filter: 'error' });
  assert.equal(errors.lines, 3);
  assert.equal(errors.matched, 3);
  const last = await call({ action: 'log-excerpt', id: fixture.shellId, tail: 2 });
  assert.equal(last.read, 2);
  await assert.rejects(call({ action: 'log-excerpt', id: fixture.shellId, since: '1 day' }), /time window/);
  await assert.rejects(call({ action: 'log-excerpt', id: '../x' }), /valid container/);
});
