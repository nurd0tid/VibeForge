// Deployment Manager against a disposable local sshd (scripts/ssh-fixture.mjs), never a real server.
// Releases land in a temp folder owned by this test; the user's ~/.ssh and servers are not touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync, readlinkSync, readdirSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';
import { startWslDockerSshFixture } from '../../scripts/wsl-docker-ssh-fixture.mjs';

const skip = process.env.VIBEFORGE_RELEASE_CI === '1'
  ? 'External SSH/WSL fixtures are not provisioned on GitHub-hosted runners'
  : process.platform === 'win32' ? false : (sshdBinary ? false : 'no sshd binary');
const work = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'vf-deploy-test-')));
process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(work, 'connections.json');
process.env.VIBEFORGE_DEPLOYMENTS_FILE = path.join(work, 'deployments.json');
// Build variables are sealed with a throwaway key; no OS credential store is used.
process.env.VIBEFORGE_E2E_SECRET_KEY = randomBytes(32).toString('hex');
const deployModule = import('./remote/deploy.ts');
const profiles = import('./remote/profiles.ts');
let ssh: (Awaited<ReturnType<typeof startSshFixture>> | Awaited<ReturnType<typeof startWslDockerSshFixture>>) | null = null;
let vpsId = '';
const project = path.join(work, 'project');
const remoteRoot = process.platform === 'win32' ? `/tmp/${path.basename(work)}/server/app` : path.join(work, 'server', 'app');
const localRemoteRoot = process.platform === 'win32'
  ? `\\\\wsl.localhost\\Ubuntu-24.04\\tmp\\${path.basename(work)}\\server\\app`
  : remoteRoot;
const serverPath = remoteRoot;

before(async () => {
  if (skip) return;
  if (!sshdBinary) return;
  ssh = process.platform === 'win32' ? await startWslDockerSshFixture() : await startSshFixture();
  const saved = (await profiles).saveProfile({
    kind: 'vps', name: 'deploy fixture', host: '127.0.0.1', port: ssh.port, username: ssh.username,
    privateKey: 'privateKey' in ssh ? ssh.privateKey : readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
  }) as { id: string };
  vpsId = saved.id;
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v1</h1>');
});
after(async () => {
  if (ssh) await new Promise((resolve) => setTimeout(resolve, 3000));
  await ssh?.stop();
  rmSync(work, { recursive: true, force: true });
});

async function finish(id: string) {
  const { jobStatus } = await deployModule;
  for (let attempt = 0; attempt < 300; attempt++) {
    const job = jobStatus(id);
    if (job.state !== 'running') return job;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('deployment did not finish');
}

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'f', GIT_AUTHOR_EMAIL: 'f@example.invalid', GIT_COMMITTER_NAME: 'f', GIT_COMMITTER_EMAIL: 'f@example.invalid' };
const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { env: gitEnv, encoding: 'utf8' }).trim();
const buildCommand = process.platform === 'win32'
  ? 'rmdir /s /q dist 2>nul & mkdir dist\\assets & copy /Y src\\index.html dist\\index.html >nul & echo built>dist\\assets\\build.txt & echo build-ok'
  : 'rm -rf dist && mkdir -p dist/assets && cp src/index.html dist/ && echo built > dist/assets/build.txt && echo build-ok';

type Id = { id: string };
async function makeBuild(id: string) {
  const { build, getTarget } = await deployModule;
  const job = await finish(build(getTarget(id)).id);
  assert.equal(job.state, 'succeeded', job.log.join('\n'));
  return job;
}
async function ship(id: string, built: { artifact?: string; checksum?: string }) {
  const { deploy, getTarget, destinationOf } = await deployModule;
  const target = getTarget(id);
  return finish((await deploy(target, built.artifact!, { destination: destinationOf(target), checksum: built.checksum })).id);
}
const live = () => process.platform === 'win32'
  ? execFileSync('wsl.exe', ['-d', 'Ubuntu-24.04', '--', 'readlink', `${remoteRoot}/current`], { encoding: 'utf8', windowsHide: true }).trim()
  : readlinkSync(path.join(localRemoteRoot, 'current'));

