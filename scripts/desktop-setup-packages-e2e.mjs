// SETUP-0002 GUI acceptance: Setup → Packages in Electron with real mouse and keyboard input.
// Usage: node scripts/desktop-setup-packages-e2e.mjs   (needs the isolated dev server on 127.0.0.1:3456)
// Works offline in a throwaway npm project whose dependencies are local path packages (file:../libs/…), so the real npm
// on this computer resolves them without the network. No install scripts run; the project folder is removed afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

const removeCredentialShim = isolateThisProcess({ keep: ['docker', 'npm', 'node'] });
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-packages-e2e-'));
const project = path.join(work, 'packages-app');
const json = (file, value) => fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
async function localPackage(folder, name, version) {
  await fs.mkdir(folder, { recursive: true });
  await json(path.join(folder, 'package.json'), { name, version });
  await fs.writeFile(path.join(folder, 'index.js'), 'module.exports = 1;\n');
}
await localPackage(path.join(work, 'libs', 'shared'), 'shared', '1.4.0');
await localPackage(path.join(work, 'libs', 'shared-next'), 'shared', '2.0.0');
await localPackage(project, 'packages-app', '1.0.0');
const manifest = () => fs.readFile(path.join(project, 'package.json'), 'utf8');
const original = await manifest();

async function cleanup() {
  await fs.rm(work, { recursive: true, force: true });
  removeCredentialShim();
}

await journeys('Setup packages', launchWorkspace({ project }), async (driver, pass) => {
  const q = JSON.stringify;
  const click = async (selector) => {
    await driver.waitFor(`(() => { const el = document.querySelector(${q(selector)}); return el && !el.disabled; })()`, `${selector} enabled`, 30000);
    await driver.click(await driver.center(selector));
  };
  const clickText = async (selector, label) => {
    await driver.waitFor(`[...document.querySelectorAll(${q(selector)})].some((el) => el.textContent.trim() === ${q(label)} && !el.disabled)`, `${label} enabled`, 30000);
    await driver.click(await driver.centerOfText(selector, label));
  };
  const fill = async (selector, value) => { await click(selector); await driver.replaceFocused(value); };
  const choose = (selector, value) => driver.evaluate(`(() => {
    const el = document.querySelector(${q(selector)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${q(value)});
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
  const text = (selector) => driver.evaluate(`document.querySelector(${q(selector)})?.innerText ?? ''`);
  const preview = async () => {
    await clickText('[data-setup-packages] form button', 'Preview');
    await driver.waitFor(`!!document.querySelector('[data-package-preview]') || !!document.querySelector('[data-setup-packages] [role="alert"]')`, 'preview', 90000);
    const failure = await text('[data-setup-packages] [role="alert"]');
    assert.equal(failure, '', `preview failed: ${failure}`);
  };

  await driver.open('/setup', `!!document.querySelector('[data-setup-tab="packages"]')`, 'Setup');
  await click('[data-setup-tab="packages"]');
  await driver.waitFor(`document.querySelector('[data-setup-packages]')?.innerText.includes('· npm')`, 'npm detected', 30000);
  assert.ok((await text('[data-setup-packages]')).includes(project), 'the open project is the target');
  pass('Packages tab shows the open project and detects npm');

  await choose('select[aria-label="Package change"]', 'add');
  await fill('input[aria-label="Package name"]', 'shared');
  await fill('input[aria-label="Package version"]', 'file:../libs/shared');
  await preview();
  const diff = await text('pre[aria-label="Manifest changes"]');
  assert.match(diff, /\+ .*"shared": "file:\.\.\/libs\/shared"/);
  assert.match(await text('table[aria-label="Locked version changes"]'), /shared\s+—\s+1\.4\.0/);
  assert.match(await text('[data-package-preview]'), /Files to write: package\.json, package-lock\.json|Files to write: package-lock\.json, package\.json/);
  assert.equal(await manifest(), original, 'the preview did not touch the project');
  assert.ok(!existsSync(path.join(project, 'package-lock.json')));
  pass('Preview of adding a local package shows the manifest diff and locked version without writing anything');

  await clickText('[data-package-preview] button', 'Apply changes');
  await driver.waitFor(`document.querySelector('[data-setup-packages] [role="status"]')?.innerText.includes('Wrote')`, 'applied', 30000);
  const status = await text('[data-setup-packages] [role="status"]');
  assert.match(status, /Run npm install to download the packages/);
  assert.equal(JSON.parse(await manifest()).dependencies.shared, 'file:../libs/shared');
  const lock = JSON.parse(await fs.readFile(path.join(project, 'package-lock.json'), 'utf8')).packages;
  assert.deepEqual([lock['node_modules/shared'].link, lock['../libs/shared'].version], [true, '1.4.0']);
  const backup = /Backup: (.+?)\. Run/.exec(status)?.[1];
  assert.ok(backup && backup.startsWith(path.join(project, '.vibeforge', 'package-backups')), status);
  assert.equal(await fs.readFile(path.join(backup, 'package.json'), 'utf8'), original, 'the previous manifest is backed up');
  assert.ok(!existsSync(path.join(project, 'node_modules')), 'no install and no install scripts ran');
  pass('Apply writes exactly the previewed manifest and lockfile, backs up the previous files and runs no install');

  // A major upgrade must be approved explicitly.
  await fill('input[aria-label="Package version"]', 'file:../libs/shared-next');
  await preview();
  assert.match(await text('table[aria-label="Locked version changes"]'), /shared\s+1\.4\.0\s+2\.0\.0 \(major\)/);
  assert.ok(await driver.evaluate(`[...document.querySelectorAll('[data-package-preview] button')].find((b) => b.textContent.trim() === 'Apply changes').disabled`), 'apply is blocked until the major upgrade is approved');
  await driver.click(await driver.centerOfText('[data-package-preview] label', 'Approve 1 major-version upgrade(s); they can include breaking changes.'));
  await clickText('[data-package-preview] button', 'Apply changes');
  await driver.waitFor(`document.querySelector('[data-setup-packages] [role="status"]')?.innerText.includes('Wrote')`, 'major applied', 30000);
  assert.equal(JSON.parse(await manifest()).dependencies.shared, 'file:../libs/shared-next');
  pass('A major-version change is marked and can only be applied after explicit approval');

  // A preview is refused when the project changed after it was taken.
  await choose('select[aria-label="Package change"]', 'remove');
  await fill('input[aria-label="Package name"]', 'shared');
  await preview();
  assert.match(await text('pre[aria-label="Manifest changes"]'), /- .*"shared"/);
  const changed = (await manifest()).replace('"1.0.0"', '"1.0.1"');
  await fs.writeFile(path.join(project, 'package.json'), changed);
  await clickText('[data-package-preview] button', 'Apply changes');
  await driver.waitFor(`/changed after the preview/.test(document.querySelector('[data-setup-packages] [role="alert"]')?.innerText ?? '')`, 'stale preview refused', 30000);
  assert.equal(await manifest(), changed, 'the external edit is kept');
  pass('A stale preview is refused and an external edit to the manifest is preserved');

  await fill('input[aria-label="Package name"]', 'bad name; rm -rf /');
  await clickText('[data-setup-packages] form button', 'Preview');
  await driver.waitFor(`/valid package name/.test(document.querySelector('[data-setup-packages] [role="alert"]')?.innerText ?? '')`, 'invalid name refused', 30000);
  pass('An invalid package name is refused before anything runs');
}, cleanup);
