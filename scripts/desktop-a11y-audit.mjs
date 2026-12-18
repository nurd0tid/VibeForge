// P0-A11Y-0001: keyboard-only and accessibility-tree audit over every app route, in the real Electron window.
// Usage (isolated E2E server on 3456 running):  node scripts/desktop-a11y-audit.mjs [out-dir] [route ...]
// Writes report.json to out-dir (default: a new temporary folder); never into docs/. Read only: it presses Tab,
// Shift+Tab and Escape and opens dialogs from their triggers, but submits nothing.
// Per route:
// - names: buttons, links, inputs, selects and [role] controls with no accessible name (icon buttons included)
// - focus order: up to 150 Tab presses (until focus wraps); a focused element that is invisible or zero-sized, focus falling to <body>
//   before the end, and a focused element whose focus style is identical to its unfocused style (no visible focus)
// - dialogs: for up to 3 dialog triggers, focus must move into the dialog, stay inside on Tab, and Escape must close
//   it and return focus to the trigger
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateThisProcess } from './credential-guard.mjs';
import { launchWorkspace } from './electron-cdp.mjs';

const [outArg, ...only] = process.argv.slice(2);
const out = outArg ? path.resolve(outArg) : await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-a11y-'));
if (out.startsWith(path.resolve('docs'))) throw new Error('Write the audit outside docs/.');
await fs.mkdir(out, { recursive: true });
process.on('exit', isolateThisProcess());
const appDir = path.resolve('src/app/(app)');
const found = [];
for (const entry of await fs.readdir(appDir, { withFileTypes: true, recursive: true })) {
  if (entry.name !== 'page.tsx') continue;
  const route = '/' + path.relative(appDir, entry.parentPath ?? entry.path).split(path.sep).join('/');
  if (!route.includes('[')) found.push(route === '/' ? '/' : route.replace(/\/$/, ''));
}
const routes = (only.length ? only : found).sort();
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-a11y-project-'));
await fs.writeFile(path.join(project, 'README.md'), '# Accessibility audit fixture\n');

const describe = `(el) => {
  if (!el || el === document.body) return 'body';
  const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
  const region = el.closest('main,aside,nav,header,[role=dialog],section');
  return el.tagName.toLowerCase() + (el.getAttribute('role') ? '[role=' + el.getAttribute('role') + ']' : '') + (label ? ' "' + label + '"' : '') + ' in ' + (region?.getAttribute('aria-label') || region?.tagName.toLowerCase() || 'page');
}`;

const unnamed = `(() => {
  const describeEl = ${describe};
  const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const name = (el) => {
    if (el.getAttribute('aria-label')?.trim()) return true;
    const by = el.getAttribute('aria-labelledby');
    if (by && by.split(/\\s+/).some((id) => document.getElementById(id)?.textContent.trim())) return true;
    if (el.getAttribute('title')?.trim()) return true;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
      if (el.type === 'hidden') return true;
      if (el.labels?.length && [...el.labels].some((label) => label.textContent.trim())) return true;
      if (el.placeholder?.trim()) return 'placeholder-only';
      if (['submit', 'button', 'reset'].includes(el.type) && el.value) return true;
      return false;
    }
    if (el.textContent.trim()) return true;
    if (el.querySelector('img[alt]:not([alt=""]), svg title')) return true;
    return false;
  };
  const controls = [...document.querySelectorAll('button, a[href], input, select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=combobox], [role=radio], [role=slider]')]
    .filter((el) => visible(el) && !(el.tabIndex < 0 && el.closest('[aria-hidden=true]')) && !el.closest('[data-theme-independent], .monaco-editor, .xterm, canvas, webview, iframe')); // a Switch keeps a hidden native input
  return controls.flatMap((el) => { const value = name(el); return value === true ? [] : [{ issue: value === 'placeholder-only' ? 'placeholder is the only name' : 'no accessible name', element: describeEl(el) }]; });
})()`;

const focusInfo = `(() => {
  const describeEl = ${describe};
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { body: true };
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  const hidden = s.visibility === 'hidden' || s.display === 'none' || r.width === 0 || r.height === 0 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth;
  const indicator = (style) => [style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 ? style.outlineColor + style.outlineWidth : '', style.boxShadow !== 'none' ? style.boxShadow : '', style.borderColor, style.backgroundColor, style.textDecorationLine].join('|');
  const focused = indicator(s);
  el.setAttribute('data-vf-a11y-probe', '');
  const order = el.getAttribute('data-vf-a11y-order');
  if (order === null) el.setAttribute('data-vf-a11y-order', String(document.querySelectorAll('[data-vf-a11y-order]').length));
  return { element: describeEl(el), order: order === null ? null : Number(order), hidden: hidden && !el.closest('[data-sr-only], .sr-only'), focused, insideDialog: Boolean(el.closest('[role=dialog],[role=alertdialog]')), editable: el.isContentEditable || Boolean(el.closest('.monaco-editor, .xterm, webview, iframe, canvas')) };
})()`;

// The same element's style without focus: blur it, read, and focus it again.
const unfocusedStyle = `(() => {
  const el = document.querySelector('[data-vf-a11y-probe]');
  if (!el) return null;
  el.removeAttribute('data-vf-a11y-probe');
  el.blur();
  const s = getComputedStyle(el);
  const value = [s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? s.outlineColor + s.outlineWidth : '', s.boxShadow !== 'none' ? s.boxShadow : '', s.borderColor, s.backgroundColor, s.textDecorationLine].join('|');
  el.focus({ focusVisible: true });
  return value;
})()`;

