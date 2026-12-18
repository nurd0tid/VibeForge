// Track H — Settings > About, driven in the real Electron window with real mouse and keyboard input.
// Usage: with the dev server on 127.0.0.1:3456,
//   node scripts/desktop-about-e2e.mjs [screenshot-directory]
// Checks: version and creator credit, the full MIT text in "View license" equals /LICENSE, the
// third-party notices dialog loads, filters, and expands a package to its license text, Escape closes
// both dialogs, and the repository link targets the official repository in a new (external) window.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-about-'));
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const license = await fs.readFile(path.join(root, 'LICENSE'), 'utf8');
const list = JSON.parse(await fs.readFile(path.join(root, 'src/features/about/third-party.generated.json'), 'utf8'));

// Cards above About (NocoDB status, MCP list, resource usage) load asynchronously and move it, so
// a click is aimed only once the target stopped moving and is the topmost element at that point.
async function clickStable(d, selector, text, opened) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const a = await d.centerOfText(selector, text);
    await delay(400);
    const b = await d.centerOfText(selector, text);
    if (a.x !== b.x || a.y !== b.y) continue;
    const hit = await d.evaluate(`(() => { const el = document.elementFromPoint(${b.x}, ${b.y}); return Boolean(el && [...document.querySelectorAll(${JSON.stringify(selector)})].some((t) => t.contains(el) && t.textContent.includes(${JSON.stringify(text)}))); })()`);
    if (!hit) continue;
    await d.click(b);
    try { await d.waitFor(opened, `${text} opened`, 5000); return; } catch { /* retry */ }
  }
  throw new Error(`Could not open ${text}`);
}

await journeys('About', launchWorkspace({ project: workspace, shots }), async (d, pass) => {
  await d.open('/settings', 'Boolean(document.querySelector("[data-testid=settings-about]"))', 'Settings About card');
  await d.page.evaluate('document.querySelector("[data-testid=settings-about]").scrollIntoView({ block: "end", behavior: "instant" }); true');
  await delay(300);
  const about = await d.evaluate('document.querySelector("[data-testid=settings-about]").innerText');
  assert.equal(await d.evaluate('document.querySelector("[data-testid=about-version]").textContent'), pkg.version);
  assert.match(about, /Muhamad Nur \(nurd0tid\)/);
  assert.match(about, /MIT License/);
  await d.screenshot('about-card');
  pass(`About shows VibeForge ${pkg.version}, creator credit and MIT License`);

  await clickStable(d, '[data-testid=settings-about] button', 'View license', 'Boolean(document.querySelector("[data-testid=about-license-dialog] pre"))');
  assert.equal(await d.evaluate('document.querySelector("[data-testid=about-license-dialog] pre").textContent'), license);
  await delay(250);
  await d.screenshot('about-license-dialog');
  await d.press('Escape');
  await d.waitFor('!document.querySelector("[data-testid=about-license-dialog]")', 'license dialog closed');
  pass('View license shows the LICENSE file verbatim and Escape closes it');

  await clickStable(d, '[data-testid=settings-about] button', 'Third-party notices', 'Boolean(document.querySelector("[data-testid=about-third-party-dialog]"))');
  await d.waitFor('document.querySelectorAll("[data-testid=about-third-party-dialog] details").length > 0', 'third-party list', 30000);
  const count = await d.evaluate('document.querySelectorAll("[data-testid=about-third-party-dialog] details").length');
  assert.equal(count, list.packages.length);
  pass(`Third-party notices lists all ${count} packages`);

  await d.click(await d.center('[data-testid=about-third-party-dialog] input'));
  await d.type('geist');
  await d.waitFor('document.querySelectorAll("[data-testid=about-third-party-dialog] details").length === 1', 'filtered list');
  await d.click(await d.center('[data-testid=about-third-party-dialog] details summary'));
  await d.waitFor('Boolean(document.querySelector("[data-testid=about-third-party-dialog] details[open] pre"))', 'expanded package');
  assert.match(await d.evaluate('document.querySelector("[data-testid=about-third-party-dialog] details[open] pre").textContent'), /SIL OPEN FONT LICENSE/i);
  await delay(250);
  await d.screenshot('about-third-party-geist');
  pass('Filtering by "geist" leaves one package and expanding it shows the SIL OFL text');

  await d.click(await d.center('[data-testid=about-third-party-dialog] input'));
  await d.replaceFocused('zz-no-such-package');
  await d.waitFor('document.querySelector("[data-testid=about-third-party-dialog]").innerText.includes("No package matches")', 'empty state');
  pass('A filter with no match shows the empty state');
  await d.press('Escape');
  await d.waitFor('!document.querySelector("[data-testid=about-third-party-dialog]")', 'notices dialog closed');
  pass('Escape closes the notices dialog');

  const link = await d.evaluate('(() => { const a = [...document.querySelectorAll("[data-testid=settings-about] a")].find((e) => e.textContent.includes("nurd0tid/VibeForge")); return a && { href: a.href, target: a.target, rel: a.rel }; })()');
  assert.deepEqual(link, { href: 'https://github.com/nurd0tid/VibeForge', target: '_blank', rel: 'noreferrer' });
  pass('Repository link targets the official repository in a new window (main process opens it externally)');
}, () => fs.rm(workspace, { recursive: true, force: true }));
