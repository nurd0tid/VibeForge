// Deployment Manager GUI journeys (DEP-*) in Electron against two disposable local sshd servers with different keys.
// Usage: node scripts/desktop-deploy-e2e.mjs  (the isolated server from scripts/e2e-server.mjs must run on 3456)
// Releases go into a temp folder this script owns; no real server is contacted. GitHub Actions is a fixture on this
// computer (scripts/github-fixture.mjs). The Flutter journey builds a throwaway sample project with the installed SDK,
// without network, and is skipped when Flutter is missing. Everything added to the test server is removed at the end.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { startGithubFixture } from './github-fixture.mjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { sshdBinary, startSshFixture } from './ssh-fixture.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

// Standing rule: Electron inherits an environment with no SSH agent, credential helper or real docker/git config.
// keepAll keeps the other tools of a folder that holds a credential helper, such as Flutter.
const removeCredentialShim = isolateThisProcess({ keepAll: true });

if (!sshdBinary) { console.log('SKIP: no sshd binary on this system'); process.exit(0); }
const base = 'http://127.0.0.1:3456';
const headers = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };
const prefix = 'VF E2E DEPLOY';
const q = JSON.stringify;
const work = realpathSync(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-deploy-e2e-')));
const project = path.join(work, 'site');
// ssh2's Windows SFTP server accepts drive-qualified forward-slash paths; using the platform spelling here
// made the same target round-trip as a POSIX server while still keeping the fixture inside its owned folder.
const remoteRoot = path.resolve(work, 'server', 'site').replaceAll('\\', '/');
await fs.mkdir(path.join(project, 'src'), { recursive: true });
await fs.writeFile(path.join(project, 'src', 'index.html'), '<h1>release one</h1>');
const ssh = await startSshFixture();
const production = await startSshFixture();
const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'f@example.invalid', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'f@example.invalid' } }).trim();
await fs.writeFile(path.join(project, '.gitignore'), 'dist\n');
git('init', '-q', '-b', 'main');
git('remote', 'add', 'origin', 'git@github.com:vf-fixture/site.git');
git('add', '.');
git('commit', '-q', '-m', 'one');
const revision = git('rev-parse', 'HEAD');
const github = await startGithubFixture({ repository: 'vf-fixture/site', token: 'fixture-token', revision });
const isolation = await (await fetch(`${base}/api/system/e2e-isolation`)).json();
assert.ok(isolation.isolated && isolation.providerConfigFile, 'the isolated test server is required');
const serverData = path.join(path.dirname(isolation.providerConfigFile), 'data');
const githubFiles = { api: path.join(serverData, 'github-api.json'), token: path.join(serverData, 'github.json') };
await fs.mkdir(serverData, { recursive: true });
await fs.writeFile(githubFiles.api, q({ url: github.url }));
await fs.writeFile(githubFiles.token, q({ token: 'fixture-token' }), { mode: 0o600 });
const flutter = (() => {
  try {
    if (process.platform === 'win32') return execFileSync('where.exe', ['flutter.bat'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).find(Boolean)?.trim() ?? '';
    return execFileSync('sh', ['-c', 'command -v flutter'], { encoding: 'utf8' }).trim();
  } catch { return ''; }
})();

async function post(endpoint, body) {
  const response = await fetch(`${base}${endpoint}`, { method: 'POST', headers, body: q(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}
const addServer = async (name, fixture) => (await post('/api/remote/profiles', {
  kind: 'vps', name: `${prefix} ${name}`, host: '127.0.0.1', port: fixture.port, username: fixture.username,
  privateKey: readFileSync(fixture.keys.ed25519, 'utf8'), fingerprint: fixture.hostFingerprint,
})).profile;
const vps = await addServer('host', ssh);
const productionVps = await addServer('production host', production);

async function cleanup() {
  try {
    const { targets } = await post('/api/remote/deploy', { action: 'list' });
    for (const target of targets.filter((entry) => entry.name.startsWith(prefix))) await post('/api/remote/deploy', { action: 'remove', id: target.id });
    for (const profile of [vps, productionVps]) await post('/api/remote/profiles', { action: 'remove', id: profile.id });
  } catch (error) { console.error('Cleanup failed:', error); }
  for (const file of Object.values(githubFiles)) await fs.rm(file, { force: true });
  await github.stop();
  await ssh.stop();
  await production.stop();
  await fs.rm(work, { recursive: true, force: true });
  removeCredentialShim();
  console.log('Fixtures stopped.');
}

await journeys('Deploy', launchWorkspace({ project, shots: process.env.VF_SHOTS }), async (driver, pass) => {
  const click = async (expression, label) => {
    await driver.waitFor(`(() => { const el = ${expression}; return el && !el.disabled; })()`, label);
    await driver.evaluate(`(${expression}).setAttribute('data-e2e-click', '1')`);
    await driver.click(await driver.center('[data-e2e-click]'));
    await driver.evaluate(`document.querySelector('[data-e2e-click]')?.removeAttribute('data-e2e-click')`);
  };
  const button = (text, scope = 'document') => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${q(text)})`;
  const fill = async (label, value) => {
    await click(`document.querySelector('[aria-label=${q(label)}]')`, label);
    await driver.replaceFocused(String(value));
  };
  const choose = async (label, value) => {
    await driver.waitFor(`[...(document.querySelector('[aria-label=${q(label)}]')?.options ?? [])].some((o) => o.value === ${q(value)})`, `${label} option`, 30000);
    return chooseNow(label, value);
  };
  const chooseNow = (label, value) => driver.evaluate(`(() => { const el = document.querySelector('[aria-label=${q(label)}]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${q(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
  const waitText = (text, label = text, timeout = 30000) => driver.waitFor(`document.body.innerText.includes(${q(text)})`, label, timeout);
  const live = () => path.basename(readlinkSync(path.join(remoteRoot, 'current')));
  const destination = `${ssh.username}@127.0.0.1:${ssh.port}:${remoteRoot}`;
  const finished = (kind, value = 'succeeded', timeout = 60000) => driver.waitFor(`(() => { const el = document.querySelector('[data-deploy-state]'); return el?.dataset.deployKind === ${q(kind)} && el.dataset.deployState === ${q(value)}; })()`, `${kind} ${value}`, timeout)
    .catch(async (error) => { throw new Error(`${error.message}: ${await driver.evaluate('document.querySelector("[data-vps-deploy]")?.innerText.slice(-1500)')}`); });
  const artifactCount = () => driver.evaluate('document.querySelectorAll("[data-deploy-artifact]").length');
  async function build(kind = 'succeeded', timeout = 60000) {
    // The previous job's result stays on screen until the new job replaces it.
    const before = await driver.evaluate('document.querySelector("section[aria-label=\\"Deployment log\\"] pre")?.innerText ?? ""');
    await click(button('Build'), 'Build');
    await driver.waitFor(`(document.querySelector('section[aria-label="Deployment log"] pre')?.innerText ?? '') !== ${q(before)}`, 'a new log', 15000);
    await finished('build', kind, timeout);
  }
  const dialogText = () => driver.evaluate('document.querySelector("[data-deploy-confirm]").innerText');
  async function review() {
    await click(button('Review deployment…'), 'Review deployment');
    await driver.waitFor('!!document.querySelector("[data-deploy-confirm]")', 'approval');
    return dialogText();
  }
  const accept = () => click('document.querySelector("[data-deploy-confirm-accept]")', 'approve');
  async function openDeploy(host) {
    await click(`[...document.querySelectorAll('aside button[aria-pressed]')].find((b) => b.textContent.includes(${q(`${prefix} ${host}`)}))`, host);
    await click('document.querySelector("#vps-tab-deploy")', 'Deploy tab');
  }
  async function createTarget(fields) {
    await click(button('New target'), 'New target');
    for (const [label, value] of Object.entries(fields)) await (label === 'Environment' ? choose(label, value) : fill(label, value));
  }

  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench');
  await openDeploy('host');
  await waitText('No deployment targets for this server');

  const buildCommand = process.platform === 'win32'
    ? 'powershell.exe -NoProfile -NonInteractive -Command "Remove-Item -LiteralPath dist -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Path dist | Out-Null; Copy-Item -LiteralPath src/index.html -Destination dist/index.html; Write-Output (\'stage=\' + $env:STAGE); Write-Output \'build-finished\'"'
    : 'rm -rf dist && mkdir dist && cp src/index.html dist/ && echo stage=$STAGE && echo build-finished';
  await createTarget({ 'Target name': `${prefix} staging`, Environment: 'staging', 'Project folder': project, 'Build command': buildCommand, 'Output folder': 'dist', 'Server folder': remoteRoot });
  await click(button('Add variable'), 'Add variable');
  await fill('Variable 1 name', 'STAGE');
  await fill('Variable 1 value', 'staging-value');
  await click(button('Save target'), 'Save target');
  await waitText(destination, 'target saved with destination');
  const storeFile = path.join(path.dirname(isolation.providerConfigFile), 'deployments.local.json');
  assert.ok(!readFileSync(storeFile, 'utf8').includes('staging-value'), 'the build variable is encrypted on disk');
  assert.ok(!q(await post('/api/remote/deploy', { action: 'list' })).includes('staging-value'), 'the page never receives its value');
  pass('DEP-0001 a staging target names its exact user@host:port:path, and its build variable is encrypted and not sent back');

  assert.equal(await driver.evaluate(`${button('Review deployment…')}.disabled`), true, 'nothing can be deployed before a build');
  await build();
  assert.match(await driver.evaluate('document.querySelector("section[aria-label=\\"Deployment log\\"]").innerText'), /stage=staging-value[\s\S]*build-finished[\s\S]*SHA-256 [0-9a-f]{64}/);
  await driver.waitFor(`document.querySelector('[data-deploy-artifact]')?.innerText.includes(${q(revision.slice(0, 12))})`, 'the build with its commit');
  assert.equal(existsSync(remoteRoot), false, 'a build sends nothing to the server');
  const stored = (await post('/api/remote/deploy', { action: 'list' })).targets.find((entry) => entry.name === `${prefix} staging`);
  const [artifact] = (await post('/api/remote/deploy', { action: 'artifacts', id: stored.id })).artifacts;
  pass('DEP-0002 Build keeps an artifact with its SHA-256 and commit, shows its output, and uploads nothing');

  let dialog = await review();
  for (const part of [destination, 'staging', artifact.checksum, revision.slice(0, 12)]) assert.ok(dialog.includes(part), `${part} missing in: ${dialog}`);
  await driver.screenshot('deploy-approval');
  await click(button('Cancel', 'document.querySelector("[data-deploy-confirm]")'), 'Cancel');
  await driver.waitFor('!document.querySelector("[data-deploy-confirm]")', 'approval closed');
  assert.equal(existsSync(remoteRoot), false, 'cancelling leaves the server untouched');
  await review();
  await accept();
  await finished('deploy');
  const first = live();
  assert.equal(readFileSync(path.join(remoteRoot, 'releases', first, 'index.html'), 'utf8'), '<h1>release one</h1>');
  await driver.waitFor(`!!document.querySelector('[data-deploy-release="${first}"]')?.innerText.includes('live')`, 'release listed live', 20000);
  pass('DEP-0003 the approval names the target, environment, commit and checksum; cancel changes nothing; approve deploys that build');

  // A failing build does not replace the good one.
  await click(button('Edit target'), 'Edit target');
  await fill('Build command', process.platform === 'win32' ? 'powershell.exe -NoProfile -NonInteractive -Command "Write-Output broken-build; exit 3"' : 'echo broken-build; exit 3');
  await click(button('Save target'), 'Save target');
  await driver.waitFor(`!document.querySelector('[aria-label="Target name"]')`, 'form closed');
  await build('failed');
  await waitText('exited with 3. No artifact was kept');
  await driver.waitFor('document.querySelectorAll("[data-deploy-artifact]").length === 1', 'the earlier artifact remains after a failed build', 30000);
  await click(button('Edit target'), 'Edit target');
  await fill('Build command', buildCommand);
  await click(button('Save target'), 'Save target');
  await driver.waitFor(`!document.querySelector('[aria-label="Target name"]')`, 'form closed');
  await fs.writeFile(path.join(project, 'src', 'index.html'), '<h1>release two</h1>');
  await build();
  await driver.waitFor('document.querySelectorAll("[data-deploy-artifact]").length === 2', 'two builds');
  assert.ok((await driver.evaluate('document.querySelector("[data-deploy-artifact]").innerText')).includes('uncommitted changes'));
  pass('DEP-0002 a failed build keeps the earlier one; a build from uncommitted files says so');

  await review();
  await accept();
  await finished('deploy');
  const second = live();
  assert.equal(readFileSync(path.join(remoteRoot, 'releases', second, 'index.html'), 'utf8'), '<h1>release two</h1>');
  const firstFile = path.join(remoteRoot, 'releases', first, 'index.html');
  const restore = async () => {
    await click(`document.querySelector('[data-deploy-release="${first}"] button')`, 'Restore this');
    await driver.waitFor('!!document.querySelector("[data-deploy-confirm]")', 'restore approval');
    const text = await dialogText();
    assert.ok(text.includes(`Restore ${prefix} staging to ${first}`) && text.includes(destination) && text.includes(artifact.checksum), text);
    await accept();
  };
  await fs.writeFile(firstFile, '<h1>tampered</h1>');
  await restore();
  await finished('rollback', 'failed');
  await waitText('was changed on the server after it was deployed');
  await waitText(`live before this is ${second}`);
  assert.equal(live(), second);
  await fs.writeFile(firstFile, '<h1>release one</h1>');
  await restore();
  await finished('rollback');
  assert.equal(live(), first);
  pass('DEP-0004 a release changed on the server is refused and the live one named; an intact one is verified and restored');

  // CI status is read-only; starting a workflow needs its own approval.
  const ci = 'document.querySelector("section[aria-label=\\"GitHub Actions\\"]")';
  assert.equal(github.requests.length, 0, 'GitHub is not contacted until asked');
  await click(button('Check status', ci), 'Check status');
  await driver.waitFor('document.querySelectorAll("[data-ci-run]").length === 3', 'runs', 30000);
  const runs = await driver.evaluate('[...document.querySelectorAll("[data-ci-run]")].map((el) => el.innerText).join("|")');
  assert.match(runs, /waiting for approval on GitHub[\s\S]*success[\s\S]*failure/);
  assert.equal(await driver.evaluate('document.querySelector("[data-ci-run=\\"103\\"] a").href'), 'https://github.com/vf-fixture/site/actions/runs/103');
  await click(`${ci}.querySelector('details summary')`, 'Start a workflow');
  await choose('Workflow', '11');
  await fill('Branch or tag', 'main');
  await click(button('Review…', ci), 'Review workflow');
  await driver.waitFor('!!document.querySelector("[data-ci-confirm]")', 'workflow approval');
  assert.match(await driver.evaluate('document.querySelector("[data-ci-confirm]").innerText'), /CI \(\.github\/workflows\/ci\.yml\) on main in vf-fixture\/site/);
  await click(button('Cancel', 'document.querySelector("[data-ci-confirm]")'), 'Cancel workflow');
  assert.deepEqual(github.dispatches, []);
  assert.ok(github.requests.every((request) => request.method === 'GET'));
  await click(button('Review…', ci), 'Review workflow');
  await click('document.querySelector("[data-ci-confirm-accept]")', 'Start on GitHub');
  await waitText('GitHub accepted the request to start');
  assert.deepEqual(github.dispatches, [{ workflow: 11, ref: 'main' }]);
  await click(button('Refresh', ci), 'Refresh');
  await driver.waitFor('document.querySelector("[data-ci-run=\\"104\\"]")?.innerText.includes("queued")', 'the started run');
  pass('DEP-0005 workflow runs are shown with links; one is started only after its own approval (fixture, not GitHub)');

  // Production: its own server, its own login, its own build, and the typed name.
  await openDeploy('production host');
  await waitText('No deployment targets for this server');
  const productionBuildCommand = process.platform === 'win32'
    ? 'powershell.exe -NoProfile -NonInteractive -Command "Remove-Item -LiteralPath dist -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Path dist | Out-Null; Copy-Item -LiteralPath src/index.html -Destination dist/index.html; Write-Output (\'stage=[\' + $env:STAGE + \']\')"'
    : 'rm -rf dist && mkdir dist && cp src/index.html dist/ && echo "stage=[$STAGE]"';
  await createTarget({ 'Target name': `${prefix} production`, Environment: 'production', 'Project folder': project, 'Build command': productionBuildCommand, 'Output folder': 'dist', 'Server folder': `${remoteRoot}-prod` });
  await click(button('Save target'), 'Save production');
  await waitText(`@127.0.0.1:${production.port}:${remoteRoot}-prod`, 'production target');
  assert.equal(await artifactCount(), 0, 'staging builds are not offered for production');
  await build();
  await waitText('stage=[]', 'no staging variable in the production build');
  await driver.waitFor('document.querySelectorAll("[data-deploy-artifact]").length === 1', 'production build');
  dialog = await review();
  assert.ok(dialog.includes('production') && !dialog.includes(`:${ssh.port}:`), dialog);
  const disabled = () => driver.evaluate('document.querySelector("[data-deploy-confirm-accept]").disabled');
  assert.equal(await disabled(), true);
  await fill('Type the target name to confirm', `${prefix} prod`);
  assert.equal(await disabled(), true, 'a near-miss name keeps it disabled');
  await fill('Type the target name to confirm', `${prefix} production`);
  await accept();
  await finished('deploy');
  const productionRelease = path.basename(readlinkSync(path.join(`${remoteRoot}-prod`, 'current')));
  assert.equal(readFileSync(path.join(`${remoteRoot}-prod`, 'releases', productionRelease, 'index.html'), 'utf8'), '<h1>release two</h1>');
  assert.equal(live(), first, 'staging is unchanged');
  pass('DEP-0001 production has its own server, login, build and empty variables, and needs its name typed; staging is unchanged');

  // History survives a reload.
  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench again');
  await openDeploy('host');
  await choose('Deployment target', stored.id);
  // The panels above it are still loading and move it; click until it is open.
  const history = `[...document.querySelectorAll('[data-vps-deploy] details summary')].find((el) => el.textContent.startsWith('History'))`;
  for (let attempt = 0; attempt < 10 && !(await driver.evaluate(`!!${history}?.parentElement.open`)); attempt++) {
    await click(history, 'history');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await driver.waitFor(`(document.querySelector('[data-vps-deploy]')?.innerText.match(/approved .* for ${ssh.username}@/g) ?? []).length === 4`, 'approvals in the history', 20000);
  pass('DEP-0003 the approval, its target and the checksum stay in the history after a reload');

  if (!flutter) { console.log('SKIP: Flutter is not installed'); return; }
  const app = path.join(work, 'vf_sample');
  execFileSync(flutter, ['--suppress-analytics', 'create', '--offline', '--platforms=web,android', '--org', 'com.example', app], {
    stdio: 'ignore', timeout: 170000, shell: process.platform === 'win32' && /\.bat$/i.test(flutter),
  });
  // Written by hand: with ios, `flutter create` looks up the signing identities in the user's keychain, which no test may do.
  await fs.mkdir(path.join(app, 'ios', 'Runner.xcodeproj'), { recursive: true });
  await fs.mkdir(path.join(app, 'ios', 'Runner'));
  await fs.writeFile(path.join(app, 'ios', 'Runner.xcodeproj', 'project.pbxproj'), 'PRODUCT_BUNDLE_IDENTIFIER = com.example.vfSample;\nIPHONEOS_DEPLOYMENT_TARGET = 13.0;\n');
  await fs.writeFile(path.join(app, 'ios', 'Runner', 'Info.plist'), '<key>CFBundleDisplayName</key>\n<string>Vf Sample</string>\n');
  await createTarget({ 'Target name': `${prefix} flutter`, Environment: 'staging', 'Project folder': app, 'Server folder': path.join(work, 'server', 'flutter') });
  await click(button('Flutter Web'), 'Flutter Web preset');
  assert.deepEqual(await driver.evaluate(`['Build command', 'Output folder'].map((label) => document.querySelector('[aria-label="' + label + '"]').value)`), ['flutter build web --release', 'build/web']);
  // No network in this test: the packages were resolved from the local cache by flutter create.
  await fill('Build command', 'flutter --suppress-analytics build web --release --no-pub');
  await click(button('Save target'), 'Save target');
  await waitText(path.join(work, 'server', 'flutter').replaceAll('\\', '/'), 'Flutter target');
  const checks = (platform) => driver.evaluate(`Object.fromEntries([...document.querySelectorAll('[data-release-platform=${platform}] [data-release-check]')].map((el) => [el.dataset.releaseCheck, el.dataset.state]))`);
  await driver.waitFor(`document.querySelectorAll('[data-release-platform]').length === 3`, 'release checks', 30000);
  const android = await checks('android');
  assert.equal(android['application-id'], 'todo');
  assert.equal(android.signing, 'todo', 'the template signs releases with the debug key');
  const ios = await checks('ios');
  assert.equal(ios['bundle-id'], 'todo');
  assert.equal(ios.team, 'todo');
  await click(`document.querySelector('[data-release-platform=android] summary')`, 'Android checks');
  await driver.screenshot('deploy-flutter-checks');
  pass('DEP-0007/DEP-0008 Android and iOS prerequisites of a new project are listed from its files, with what to do');

  await build('succeeded', 600000);
  await driver.waitFor(`document.querySelector('[data-release-platform=web] [data-release-check=output]')?.dataset.state === 'ok'`, 'web output check', 20000);
  await review();
  await accept();
  await finished('deploy');
  const flutterRoot = path.join(work, 'server', 'flutter');
  const flutterRelease = path.basename(readlinkSync(path.join(flutterRoot, 'current')));
  const site = path.join(flutterRoot, 'releases', flutterRelease);
  const server = http.createServer(async (request, response) => {
    try { response.end(await fs.readFile(path.join(site, request.url === '/' ? 'index.html' : path.normalize(request.url)))); } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const at = `http://127.0.0.1:${server.address().port}`;
    const read = async (file) => { const response = await fetch(`${at}/${file}`); assert.equal(response.status, 200, file); return response.text(); };
    assert.match(await read(''), /<base href="\/">[\s\S]*flutter_bootstrap\.js/);
    assert.ok((await read('main.dart.js')).length > 500000, 'a compiled release');
    assert.equal(JSON.parse(await read('version.json')).app_name, 'vf_sample');
  } finally { server.closeAllConnections(); server.close(); }
  pass('DEP-0006 a real Flutter Web release is built, kept with its checksum and prepared on its staging target');
}, cleanup);
