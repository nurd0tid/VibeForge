// Whole-product route audit (UI-AUD-0001): visit every app route in the real Electron window, read only.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-route-audit.mjs <out-dir> [route ...]
// Uses a disposable profile and an empty disposable project folder. Nothing is clicked, typed or saved: each route is
// loaded, left to settle, then measured. For each route, at 1440x900 and 1024x700, in the dark and light themes:
// uncaught exceptions, console errors, failed requests (4xx/5xx and network failures), a Next.js error screen,
// an empty page, content running past the window edge, clipped text with no tooltip, controls with no accessible
// name, images with no alt text and duplicate IDs; control text below 3:1 contrast with what is behind it; and, in the
// light theme, dark surfaces (a background darker than 8% luminance on a control, menu or panel) that did not follow the
// theme. Editors, terminals, canvases, previews and elements marked data-theme-independent draw their own theme and
// are excluded. Writes report.json, report.md and one screenshot per pass.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchWorkspace } from './electron-cdp.mjs';

const [outArg, ...only] = process.argv.slice(2);
if (!outArg) { console.error('Usage: node scripts/desktop-route-audit.mjs <out-dir> [route ...]'); process.exit(2); }
const out = path.resolve(outArg);
const shots = path.join(out, 'screenshots');
await fs.mkdir(shots, { recursive: true });
const appDir = path.resolve('src/app/(app)');
const found = [];
for (const entry of await fs.readdir(appDir, { withFileTypes: true, recursive: true })) {
  if (entry.name !== 'page.tsx') continue;
  const route = '/' + path.relative(appDir, entry.parentPath ?? entry.path).split(path.sep).join('/');
  if (!route.includes('[')) found.push(route === '/' ? '/' : route.replace(/\/$/, ''));
}
const routes = (only.length ? only : found).sort();
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-route-audit-'));
await fs.writeFile(path.join(project, 'README.md'), '# Route audit fixture\n');