test('DEP-0001 each environment keeps its own folder, variables and approval; values never cross or reach the page', { skip }, async () => {
  const { saveTarget, assertConfirmed, destinationOf, getTarget, listTargets, removeTarget } = await deployModule;
  const base = { vpsId, projectFolder: project, outputFolder: 'dist' };
  assert.throws(() => saveTarget({ ...base, name: 'x', environment: 'staging', remoteRoot: '/etc' }), /system folder/);
  assert.throws(() => saveTarget({ ...base, name: 'x', environment: 'staging', outputFolder: '../up', remoteRoot }), /inside the project/);
  const production = saveTarget({ ...base, name: 'Live site', environment: 'production', remoteRoot: `${remoteRoot}-prod`, variables: { API_KEY: 'prod-secret-value' } });
  assert.throws(() => saveTarget({ ...base, name: 'mixed', environment: 'staging', remoteRoot: `${remoteRoot}-prod/` }), /already uses that server folder/);
  assert.ok(!JSON.stringify(listTargets()).includes('prod-secret-value') && listTargets()[0].variableNames.includes('API_KEY'));
  const disk = () => readFileSync(process.env.VIBEFORGE_DEPLOYMENTS_FILE!, 'utf8');
  assert.ok(!disk().includes('prod-secret-value') && disk().includes('vf1:'));
  // An empty value keeps the saved one, but not when the target moves to another environment.
  saveTarget({ ...base, id: production.id, name: 'Live site', environment: 'production', remoteRoot: `${remoteRoot}-prod`, variables: { API_KEY: '' } });
  assert.equal(getTarget(production.id).variables.API_KEY, 'prod-secret-value');
  assert.throws(() => saveTarget({ ...base, id: production.id, name: 'Live site', environment: 'staging', remoteRoot: `${remoteRoot}-prod`, variables: { API_KEY: '' } }), /not carried over/);
  const target = getTarget(production.id);
  const destination = destinationOf(target);
  const checksum = 'a'.repeat(64);
  assert.equal(destination, `${ssh!.username}@127.0.0.1:${ssh!.port}:${serverPath}-prod`);
  assert.throws(() => assertConfirmed(target, { destination: 'someone@else:/app', checksum }, checksum), /Confirm the exact target/);
  assert.throws(() => assertConfirmed(target, { destination, checksum: 'b'.repeat(64) }, checksum), /different build/);
  assert.throws(() => assertConfirmed(target, { destination, checksum }, checksum), /Production needs the target name typed/);
  assert.doesNotThrow(() => assertConfirmed(target, { destination, checksum, typedName: 'Live site' }, checksum));
  await removeTarget(production.id);
});

test('DEP-0002 a build keeps an artifact with its checksum and commit; repeats match; a failed build keeps the good one', { skip }, async () => {
  const { saveTarget, build, getTarget, artifacts, removeTarget } = await deployModule;
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(project, '.gitignore'), 'dist\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  const base = { name: 'Build only', environment: 'staging', vpsId, projectFolder: project, outputFolder: 'dist', remoteRoot: `${remoteRoot}-build` };
  const variableEcho = process.platform === 'win32'
    ? 'echo var=%STAGE% token=[] key=[]'
    : 'echo "var=$STAGE token=[$NOCODB_API_TOKEN] key=[$VIBEFORGE_E2E_SECRET_KEY]"';
  const target = saveTarget({ ...base, buildCommand: `${buildCommand} && ${variableEcho}`, variables: { STAGE: 'stg' } }) as Id;
  process.env.NOCODB_API_TOKEN = 'server-token-must-not-leak';
  const first = await makeBuild(target.id);
  delete process.env.NOCODB_API_TOKEN;
  assert.ok(first.log.some((line) => line.endsWith('var=stg token=[] key=[]')), `the build gets its own variables and none of the server's\n${first.log.join('\n')}`);
  assert.deepEqual(first.source, { revision: git('rev-parse', 'HEAD'), branch: 'main', dirty: false });
  const manifest = await artifacts().read(target.id, first.artifact!);
  assert.deepEqual(manifest.variables, ['STAGE']);
  // The same list format shasum prints, so the checksum can be reproduced without VibeForge.
  const independent = process.platform === 'win32'
    ? (await import('./remote/artifacts.ts')).artifactChecksum(manifest.files)
    : execFileSync('sh', ['-c', 'find . -type f | sed "s|^\\./||" | LC_ALL=C sort | tr "\\n" "\\0" | xargs -0 shasum -a 256 | shasum -a 256'], { cwd: artifacts().filesFolder(manifest), encoding: 'utf8' }).slice(0, 64);
  assert.equal(first.checksum, independent);
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v1</h1>');
  const second = await makeBuild(target.id);
  assert.equal(second.checksum, first.checksum);
  assert.ok(second.log.some((line) => line.includes(`Identical to build ${first.artifact}`)));
  saveTarget({ ...base, id: target.id, buildCommand: process.platform === 'win32' ? 'echo half>dist\\index.html & exit /b 7' : 'echo half > dist/index.html; exit 7', variables: { STAGE: '' } });
  const failed = await finish(build(getTarget(target.id)).id);
  assert.equal(failed.state, 'failed');
  assert.match(failed.log.join('\n'), /exited with 7\. No artifact was kept/);
  assert.equal(failed.artifact, undefined);
  assert.deepEqual((await artifacts().list(target.id)).map((entry) => entry.id), [second.artifact, first.artifact]);
  await artifacts().verify((await artifacts().read(target.id, second.artifact!)), AbortSignal.timeout(5000));
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>changed</h1>');
  saveTarget({ ...base, id: target.id, buildCommand });
  assert.equal((await makeBuild(target.id)).source!.dirty, true);
  await removeTarget(target.id);
  assert.deepEqual(await artifacts().list(target.id), []);
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v1</h1>');
});