const report = { routes: {}, generatedAt: new Date().toISOString() };
const driver = await launchWorkspace({ project });
try {
  for (const route of routes) {
    const issues = [];
    try {
      await driver.open(route, 'document.readyState === "complete" && Boolean(document.querySelector("main, [data-docker-workbench], body > div"))', route);
      await delay(2500);
      for (const item of await driver.evaluate(unnamed)) issues.push({ kind: 'name', ...item });
      await driver.evaluate('(document.querySelectorAll("[data-vf-a11y-order]").forEach((el) => el.removeAttribute("data-vf-a11y-order")), document.activeElement?.blur?.(), window.scrollTo(0, 0), true)');
      const seen = [];
      for (let press = 0; press < 150; press++) {
        await driver.press('Tab');
        const info = await driver.evaluate(focusInfo);
        if (info.body) { if (press > 0 && seen.length) issues.push({ kind: 'focus', issue: 'focus fell to the page body', after: seen.at(-1) }); break; }
        if (info.order === 0) { await driver.evaluate(unfocusedStyle); break; } // wrapped around to the first stop
        seen.push(info.element);
        if (info.editable) continue;
        if (info.hidden) issues.push({ kind: 'focus', issue: 'focused element is not visible', element: info.element });
        const plain = await driver.evaluate(unfocusedStyle);
        if (plain !== null && plain === info.focused) issues.push({ kind: 'focus', issue: 'no visible focus indicator', element: info.element });
      }
      // Controls in the page content that Tab never reached (a focus trap elsewhere, or tabindex/inert mistakes).
      const unreached = await driver.evaluate(`(() => {
        const describeEl = ${describe};
        const visible = (el) => { const st = getComputedStyle(el); const r = el.getBoundingClientRect(); return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
        const tabbable = [...document.querySelectorAll('main a[href], main button, main input, main select, main textarea, main [tabindex]')]
          .filter((el) => !el.disabled && el.tabIndex >= 0 && visible(el) && !el.closest('[inert], .monaco-editor, .xterm, [data-theme-independent]'));
        return { total: tabbable.length, missed: tabbable.filter((el) => !el.hasAttribute('data-vf-a11y-order')).map(describeEl) };
      })()`);
      if (seen.length < 150) for (const element of unreached.missed.slice(0, 10)) issues.push({ kind: 'focus', issue: 'not reachable with Tab', element });
      if (unreached.missed.length > 10) issues.push({ kind: 'focus', issue: `${unreached.missed.length - 10} more controls not reachable with Tab` });
      const triggers = await driver.evaluate(`[...document.querySelectorAll('[aria-haspopup="dialog"], [data-slot="dialog-trigger"]')].filter((el) => el.getBoundingClientRect().width > 0 && !el.disabled).slice(0, 3).map((el, index) => (el.setAttribute('data-vf-a11y-trigger', String(index)), index))`);
      for (const index of triggers) {
        await driver.evaluate(`document.querySelector('[data-vf-a11y-trigger="${index}"]').focus(), true`);
        await driver.press('Enter');
        await delay(600);
        const opened = await driver.evaluate(`Boolean(document.querySelector('[role=dialog],[role=alertdialog]'))`);
        if (!opened) continue;
        const label = await driver.evaluate(`(${describe})(document.querySelector('[data-vf-a11y-trigger="${index}"]'))`);
        if (!await driver.evaluate(`Boolean(document.activeElement?.closest('[role=dialog],[role=alertdialog]'))`)) issues.push({ kind: 'dialog', issue: 'focus did not move into the dialog', element: label });
        for (let press = 0; press < 12; press++) {
          await driver.press('Tab');
          if (!await driver.evaluate(`Boolean(document.activeElement?.closest('[role=dialog],[role=alertdialog]'))`)) { issues.push({ kind: 'dialog', issue: 'Tab left the open dialog (no focus trap)', element: label }); break; }
        }
        await driver.press('Escape');
        await delay(500);
        if (await driver.evaluate(`Boolean(document.querySelector('[role=dialog],[role=alertdialog]'))`)) { issues.push({ kind: 'dialog', issue: 'Escape did not close the dialog', element: label }); await driver.open(route, 'document.readyState === "complete"', route); continue; }
        if (!await driver.evaluate(`document.activeElement === document.querySelector('[data-vf-a11y-trigger="${index}"]')`)) issues.push({ kind: 'dialog', issue: 'focus did not return to the trigger after Escape', element: label });
      }
      report.routes[route] = { tabStops: seen.length, mainTabbable: unreached.total, issues };
    } catch (error) {
      report.routes[route] = { error: error.message, issues };
    }
    console.log(`${route}: ${report.routes[route].error ? `error ${report.routes[route].error}` : `${issues.length} issues`}`);
  }
} finally {
  await driver.close();
  await fs.rm(project, { recursive: true, force: true });
}
report.totals = Object.fromEntries(['name', 'focus', 'dialog'].map((kind) => [kind, Object.values(report.routes).reduce((sum, entry) => sum + entry.issues.filter((issue) => issue.kind === kind).length, 0)]));
await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`Totals ${JSON.stringify(report.totals)}; report: ${path.join(out, 'report.json')}`);
