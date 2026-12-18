// End-to-end Docker Workbench check against a real Electron window and a real Docker engine.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-docker-e2e.mjs [screenshot-directory] [--context orbstack] [--from-stopped] [--readiness-only]
// --from-stopped stops the selected provider first (OrbStack only) and starts it again from the GUI's engine-stopped card.
// --readiness-only checks the context selector and the readiness card of whatever state the engine is in (it never starts or
// stops an engine and creates no resources), so it also runs while the engine is stopped or with a non-OrbStack provider.
// --no-pull skips the download step and expects a local nginx:alpine image.
// Every resource it creates is named vibeforge-test-* (or is the example Compose project vibeforge-test-stack) and is removed at
// the end, also on failure. Images that existed before the run are never removed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const args = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const shots = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : undefined;
const context = option('--context') ?? 'orbstack';
const fromStopped = args.includes('--from-stopped');
const readinessOnly = args.includes('--readiness-only');
const noPull = args.includes('--no-pull');
const root = path.resolve(import.meta.dirname, '..');
const stackDir = path.join(root, 'docs', 'overview', 'evidence', 'acceptance', 'docker-workbench', 'example-stack');
const stackFile = path.join(stackDir, 'compose.yaml');
const names = { image: 'vibeforge-test/nginx:e2e', container: 'vibeforge-test-web', volume: 'vibeforge-test-vol', network: 'vibeforge-test-net', project: 'vibeforge-test-stack' };
const webPort = 18082;
const stackPort = 18081;