// Runs in the page: everything measurable without interacting.
const measure = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const visible = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const describe = (el) => {
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (label ? ' "' + label + '"' : '') + ' in ' + (el.closest('main,aside,nav,header,[role=dialog],section')?.getAttribute('aria-label') || el.closest('main,aside,nav,header,[role=dialog],section')?.tagName.toLowerCase() || 'page');
  };
  const clippedByAncestor = (el) => {
    const r = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX !== 'visible' || s.overflow !== 'visible') { const ar = a.getBoundingClientRect(); if (r.right > ar.right + 1 || r.left < ar.left - 1) return true; }
    }
    return false;
  };
  const all = [...document.querySelectorAll('body *')].filter((el) => !el.closest('script,style,svg,noscript,template'));
  // Screen-reader-only text (clipped to 1 px on purpose) and inputs hidden from assistive technology are not findings.
  // Tailwind's sr-only clips with inset(50%); a sized element (an h-8 button) is still invisible until focused.
  const srOnly = (el) => { const s = getComputedStyle(el); return s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)'; };
  const shown = all.filter(visible).filter((el) => !srOnly(el) && !el.closest('[aria-hidden=true]'));
  // Past the window edge and not inside a clipping or scrolling container: the user cannot reach it.
  const offscreen = shown.filter((el) => { const r = el.getBoundingClientRect(); return (r.right > vw + 1 || r.left < -1) && r.width < vw * 3 && !clippedByAncestor(el) && getComputedStyle(el).position !== 'fixed'; })
    .filter((el) => !el.parentElement || !shown.includes(el.parentElement) || (() => { const p = el.parentElement.getBoundingClientRect(); return p.right <= vw + 1 && p.left >= -1; })())
    .map(describe);
  // Text cut by an ellipsis or a single-line clip with no way to read the rest (no title, aria-label or tooltip).
  const clipped = shown.filter((el) => {
    const s = getComputedStyle(el);
    if (!(s.textOverflow === 'ellipsis' || (s.overflow === 'hidden' && s.whiteSpace === 'nowrap'))) return false;
    if (el.scrollWidth <= el.clientWidth + 1 || !el.textContent.trim()) return false;
    return !el.closest('[title],[aria-label],[data-slot=tooltip-trigger]') && !el.querySelector('[title]');
  }).map(describe);
  const controls = shown.filter((el) => el.matches('button,a[href],[role=button],[role=tab],[role=menuitem],[role=switch],[role=checkbox],input:not([type=hidden]),select,textarea'));
  const unnamed = controls.filter((el) => {
    const name = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) || el.textContent?.trim() || (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent) || el.closest('label')?.textContent?.trim() || el.querySelector('img[alt]')?.alt;
    return !name || !String(name).trim();
  }).map((el) => el.outerHTML.slice(0, 160));
  // Colours as sRGB through a 1-pixel canvas, which also resolves oklch(), lab() and color-mix().
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const independent = (el) => !!el.closest('.monaco-editor,.xterm,canvas,iframe,video,img,svg,[data-theme-independent]');
  const behind = (el) => {
    let colour = [255, 255, 255];
    const stack = [];
    for (let a = el; a; a = a.parentElement) { const c = rgba(getComputedStyle(a).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 0.99) break; } }
    if (!stack.length || stack[stack.length - 1][3] < 0.99) colour = document.documentElement.classList.contains('dark') ? [10, 10, 10] : [255, 255, 255];
    for (const c of stack.reverse()) colour = colour.map((v, i) => v * (1 - c[3]) + c[i] * c[3]);
    return colour;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const lowContrast = controls.filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !independent(el) && (el.innerText || el.value || '').trim()
    && !el.closest('[data-disabled],[aria-disabled=true],:disabled') && Number(getComputedStyle(el).opacity) > 0.6)
    .map((el) => { const fg = rgba(getComputedStyle(el).color); const bg = behind(el); const text = fg[3] < 1 ? bg.map((v, i) => v * (1 - fg[3]) + fg[i] * fg[3]) : fg; return { el, value: ratio(text, bg) }; })
    .filter((item) => item.value < 3).map((item) => describe(item.el) + ' ' + item.value.toFixed(2) + ':1');
  const light = !document.documentElement.classList.contains('dark');
  const darkSurfaces = !light ? [] : shown.filter((el) => { const r = el.getBoundingClientRect(); if (r.width < 24 || r.height < 16 || independent(el)) return false; const c = rgba(getComputedStyle(el).backgroundColor); return c[3] >= 0.6 && lum(c) < 0.08; })
    .filter((el) => el.matches('button,a,[role=menu],[role=listbox],[role=dialog],[role=tooltip],[data-slot],aside,header,nav,section,div') && el.querySelectorAll('*').length < 400)
    .map(describe);
  const images = shown.filter((el) => el.tagName === 'IMG' && !el.hasAttribute('alt')).map((el) => el.getAttribute('src')?.slice(0, 80));
  const ids = {}; for (const el of document.querySelectorAll('[id]')) ids[el.id] = (ids[el.id] || 0) + 1;
  const duplicateIds = Object.entries(ids).filter(([, n]) => n > 1).map(([id, n]) => id + ' x' + n);
  const main = document.querySelector('main') ?? document.querySelector('[data-app-shell]') ?? document.body;
  const text = (main.innerText || '').trim();
  const errorScreen = /Application error|Unhandled Runtime Error|This page could not be found|Internal Server Error|Something went wrong/i.test(document.body.innerText) || !!document.querySelector('nextjs-portal [data-nextjs-dialog], [data-nextjs-dialog-overlay]');
  return { title: document.title, textLength: text.length, heading: (document.querySelector('h1,h2')?.textContent || '').trim().slice(0, 80),
    errorScreen, lowContrast: [...new Set(lowContrast)].slice(0, 12), darkSurfaces: [...new Set(darkSurfaces)].slice(0, 12), offscreen: [...new Set(offscreen)].slice(0, 12), clipped: [...new Set(clipped)].slice(0, 12), unnamed: [...new Set(unnamed)].slice(0, 12),
    images: images.slice(0, 6), duplicateIds, controls: controls.length };
})()`;

const report = [];
const driver = await launchWorkspace({ project, shots });
try {
  const { page } = driver;
  const requests = new Map();
  let failures = [];
  await page.send('Network.enable');
  page.listeners.push({ method: 'Network.requestWillBeSent', handle: (p) => requests.set(p.requestId, `${p.request.method} ${p.request.url.replace('http://127.0.0.1:3456', '')}`) });
  page.listeners.push({ method: 'Network.responseReceived', handle: (p) => { if (p.response.status >= 400) failures.push(`${p.response.status} ${requests.get(p.requestId) ?? p.response.url}`); } });
  page.listeners.push({ method: 'Network.loadingFailed', handle: (p) => { if (!p.canceled && p.type !== 'EventSource' && p.type !== 'WebSocket') failures.push(`${p.errorText} ${requests.get(p.requestId) ?? ''}`); } });
  for (const theme of ['dark', 'light']) {
    await page.evaluate(`localStorage.setItem('theme', ${JSON.stringify(theme)}); true`);
    for (const [width, height] of [[1440, 900], [1024, 700]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const route of routes) {
        const exceptions = page.exceptions.length;
        const consoleErrors = page.consoleErrors.length;
        failures = [];
        await page.send('Page.navigate', { url: `http://127.0.0.1:3456${route}` });
        await page.waitFor('document.readyState === "complete"', `${route} loaded`, 120000);
        // Settle: route chunks, data requests and probes. Then wait for the text to stop changing.
        let last = '';
        for (let i = 0; i < 20; i++) {
          await delay(500);
          const now = await page.evaluate('document.body.innerText.length + ":" + document.querySelectorAll("*").length');
          if (now === last && i >= 4) break;
          last = now;
        }
        const result = await page.evaluate(measure);
        const name = `${theme}-${width}-${route.slice(1).replace(/\//g, '_') || 'root'}`;
        await driver.screenshot(name);
        const entry = { route, theme, size: `${width}x${height}`, ...result,
          exceptions: page.exceptions.slice(exceptions), consoleErrors: page.consoleErrors.slice(consoleErrors).filter((line) => !line.startsWith('[HMR]')),
          failedRequests: [...new Set(failures)], screenshot: `screenshots/${name}.png` };
        report.push(entry);
        const problems = ['exceptions', 'consoleErrors', 'failedRequests', 'offscreen', 'clipped', 'unnamed', 'lowContrast', 'darkSurfaces', 'images', 'duplicateIds'].filter((key) => entry[key].length);
        console.log(`${entry.errorScreen ? 'ERROR-SCREEN ' : ''}${route} ${theme} ${width}: ${problems.length ? problems.map((key) => `${key} ${entry[key].length}`).join(', ') : 'clean'} (text ${entry.textLength}, controls ${entry.controls})`);
      }
    }
  }
} finally {
  await driver.close();
  await fs.rm(project, { recursive: true, force: true });
}
await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
const lines = ['# Route audit', '', `${routes.length} routes × 2 sizes × 2 themes, ${new Date().toISOString()}`, ''];
for (const route of routes) {
  const entries = report.filter((entry) => entry.route === route);
  lines.push(`## ${route}`, '');
  const merged = (key) => [...new Set(entries.flatMap((entry) => entry[key]))];
  for (const key of ['exceptions', 'consoleErrors', 'failedRequests', 'offscreen', 'clipped', 'unnamed', 'lowContrast', 'darkSurfaces', 'images', 'duplicateIds']) {
    const items = merged(key);
    if (items.length) lines.push(`- **${key}** (${items.length}):`, ...items.slice(0, 15).map((item) => `  - \`${String(item).replace(/`/g, "'").slice(0, 200)}\``));
  }
  if (entries.some((entry) => entry.errorScreen)) lines.push('- **error screen shown**');
  if (entries.some((entry) => entry.textLength < 20)) lines.push(`- **nearly empty** (text ${Math.min(...entries.map((entry) => entry.textLength))})`);
  lines.push('');
}
await fs.writeFile(path.join(out, 'report.md'), lines.join('\n'));
console.log(`\nWrote ${path.join(out, 'report.md')}`);
