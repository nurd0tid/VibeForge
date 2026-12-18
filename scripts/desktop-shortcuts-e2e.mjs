// Keyboard shortcuts, the desktop menu and the command palette, in the real Electron window.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-shortcuts-e2e.mjs [screenshot-directory]
//
// Menu items are clicked through the main process's inspector (the same MenuItem.click the OS menu calls), so each
// command is checked from a page other than the Workspace too: no menu item or shortcut may do nothing there.
// Pages only read data; nothing is saved.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-shortcuts-')));
const project = path.join(temp, 'shortcut-project');
await fs.mkdir(project);
await fs.writeFile(path.join(project, 'notes.md'), '# Notes\n');
if (shots) await fs.mkdir(shots, { recursive: true });

const bodyHas = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const at = (route) => `location.pathname === ${JSON.stringify(route)}`;
// The terminal panel collapses to nothing when hidden; its tabs stay in the DOM, clipped.
const terminalOpen = `(() => { const pane = document.getElementById('agent-terminal-pane-v2'); return !!pane && pane.getBoundingClientRect().height > 60 && !!pane.querySelector('[role=tablist][aria-label="Terminal tabs"]'); })()`;
const chatOpen = `(() => { const pane = document.getElementById('agent-chat-pane-v2'); return !!pane && pane.getBoundingClientRect().width > 200; })()`;
const palette = `!!document.querySelector('[cmdk-input]')`;

await journeys('Shortcuts and command palette', launchWorkspace({ project, shots, mainProcess: true }), async (driver, pass) => {
  await driver.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const menu = async (label) => {
    const clicked = await driver.main(`(() => {
      const find = (items) => { for (const item of items) { if (item.label === ${JSON.stringify(label)}) return item; const inner = item.submenu && find(item.submenu.items); if (inner) return inner; } };
      const item = find(require('electron').Menu.getApplicationMenu().items);
      if (!item) return false;
      item.click();
      return true;
    })()`);
    assert.equal(clicked, true, `menu item ${label}`);
  };
  const key = (k, modifiers) => driver.press(k, modifiers);
  // Opening a page waits for React to mount the app shell, which is what listens for menu commands.
  const open = async (route) => {
    await driver.open(route, `${at(route)} && !!document.querySelector('[data-app-shell] nav a[href]')`, route);
    await delay(800);
  };
  const pick = async (text) => {
    await driver.waitFor(palette, 'command palette');
    await driver.waitFor(`document.activeElement === document.querySelector('[cmdk-input]')`, 'palette input focused');
    await driver.type(text);
    await driver.waitFor(`document.querySelector('[cmdk-item][data-selected=true]')?.innerText.trim().startsWith(${JSON.stringify(text)})`, `${text} highlighted`);
    await key('Enter');
  };

  // ---------- menu commands from a page other than the Workspace ----------
  await open('/tasks');
  await menu('Settings...');
  await driver.waitFor(at('/settings'), 'Settings from the menu', 30000);
  await menu('Workspace Guide');
  await driver.waitFor(at('/docs'), 'Docs from the menu', 30000);
  pass('Settings… (⌘,) and Help › Workspace Guide open their pages from any page');

  await open('/projects');
  await menu('New Terminal');
  await driver.waitFor(`${at('/workspace')} && ${terminalOpen}`, 'the Workspace with its terminal open', 30000);
  pass('Terminal › New Terminal (⌘J) from Projects opens the Workspace with the terminal');

  await open('/docker');
  await menu('New Agent');
  await driver.waitFor(`${at('/workspace')} && ${chatOpen}`, 'the Workspace with a new agent chat', 30000);
  pass('File › New Agent (⌘N) from Docker opens the Workspace with a new agent chat');

  await open('/dashboard');
  await menu('Go to File...');
  await driver.waitFor(`${at('/workspace')} && !!document.querySelector('input[placeholder*="Search" i]')`, 'Workspace search', 30000);
  pass('Go › Go to File… (⌘P) from Dashboard opens the Workspace search');

  await open('/planner');
  await menu('Command Palette…');
  await driver.waitFor(palette, 'palette from the menu');
  await key('Escape');
  const before = await driver.evaluate(`document.documentElement.classList.contains('dark')`);
  await menu('Toggle Light/Dark Theme');
  await driver.waitFor(`document.documentElement.classList.contains('dark') === ${!before}`, 'theme toggled');
  await menu('Toggle Light/Dark Theme');
  await driver.waitFor(`document.documentElement.classList.contains('dark') === ${before}`, 'theme restored');
  pass('View › Command Palette… opens the palette, and View › Toggle Light/Dark Theme switches the theme and back');

  // ---------- the command palette ----------
  await open('/schedule');
  await key('p', 12);
  await pick('Settings');
  await driver.waitFor(at('/settings'), 'Settings from the palette');
  await key('p', 12);
  await pick('Show Terminal');
  await driver.waitFor(`${at('/workspace')} && ${terminalOpen}`, 'terminal from the palette', 30000);
  await driver.screenshot('palette-terminal');
  await key('p', 12);
  await pick('Design Studio');
  await driver.waitFor(at('/design'), 'Design Studio from the palette');
  pass('⌘⇧P opens the palette: navigation (Design Studio) and actions (Settings, Show Terminal) run from any page');

  // ---------- Workspace shortcuts ----------
  await driver.open('/workspace', bodyHas('notes.md'), 'workspace');
  const wasOpen = await driver.evaluate(terminalOpen);
  await key('j', 4);
  await driver.waitFor(`${terminalOpen} === ${!wasOpen}`, '⌘J toggles the terminal');
  await key('j', 4);
  await driver.waitFor(`${terminalOpen} === ${wasOpen}`, '⌘J toggles it back');
  await key('n', 4);
  await driver.waitFor(chatOpen, '⌘N opens a new agent chat');
  pass('In the Workspace ⌘J toggles the terminal and ⌘N starts a new agent');
}, async () => {
  await fs.rm(temp, { recursive: true, force: true });
});
