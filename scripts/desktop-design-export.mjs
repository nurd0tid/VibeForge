// Export frames of a saved design as PNG through Design Studio's Export section, in a real Electron window.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-design-export.mjs <design.vfdesign.json> <out-dir> <frame name> [<frame name> ...]
// The design (and its sibling `assets/` folder, when present) is copied into a disposable project, so the source
// file is never modified. Each frame is selected in the layers panel and exported at 2x with the Export button;
// the download goes to <out-dir> as "<frame name>@2x.png".
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const [source, outArg, ...frames] = process.argv.slice(2);
assert.ok(source && outArg && frames.length, 'Usage: desktop-design-export.mjs <design.vfdesign.json> <out-dir> <frame name> ...');
const out = path.resolve(outArg);
await fs.mkdir(out, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-export-'));
const folder = path.join(project, '.vibeforge', 'design');
await fs.mkdir(folder, { recursive: true });
const document = JSON.parse(await fs.readFile(source, 'utf8'));
await fs.copyFile(source, path.join(folder, `00000000-0000-4000-8000-000000000001--${document.name}.vfdesign.json`));
await fs.cp(path.join(path.dirname(source), 'assets'), path.join(folder, 'assets'), { recursive: true }).catch(() => {});

await journeys('Design export', launchWorkspace({ project, shots: out }), async (driver, pass) => {
  const { send, click, center, centerOfText, waitFor, evaluate } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: out });
  await driver.open('/design', `[...document.querySelectorAll('aside button')].some((b) => b.textContent === ${JSON.stringify(document.name)})`, 'design list');
  await evaluate(`[...document.querySelectorAll('aside button')].find((b) => b.textContent === ${JSON.stringify(document.name)}).click()`);
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  for (const name of frames) {
    const id = Object.keys(document.nodes).find((key) => document.nodes[key].name === name && document.pages.some((page) => page.children.includes(key)));
    assert.ok(id, `No top-level frame named ${name}`);
    const page = document.pages.find((candidate) => candidate.children.includes(id));
    await click(await centerOfText('[aria-label="Pages"] li button', page.name));
    await click(await center(`[data-layer-id="${id}"] button.flex-1`));
    await waitFor(`!!document.querySelector('[aria-label="Export"] button')`, 'export section');
    const target = path.join(out, `${name}@2x.png`);
    await fs.rm(target, { force: true });
    // The Export section is the last in the inspector; bring its button into view before clicking it.
    await evaluate(`[...document.querySelectorAll('[aria-label="Export"] button')].find((b) => b.textContent.includes(${JSON.stringify(`Export ${name}`)}))?.scrollIntoView({ block: 'center' })`);
    await delay(200);
    await click(await centerOfText('[aria-label="Export"] button', `Export ${name}`));
    const started = Date.now();
    while (Date.now() - started < 15000) {
      const size = await fs.stat(target).then((stat) => stat.size, () => 0);
      if (size > 0) break;
      await delay(100);
    }
    const header = await fs.readFile(target);
    assert.equal(header.subarray(1, 4).toString(), 'PNG');
    // PNG IHDR: width and height at bytes 16-23.
    const [width, height] = [header.readUInt32BE(16), header.readUInt32BE(20)];
    assert.equal(width, Math.round(document.nodes[id].width * 2));
    assert.equal(height, Math.round(document.nodes[id].height * 2));
    pass(`export ${name} as a ${width} x ${height} PNG from the Export section`);
  }
}, () => fs.rm(project, { recursive: true, force: true }));