function docker(...command) {
  return execFileSync('docker', ['--context', context, ...command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function quiet(...command) {
  try { return docker(...command); } catch { return ''; }
}
const imageRefs = () => new Set(quiet('image', 'ls', '--format', '{{.Repository}}:{{.Tag}}').split('\n').filter(Boolean));

function cleanup(preexisting) {
  quiet('compose', '-f', stackFile, '-p', names.project, '--profile', 'tools', 'down', '--volumes', '--remove-orphans');
  quiet('container', 'rm', '--force', names.container);
  quiet('network', 'rm', names.network);
  quiet('volume', 'rm', names.volume);
  quiet('image', 'rm', names.image);
  if (preexisting && !preexisting.has('nginx:alpine')) quiet('image', 'rm', 'nginx:alpine');
}

const preexisting = readinessOnly ? null : imageRefs();
const globalContext = execFileSync('docker', ['context', 'show'], { encoding: 'utf8' }).trim();
if (!readinessOnly) {
  cleanup(null);
  assert.equal(quiet('container', 'ls', '--all', '--filter', 'name=vibeforge-test-', '--format', '{{.Names}}'), '', 'Leftover vibeforge-test containers exist.');
}
if (fromStopped) execFileSync('orb', ['stop'], { stdio: 'ignore' });

const http = async (port) => {
  // A container counts as started before its server listens, so the first connections may be refused.
  let response;
  for (let attempt = 0; !response; attempt++) {
    try { response = await fetch(`http://127.0.0.1:${port}/`); } catch (error) {
      if (attempt >= 40) throw error;
      await delay(250);
    }
  }
  return { status: response.status, text: await response.text() };
};

await journeys('Docker', launchWorkspace({ project: stackDir, shots }), async (driver, pass) => {
  const exists = (selector) => driver.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  const text = (selector) => driver.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const click = async (selector) => {
    // Row actions stay disabled while the previous action refreshes the list.
    await driver.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el && !el.disabled; })()`, `${selector} enabled`);
    await driver.click(await driver.center(selector));
  };
  const clickText = async (selector, label) => driver.click(await driver.centerOfText(selector, label));
  const fill = async (selector, value) => {
    await click(selector);
    await driver.replaceFocused(value);
  };
  const choose = (selector, value) => driver.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
  const waitText = (selector, needle, label, timeout = 30000) => driver.waitFor(`(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').includes(${JSON.stringify(needle)})`, label, timeout);
  const section = async (name) => {
    await click(`[data-docker-section="${name}"]`);
    await driver.waitFor(`document.querySelector('[data-docker-section="${name}"]')?.getAttribute('aria-selected') === 'true'`, `${name} section`);
  };
  /** Confirm the open dialog after checking that it names the context and every resource. */
  const confirmDialog = async (resources, { option = false } = {}) => {
    await driver.waitFor('Boolean(document.querySelector("[data-docker-confirm]"))', 'confirmation dialog');
    const dialog = await text('[data-docker-confirm]');
    assert.ok(dialog.includes(`Context: ${context}`), `The confirmation names the context: ${dialog}`);
    for (const resource of resources) assert.ok(dialog.includes(resource), `The confirmation names ${resource}: ${dialog}`);
    if (option) await click('[data-docker-confirm] input[type="checkbox"]');
    await click('[data-docker-confirm-accept]');
    await driver.waitFor('!document.querySelector("[data-docker-confirm]")', 'confirmation closed');
  };
  const containerState = (name) => driver.evaluate(`document.querySelector('[data-docker-container="${name}"] [data-docker-state]')?.dataset.dockerState ?? null`);
  const waitState = (name, state, timeout = 30000) => driver.waitFor(`document.querySelector('[data-docker-container="${name}"] [data-docker-state]')?.dataset.dockerState === ${JSON.stringify(state)}`, `${name} ${state}`, timeout);

  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]")) && Boolean(document.querySelector("[data-docker-readiness]"))', 'Docker Workbench');
  await choose('select[aria-label="Docker context for VibeForge"]', context);
  if (readinessOnly) {
    const state = () => driver.evaluate('document.querySelector("[data-docker-readiness]")?.dataset.dockerReadiness ?? null');
    await driver.waitFor('!document.querySelector("[role=status]")?.textContent?.includes("Checking Docker")', 'readiness settled', 30000);
    await delay(500);
    const options = await driver.evaluate('[...document.querySelectorAll(\'select[aria-label="Docker context for VibeForge"] option\')].map((o) => o.textContent)');
    assert.ok(options.some((label) => label.startsWith(context)), `The selector lists ${context}: ${options.join(' | ')}`);
    pass(`The context selector lists Docker contexts with their provider (${options.join(' | ')})`);
    const current = await state();
    if (current === 'ready') {
      assert.match(await text('[data-docker-readiness]'), / · Engine \d+/);
      pass(`Context ${context} reports a ready engine`);
    } else {
      const card = await text('[data-docker-readiness]');
      assert.match(card, /Engine stopped|Docker CLI not found|No Docker engine found|Permission denied|Context unavailable|Engine not responding|Engine error/);
      assert.match(card, /Provider|Choose an engine to install/);
      const plan = await driver.evaluate('Boolean(document.querySelector("[data-docker-start-engine]"))');
      const commands = await driver.evaluate('Boolean(document.querySelector("[data-docker-commands]"))');
      assert.ok(current !== 'engine-stopped' || plan || commands, 'A stopped engine offers a start button or the exact commands to run.');
      if (plan) assert.match(card, /VibeForge can start .+ with .+It runs as your user/);
      pass(`The ${current} card names the provider and offers ${plan ? 'a provider-specific Start button' : commands ? 'the exact start commands' : 'next steps'}`);
      const guidance = await driver.evaluate('document.querySelector("[data-docker-guidance]")?.textContent ?? ""');
      assert.ok(guidance.length > 0, 'The card includes guidance (other engines, installed providers or install options).');
      const alternative = await driver.evaluate('document.querySelector("[data-docker-use-target]")?.dataset.dockerUseTarget ?? null');
      if (alternative) {
        await click(`[data-docker-use-target="${alternative}"]`);
        await driver.waitFor(`document.querySelector('select[aria-label="Docker context for VibeForge"]')?.value === ${JSON.stringify(alternative)}`, 'switched engine', 10000);
        await driver.waitFor('Boolean(document.querySelector("[data-docker-readiness]"))', 'readiness for the other engine', 30000);
        pass(`"Use in VibeForge" switches this workbench to ${alternative}`);
        await choose('select[aria-label="Docker context for VibeForge"]', context);
        await driver.waitFor('Boolean(document.querySelector("[data-docker-readiness]"))', 'readiness restored', 30000);
      }
      await clickText('button', 'Check again');
      await driver.waitFor('Boolean(document.querySelector("[data-docker-readiness]"))', 'readiness after check again', 30000);
      assert.equal(await state(), current, 'Check again re-runs readiness without changing the engine.');
      await driver.screenshot('00-readiness-card');
      pass('Check again re-runs readiness and leaves the engine untouched');
    }
    assert.equal(execFileSync('docker', ['context', 'show'], { encoding: 'utf8' }).trim(), globalContext, 'The global Docker context is unchanged.');
    pass('The global Docker context is unchanged');
    return;
  }
  if (fromStopped) {
    await driver.waitFor('document.querySelector("[data-docker-readiness]")?.dataset.dockerReadiness === "engine-stopped"', 'engine-stopped card', 30000);
    const card = await text('[data-docker-readiness]');
    assert.match(card, /Engine stopped/);
    assert.match(card, /orb start/);
    await driver.screenshot('01-engine-stopped');
    pass('Readiness reports the stopped OrbStack engine with its real start command');
    await click('[data-docker-start-engine]');
    await driver.waitFor('document.querySelector("[data-docker-readiness]")?.dataset.dockerReadiness === "ready"', 'engine ready after start', 150000);
    pass('Start OrbStack from the engine-stopped card brings the engine to ready');
  }
  await driver.waitFor('document.querySelector("[data-docker-readiness]")?.dataset.dockerReadiness === "ready"', 'engine ready', 30000);
  assert.match(await text('[data-docker-readiness]'), / · Engine \d+/);
  await fill('input[aria-label="Filter containers"]', 'vibeforge-test');
  await driver.screenshot('02-ready-containers');
  pass(`Context ${context} is selected inside VibeForge only and reports a ready engine`);
  assert.equal(execFileSync('docker', ['context', 'show'], { encoding: 'utf8' }).trim(), globalContext, 'The global Docker context is unchanged.');

  // Images: pull, tag, history.
  await section('Images');
  await fill('input[aria-label="Filter images"]', 'nginx:alpine');
  if (!noPull) {
    await fill('input[aria-label="Image to pull"]', 'nginx:alpine');
    await clickText('button', 'Pull');
    await driver.waitFor('(document.querySelector("[data-docker-pull] h3")?.textContent ?? "").includes("complete")', 'pull complete', 180000);
    assert.match(await text('[data-docker-pull] [data-docker-log]'), /nginx:alpine|Status: (Downloaded newer image|Image is up to date)/);
    await driver.screenshot('03-image-pull');
    await clickText('[data-docker-pull] button', 'Close');
  }
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-image="nginx:alpine"]\'))', 'pulled image listed', 20000);
  pass(noPull ? 'The local nginx:alpine is in the image list (no download)' : 'Pull nginx:alpine with streamed progress and see it in the image list');
  await click('button[aria-label="Tag nginx:alpine"]');
  await fill('input[aria-label="New tag"]', names.image);
  await clickText('button', 'Create tag');
  await fill('input[aria-label="Filter images"]', 'vibeforge-test');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-image="${names.image}"]'))`, 'tagged image listed', 20000);
  assert.ok(docker('image', 'inspect', names.image, '--format', '{{.Id}}').startsWith('sha256:'));
  await click(`button[aria-label="History of ${names.image}"]`);
  await driver.waitFor('document.querySelectorAll("[data-docker-image-history] li").length > 2', 'image layer history');
  await driver.screenshot('04-image-tag-history');
  pass('Tag the image and inspect its layer history');

  // Containers: create from the form, inspect, logs, stats, exec, lifecycle.
  await section('Containers');
  await fill('input[aria-label="Filter containers"]', 'vibeforge-test');
  await click('[data-docker-new-container]');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-create-dialog]"))', 'create dialog');
  await fill('[data-docker-create-dialog] input[name="image"]', names.image);
  await fill('[data-docker-create-dialog] input[name="name"]', names.container);
  await clickText('[data-docker-create-dialog] button', 'Add port');
  await fill('input[aria-label="Host port 1"]', String(webPort));
  await fill('input[aria-label="Container port 1"]', '80');
  await clickText('[data-docker-create-dialog] button', 'Add variable');
  await fill('input[aria-label="Variable name 1"]', 'APP_MODE');
  await fill('input[aria-label="Variable value 1"]', 'demo');
  await clickText('[data-docker-create-dialog] button', 'Add variable');
  await fill('input[aria-label="Variable name 2"]', 'API_TOKEN');
  await fill('input[aria-label="Variable value 2"]', 'local-test-only');
  assert.equal(await driver.evaluate('document.querySelector(\'input[aria-label="Variable value 2"]\').type'), 'password');
  await clickText('[data-docker-create-dialog] button', 'Add mount');
  await fill('input[aria-label="Mount source 1"]', names.volume);
  await fill('input[aria-label="Mount target 1"]', '/data');
  await clickText('[data-docker-create-dialog] button', 'Add label');
  await fill('input[aria-label="Label key 1"]', 'vibeforge.test');
  await fill('input[aria-label="Label value 1"]', '1');
  await choose('[data-docker-create-dialog] select[name="restart"]', 'unless-stopped');
  await driver.screenshot('05-create-container-form');
  await click('[data-docker-create-submit]');
  await driver.waitFor('!document.querySelector("[data-docker-create-dialog]")', 'container created', 60000);
  await waitState(names.container, 'running');
  const inspected = JSON.parse(docker('container', 'inspect', names.container))[0];
  assert.equal(inspected.HostConfig.RestartPolicy.Name, 'unless-stopped');
  assert.equal(inspected.Config.Labels['vibeforge.test'], '1');
  assert.deepEqual(inspected.HostConfig.PortBindings['80/tcp'], [{ HostIp: '127.0.0.1', HostPort: String(webPort) }]);
  assert.ok(inspected.Mounts.some((mount) => mount.Name === names.volume && mount.Destination === '/data'));
  pass('Create and start a container from the form with port, env, volume, label and restart policy');

  await driver.waitFor(`Boolean(document.querySelector('[data-docker-open-port="http://localhost:${webPort}"]'))`, 'open-port link');
  const served = await http(webPort);
  assert.equal(served.status, 200);
  assert.match(served.text, /nginx/i);
  await driver.screenshot('06-container-overview');
  pass('Inspector shows the published port with a working Open in browser link');

  await click('[data-docker-inspector-tab="Environment"]');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-env]"))', 'environment');
  const env = await text('[data-docker-env]');
  assert.match(env, /APP_MODE\s*demo/);
  assert.match(env, /API_TOKEN••••••masked/);
  assert.doesNotMatch(env, /local-test-only/);
  await driver.screenshot('07-container-env-masked');
  pass('Environment tab masks the secret-looking variable');

  await click('[data-docker-inspector-tab="Logs"]');
  await waitText('[data-docker-log]', 'GET / HTTP', 'request in streamed logs');
  await http(webPort);
  await driver.waitFor('(document.querySelector("[data-docker-log]")?.textContent.match(/GET \\/ HTTP/g) ?? []).length >= 2', 'followed log line', 15000);
  await fill('input[aria-label^="Search"]', 'GET / HTTP');
  await driver.waitFor('/\\d+ of \\d+ lines match/.test(document.querySelector("[data-docker-log]")?.parentElement?.textContent ?? "")', 'log search count');
  await driver.screenshot('08-container-logs');
  pass('Logs follow new requests and search filters the bounded buffer');

  await click('[data-docker-inspector-tab="Stats"]');
  await driver.waitFor('/%/.test(document.querySelector("[data-docker-cpu]")?.textContent ?? "")', 'live CPU sample', 20000);
  await driver.screenshot('09-container-stats');
  pass('Stats tab streams real CPU and memory counters');

  await click('[data-docker-inspector-tab="Exec"]');
  await fill('input[aria-label="Command to run in the container"]', 'sh -c "cat /etc/os-release | head -n 1; ls /data"');
  await click('[role="tabpanel"][aria-label="Exec"] button[type="submit"]');
  await waitText('[data-docker-exec-output]', 'Alpine', 'exec output');
  assert.match(await text('[data-docker-exec-output]'), /exit 0/);
  await driver.screenshot('10-container-exec');
  pass('Exec runs a command in the container and shows its output and exit code');

  await click(`button[aria-label="Pause ${names.container}"]`);
  await waitState(names.container, 'paused');
  await click(`button[aria-label="Resume ${names.container}"]`);
  await waitState(names.container, 'running');
  await click(`button[aria-label="Restart ${names.container}"]`);
  await confirmDialog([names.container]);
  await driver.waitFor(`[...document.querySelectorAll('[role="status"]')].some((el) => el.textContent.includes('Restarted ${names.container}'))`, 'restarted', 30000);
  await waitState(names.container, 'running');
  await click(`button[aria-label="Stop ${names.container}"]`);
  await confirmDialog([names.container]);
  await waitState(names.container, 'exited', 30000);
  await driver.screenshot('11-container-stopped');
  await click(`button[aria-label="Start ${names.container}"]`);
  await waitState(names.container, 'running');
  await click(`button[aria-label="Remove ${names.container}"]`);
  await confirmDialog([names.container], { option: true });
  await driver.waitFor(`!document.querySelector('[data-docker-container="${names.container}"]')`, 'container removed', 30000);
  assert.equal(quiet('container', 'inspect', names.container), '');
  pass('Pause, resume, restart, stop, start and force-remove with confirmations naming context and container');

  // Volumes: the container left its named volume behind; inspect and delete it, then create and delete another.
  await section('Volumes');
  await fill('input[aria-label="Filter volumes"]', 'vibeforge-test');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-volume="${names.volume}"]'))`, 'container volume listed');
  await clickText(`[data-docker-volume="${names.volume}"] button`, names.volume);
  await waitText('[data-docker-volume-details]', 'No containers', 'volume details');
  await driver.screenshot('12-volume-inspect');
  await click(`button[aria-label="Delete volume ${names.volume}"]`);
  await confirmDialog([names.volume]);
  await driver.waitFor(`!document.querySelector('[data-docker-volume="${names.volume}"]')`, 'volume deleted', 20000);
  await fill('input[aria-label="New volume name"]', `${names.volume}-2`);
  await clickText('button', 'Create volume');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-volume="${names.volume}-2"]'))`, 'volume created');
  assert.match(docker('volume', 'inspect', `${names.volume}-2`, '--format', '{{json .Labels}}'), /vibeforge.created-by/);
  await click(`button[aria-label="Delete volume ${names.volume}-2"]`);
  await confirmDialog([`${names.volume}-2`]);
  await driver.waitFor(`!document.querySelector('[data-docker-volume="${names.volume}-2"]')`, 'second volume deleted', 20000);
  pass('Create, inspect and delete volumes with confirmation');

  // Compose: scan, validate, profile, up, logs, restart; networks connect while the stack runs; then down.
  await section('Compose');
  // A home-relative path keeps the account name out of the screenshots.
  const home = process.env.HOME ?? '';
  await fill('input[aria-label="Folder to scan for Compose files"]', home && stackDir.startsWith(home) ? `~${stackDir.slice(home.length)}` : stackDir);
  await clickText('button', 'Scan');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-compose-valid]"))', 'valid compose file', 30000);
  assert.match(await text('[data-docker-compose-valid]'), /3 services/);
  await clickText('label', 'tools');
  await driver.screenshot('13-compose-validated');
  await click('[data-docker-compose-up]');
  await driver.waitFor('(document.querySelector(\'[data-docker-compose-output="compose-up"] h3\')?.textContent ?? "").includes("finished")', 'compose up finished', 240000);
  await driver.waitFor('document.querySelector(\'[data-docker-compose-service="web"] [data-docker-compose-state]\')?.dataset.dockerComposeState === "running"', 'web running', 30000);
  assert.equal(await driver.evaluate('document.querySelector(\'[data-docker-compose-service="db-check"] [data-docker-compose-state]\')?.dataset.dockerComposeState'), 'running');
  const page = await http(stackPort);
  assert.match(page.text, /VibeForge Docker Workbench test stack/);
  await driver.screenshot('14-compose-up');
  pass('Compose up with the tools profile starts web, db and db-check; nginx serves the fixture page');

  await choose('select[aria-label="Service for restart and logs"]', 'db-check');
  await click('[data-docker-compose-logs]');
  await waitText('[data-docker-compose-output="compose-logs"] [data-docker-log]', 'database ready', 'compose service logs', 30000);
  await driver.screenshot('15-compose-logs');
  await clickText('[data-docker-compose-output="compose-logs"] button', 'Stop');
  await choose('select[aria-label="Service for restart and logs"]', 'web');
  await clickText('button', 'Restart');
  await driver.waitFor('[...document.querySelectorAll("[role=status]")].some((el) => el.textContent.includes("Restarted web"))', 'service restarted', 60000);
  pass('Compose logs follow one service and restart restarts one service');

  await section('Containers');
  await fill('input[aria-label="Filter containers"]', 'vibeforge-test');
  await driver.waitFor(`Boolean(document.querySelector('button[aria-label^="Compose project ${names.project}"]'))`, 'compose group in container list');
  await driver.screenshot('16-containers-grouped');
  pass('Container list groups the stack under its Compose project');

  await section('Networks');
  await fill('input[aria-label="Filter networks"]', 'vibeforge-test');
  await fill('input[aria-label="New network name"]', names.network);
  await clickText('button', 'Create network');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-network="${names.network}"]'))`, 'network created');
  await clickText(`[data-docker-network="${names.network}"] button`, names.network);
  await driver.waitFor('Boolean(document.querySelector("[data-docker-network-details]"))', 'network details');
  await choose('select[aria-label="Container to connect"]', `${names.project}-web-1`);
  await clickText('button', 'Connect');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-network-member="${names.project}-web-1"]'))`, 'container connected', 20000);
  assert.match(docker('container', 'inspect', `${names.project}-web-1`, '--format', '{{json .NetworkSettings.Networks}}'), new RegExp(names.network));
  await driver.screenshot('17-network-connected');
  await clickText(`[data-docker-network-member="${names.project}-web-1"] button`, 'Disconnect');
  await confirmDialog([`${names.project}-web-1 from ${names.network}`]);
  await driver.waitFor(`!document.querySelector('[data-docker-network-member="${names.project}-web-1"]')`, 'container disconnected', 20000);
  await click(`button[aria-label="Remove network ${names.network}"]`);
  await confirmDialog([names.network]);
  await driver.waitFor(`!document.querySelector('[data-docker-network="${names.network}"]')`, 'network removed', 20000);
  pass('Create a network, connect and disconnect a stack container, and remove the network');

  await section('System');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-disk-usage]"))', 'disk usage', 30000);
  await fill('input[aria-label="Label filter for cleanup"]', 'vibeforge.test=1');
  await clickText('button', 'Find unused');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-cleanup]"))', 'cleanup candidates', 30000);
  await clickText('button', 'Watch events');
  await driver.waitFor('[...document.querySelectorAll("[data-docker-events] ol li")].some((li) => /start|create|connect/.test(li.textContent))', 'engine events', 20000);
  await driver.screenshot('18-system-usage-events');
  await clickText('button', 'Stop events');
  pass('System shows disk usage, label-filtered cleanup candidates and the live event stream');

  await section('Compose');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-compose-down]"))', 'compose project restored');
  await click('[data-docker-compose-down]');
  await confirmDialog([`Compose project ${names.project}`, `${names.project}-db-1`], { option: true });
  await driver.waitFor('document.querySelector(\'[data-docker-compose-service="web"] [data-docker-compose-state]\')?.dataset.dockerComposeState === "not created"', 'stack down', 120000);
  assert.equal(quiet('container', 'ls', '--all', '--filter', `label=com.docker.compose.project=${names.project}`, '--format', '{{.Names}}'), '');
  assert.equal(quiet('volume', 'ls', '--filter', `label=com.docker.compose.project=${names.project}`, '--format', '{{.Name}}'), '');
  await driver.screenshot('19-compose-down');
  pass('Compose down with volumes removes every stack container and volume after confirmation');

  // Images: remove the tag, and the pulled image when it was not already present.
  await section('Images');
  await fill('input[aria-label="Filter images"]', 'vibeforge-test');
  await click(`button[aria-label="Remove ${names.image}"]`);
  await confirmDialog([names.image]);
  await driver.waitFor(`!document.querySelector('[data-docker-image="${names.image}"]')`, 'tag removed', 30000);
  if (!preexisting.has('nginx:alpine')) {
    await fill('input[aria-label="Filter images"]', 'nginx:alpine');
    await click('button[aria-label="Remove nginx:alpine"]');
    await confirmDialog(['nginx:alpine']);
    await driver.waitFor('!document.querySelector(\'[data-docker-image="nginx:alpine"]\')', 'pulled image removed', 30000);
  }
  await driver.screenshot('20-images-cleaned');
  pass('Remove the test tag and the pulled image with confirmation');

  assert.equal(execFileSync('docker', ['context', 'show'], { encoding: 'utf8' }).trim(), globalContext, 'The global Docker context is still unchanged.');
  await delay(100);
}, () => (readinessOnly ? undefined : cleanup(preexisting)));