let stagingId = '';
let firstRelease = '';
let firstChecksum = '';
test('DEP-0003 only the approved, unchanged build reaches the approved target', { skip }, async () => {
  const { saveTarget, deploy, getTarget, destinationOf, history, artifacts } = await deployModule;
  stagingId = (saveTarget({ name: 'Staging', environment: 'staging', vpsId, projectFolder: project, outputFolder: 'dist', remoteRoot, keepReleases: 2, buildCommand }) as Id).id;
  const other = (saveTarget({ name: 'Dev', environment: 'development', vpsId, projectFolder: project, outputFolder: 'dist', remoteRoot: `${remoteRoot}-dev`, buildCommand }) as Id).id;
  const built = await makeBuild(stagingId);
  const target = getTarget(stagingId);
  const destination = destinationOf(target);
  await assert.rejects(deploy(target, built.artifact!, { destination: destinationOf(getTarget(other)), checksum: built.checksum }), /Confirm the exact target/);
  await assert.rejects(deploy(target, built.artifact!, { destination, checksum: 'c'.repeat(64) }), /different build/);
  await assert.rejects(deploy(getTarget(other), built.artifact!, { destination: destinationOf(getTarget(other)), checksum: built.checksum }), /no longer kept/);
  assert.equal(existsSync(localRemoteRoot), false, 'a refused approval leaves the server untouched');

  // Changing the project after approval does not change what is uploaded.
  writeFileSync(path.join(project, 'dist', 'index.html'), '<h1>swapped</h1>');
  const job = await ship(stagingId, built);
  assert.equal(job.state, 'succeeded', job.log.join('\n'));
  const liveFolder = path.join(localRemoteRoot, 'releases', job.release!);
  assert.equal(readFileSync(path.join(liveFolder, 'index.html'), 'utf8'), '<h1>v1</h1>');
  assert.equal(readFileSync(path.join(liveFolder, 'assets', 'build.txt'), 'utf8'), process.platform === 'win32' ? 'built \r\n' : 'built\n');
  assert.equal(live(), `releases/${job.release}`);
  assert.equal(history(stagingId)[0].approval!.destination, destination);
  assert.equal(history(stagingId)[0].approval!.checksum, built.checksum);
  firstRelease = job.release!;
  firstChecksum = built.checksum!;

  // A kept build that was altered is refused before anything is uploaded.
  const second = await makeBuild(stagingId);
  writeFileSync(path.join(artifacts().filesFolder({ targetId: stagingId, id: second.artifact! }), 'index.html'), 'tampered');
  const refused = await ship(stagingId, second);
  assert.equal(refused.state, 'failed');
  assert.match(refused.log.join('\n'), /changed after it was made \(index\.html\)/);
  assert.equal(live(), `releases/${firstRelease}`);
  assert.equal(readdirSync(path.join(localRemoteRoot, 'releases')).filter((name) => !name.endsWith('.json')).length, 1);
});

test('DEP-0004 restore verifies the chosen release first; a changed release is refused with the live one named', { skip }, async () => {
  const { rollback, getTarget, destinationOf, listReleases } = await deployModule;
  const target = getTarget(stagingId);
  const confirm = { destination: destinationOf(target), checksum: firstChecksum };
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v2</h1>');
  const second = await ship(stagingId, await makeBuild(stagingId));
  assert.equal(second.state, 'succeeded', second.log.join('\n'));
  assert.equal(second.previous, firstRelease);
  const listed = await listReleases(target, AbortSignal.timeout(10000));
  assert.equal(listed.current, second.release);
  assert.deepEqual(listed.releases.map((entry) => [entry.id, entry.checksum]), [[second.release, second.checksum], [firstRelease, firstChecksum]]);

  assert.throws(() => rollback(target, firstRelease, { ...confirm, checksum: second.checksum }), /different build/);
  const changed = path.join(localRemoteRoot, 'releases', firstRelease, 'index.html');
  writeFileSync(changed, '<h1>edited on the server</h1>');
  const refused = await finish(rollback(target, firstRelease, confirm).id);
  assert.equal(refused.state, 'failed');
  assert.match(refused.log.join('\n'), /index\.html in release .* was changed on the server/);
  assert.match(refused.log.join('\n'), new RegExp(`live before this is ${second.release}`));
  assert.equal(refused.release, null);
  assert.equal(live(), `releases/${second.release}`);
  // Rewriting the server's record as well does not help: this computer recorded the checksum it deployed.
  const record = path.join(localRemoteRoot, 'releases', `${firstRelease}.json`);
  const original = readFileSync(record, 'utf8');
  writeFileSync(record, readFileSync(path.join(localRemoteRoot, 'releases', `${second.release}.json`)));
  assert.match((await finish(rollback(target, firstRelease, confirm).id)).log.join('\n'), /checksum record .* was changed/);
  writeFileSync(record, original);
  writeFileSync(changed, '<h1>v1</h1>');

  const back = await finish(rollback(target, firstRelease, confirm).id);
  assert.equal(back.state, 'succeeded', back.log.join('\n'));
  assert.ok(back.log.some((line) => /Verified 2 files/.test(line)));
  assert.equal(readFileSync(path.join(localRemoteRoot, 'releases', firstRelease, 'index.html'), 'utf8'), '<h1>v1</h1>');
  assert.match((await finish(rollback(target, firstRelease, confirm).id)).log.join('\n'), /already live/);

  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v3</h1>');
  const third = await ship(stagingId, await makeBuild(stagingId));
  writeFileSync(path.join(project, 'src', 'index.html'), '<h1>v4</h1>');
  const fourth = await ship(stagingId, await makeBuild(stagingId));
  assert.equal(fourth.state, 'succeeded', fourth.log.join('\n'));
  assert.deepEqual(readdirSync(path.join(localRemoteRoot, 'releases')).sort(), [third.release, `${third.release}.json`, fourth.release, `${fourth.release}.json`].sort(), 'old releases are pruned with their records');
});

test('cancelling a build ends the tools it started and keeps earlier builds; cancelling an upload leaves the live release', { skip }, async () => {
  const { saveTarget, build, deploy, getTarget, cancelJob, destinationOf, artifacts } = await deployModule;
  const before = live();
  const kept = (await artifacts().list(stagingId)).map((entry) => entry.id);
  const pidFile = path.join(work, 'sleep.pid');
  const base = { id: stagingId, name: 'Staging', environment: 'staging', vpsId, projectFolder: project, outputFolder: 'dist', remoteRoot, keepReleases: 2 };
  saveTarget({ ...base, buildCommand: process.platform === 'win32'
    ? `powershell.exe -NoProfile -Command "$PID | Set-Content -LiteralPath '${pidFile.replace(/'/g, "''")}'; Start-Sleep -Seconds 30"`
    : `sleep 30 & echo $! > '${pidFile}'; wait` });
  const started = build(getTarget(stagingId));
  for (let wait = 0; wait < 100 && !existsSync(pidFile); wait++) await new Promise((resolve) => setTimeout(resolve, 50));
  cancelJob(started.id);
  const cancelledBuild = await finish(started.id);
  assert.equal(cancelledBuild.state, 'cancelled', cancelledBuild.log.join('\n'));
  const pid = Number(readFileSync(pidFile, 'utf8'));
  let running = true;
  for (let wait = 0; wait < 40 && running; wait++) { try { process.kill(pid, 0); await new Promise((resolve) => setTimeout(resolve, 50)); } catch { running = false; } }
  assert.equal(running, false, 'no tool of the cancelled build is left running');
  assert.deepEqual((await artifacts().list(stagingId)).map((entry) => entry.id), kept);

  saveTarget({ ...base, buildCommand: process.platform === 'win32'
    ? 'rmdir /s /q dist 2>nul & mkdir dist & for /L %i in (1,1,400) do @echo %i>dist\\%i.txt'
    : 'rm -rf dist && mkdir dist && for i in $(seq 1 400); do echo $i > dist/$i.txt; done' });
  const many = await makeBuild(stagingId);
  const target = getTarget(stagingId);
  const upload = await deploy(target, many.artifact!, { destination: destinationOf(target), checksum: many.checksum });
  for (let wait = 0; wait < 400 && upload.files < 20; wait++) await new Promise((resolve) => setTimeout(resolve, 10));
  cancelJob(upload.id);
  const cancelled = await finish(upload.id);
  assert.equal(cancelled.state, 'cancelled', cancelled.log.join('\n'));
  assert.equal(live(), before);
  assert.match(cancelled.log.join('\n'), /partial upload was removed/);
  assert.equal(readdirSync(path.join(localRemoteRoot, 'releases')).filter((name) => !name.endsWith('.json')).length, 2);
});

test('an SFTP request that ssh2 never answers after the connection closed still ends', async () => {
  const { whileOpen } = await import('./remote/ssh.ts');
  const connection = new EventEmitter();
  const waiting = whileOpen(connection as never, () => new Promise<void>(() => {}));
  connection.emit('close');
  await assert.rejects(waiting, /connection to the server was lost/);
  assert.equal(await whileOpen(connection as never, async () => 'done'), 'done');
  assert.equal(connection.listenerCount('close'), 0);
});
