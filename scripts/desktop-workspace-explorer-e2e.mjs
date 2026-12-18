// Workspace explorer file operations and port forwarding through the GUI, in Electron.
// These controls used window.prompt, which Electron does not support: they threw and did nothing.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-workspace-explorer-e2e.mjs [screenshot-directory]
// Works in a temporary folder; nothing in the repository is written.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-explorer-e2e-'));
await fs.writeFile(path.join(folder, 'README.md'), '# Keep me\n\nThis text must survive a New File with the same name.\n');
const exists = (name) => fs.stat(path.join(folder, name)).then(() => true, () => false);
const until = async (check, what) => {
  for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error(`never happened: ${what}`);
};

await journeys('Workspace explorer', launchWorkspace({ project: folder, shots }), async (driver, pass) => {
  await driver.open('/workspace', `!!document.querySelector('button[title="New File"]') && document.body.innerText.includes('README.md')`, 'workspace explorer');
  const at = async (expression, label) => {
    const point = await driver.evaluate(`(() => { const el = ${expression}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(point, label);
    return point;
  };
  const button = (text) => `[...document.querySelectorAll('button')].filter((b) => b.getClientRects().length).find((b) => (b.innerText.trim() || b.title) === ${JSON.stringify(text)})`;
  const menuItem = async (text) => {
    const item = `[...document.querySelectorAll('[data-explorer-menu] [role=menuitem]')].find((el) => el.innerText.trim() === ${JSON.stringify(text)})`;
    await driver.waitFor(`!!(${item})`, `${text} in the context menu`);
    await driver.click(await at(item, text));
  };
  const dialogOpen = `!!document.querySelector('#vf-ask-input')`;
  // The dialog's own confirm button (Create, Rename, Forward), as a user presses it.
  const submit = async () => driver.click(await at(`document.querySelector('form[role=dialog] button[type=submit]')`, 'dialog confirm button'));
  const ask = async (value) => {
    await driver.waitFor(`document.activeElement?.id === 'vf-ask-input'`, 'name field focused');
    await driver.replaceFocused(value);
    await submit();
  };
  // A file row is a button whose name span holds exactly the file name.
  const row = (name) => `[...document.querySelectorAll('button span')].find((el) => el.innerText.trim() === ${JSON.stringify(name)} && el.getClientRects().length)?.closest('button')`;

  await driver.click(await at(`document.querySelector('button[title="New File"]')`, 'New File'));
  await driver.waitFor(dialogOpen, 'dialog opened instead of an exception');
  await driver.screenshot('1-new-file-dialog');
  await ask('notes.md');
  await until(() => exists('notes.md'), 'notes.md created');
  await driver.waitFor(`document.body.innerText.includes('notes.md')`, 'notes.md in the tree');
  pass('New File asks for a name in an in-app dialog and creates notes.md');

  await driver.click(await at(`document.querySelector('button[title="New File"]')`, 'New File'));
  await ask('README.md');
  await driver.waitFor(`document.body.innerText.includes('README.md already exists.')`, 'duplicate refused with a message');
  assert.match(await fs.readFile(path.join(folder, 'README.md'), 'utf8'), /must survive/, 'README.md keeps its content');
  pass('New File with an existing name is refused ("README.md already exists.") and the file keeps its content');

  await driver.click(await at(`document.querySelector('button[title="New File"]')`, 'New File'));
  await ask('../escape.md');
  await driver.waitFor(`document.querySelector('#vf-ask-error')?.innerText.includes('cannot contain ".."')`, 'bad name explained');
  await driver.screenshot('2-bad-name');
  await driver.press('Escape');
  await driver.waitFor(`!${dialogOpen}`, 'dialog closed on Escape');
  assert.equal(await exists('../escape.md'), false);
  pass('A name with ".." is explained in the dialog and nothing is written; Escape cancels');

  // Open and save through the editor: the file API now needs the open folder and the app's own header.
  await driver.click(await at(row('README.md'), 'README.md row'));
  // Markdown opens as a rendered preview; the Markdown tab shows the source editor.
  await driver.waitFor(`document.querySelector('main, body').innerText.includes('must survive')`, 'README.md open');
  await driver.click(await at(button('Markdown'), 'Markdown source tab'));
  await driver.waitFor(`document.querySelector('.view-lines')?.innerText.replace(/\\u00a0/g, ' ').includes('must survive')`, 'README.md source in the editor');
  await driver.click(await at(`document.querySelector('.view-lines')`, 'editor text'));
  await driver.press('ArrowDown', 4 /* Meta+Down: end of the document */);
  await driver.type('\nSaved from the editor.');
  await driver.press('s', 4 /* Meta */);
  await until(async () => (await fs.readFile(path.join(folder, 'README.md'), 'utf8')).includes('Saved from the editor.'), 'README.md saved');
  pass('README.md opens in the editor and Cmd+S saves it inside the project');

  await driver.click(await at(`document.querySelector('button[title="New Folder"]')`, 'New Folder'));
  await ask('assets');
  await until(() => exists('assets/.gitkeep'), 'assets folder created');
  pass('New Folder creates assets/');

  await driver.click(await at(row('notes.md'), 'notes.md row'), { button: 'right' });
  await menuItem('Rename…');
  await driver.waitFor(`document.querySelector('#vf-ask-input')?.value === 'notes.md'`, 'rename dialog prefilled');
  await ask('ideas.md');
  await until(async () => (await exists('ideas.md')) && !(await exists('notes.md')), 'renamed to ideas.md');
  pass('Rename from the context menu opens prefilled and renames notes.md to ideas.md');

  await driver.click(await at(row('ideas.md'), 'ideas.md row'), { button: 'right' });
  await menuItem('Delete');
  await driver.waitFor(`document.querySelector('[role=alertdialog]')?.innerText.includes('Delete ideas.md?')`, 'themed delete confirmation');
  await driver.screenshot('3-delete-confirm');
  await driver.click(await at(`[...document.querySelectorAll('[role=alertdialog] button')].find((b) => b.innerText.trim() === 'Delete')`, 'confirm Delete'));
  await until(async () => !(await exists('ideas.md')), 'ideas.md deleted');
  pass('Delete asks in the app\'s own confirmation, then removes ideas.md');

  // The same two actions on the focused row, from the keyboard.
  await driver.click(await at(`document.querySelector('button[title="New File"]')`, 'New File'));
  await ask('keys.md');
  await until(() => exists('keys.md'), 'keys.md created');
  await driver.waitFor(`!!(${row('keys.md')})`, 'keys.md in the tree');
  await driver.evaluate(`${row('keys.md')}.focus()`);
  await driver.press('F2');
  await driver.waitFor(`document.querySelector('#vf-ask-input')?.value === 'keys.md'`, 'F2 opens the rename dialog prefilled');
  await ask('renamed-by-key.md');
  await until(async () => (await exists('renamed-by-key.md')) && !(await exists('keys.md')), 'renamed with F2');
  await driver.waitFor(`!!(${row('renamed-by-key.md')})`, 'new name in the tree');
  await driver.evaluate(`${row('renamed-by-key.md')}.focus()`);
  await driver.press('Delete');
  const confirmation = `document.querySelector('[role=alertdialog]')`;
  await driver.waitFor(`${confirmation}?.innerText.includes('Delete renamed-by-key.md?')`, 'Delete asks first');
  await driver.click(await at(`[...${confirmation}.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Cancel')`, 'Cancel'));
  await driver.waitFor(`!${confirmation}`, 'confirmation closed');
  assert.equal(await exists('renamed-by-key.md'), true, 'Cancel keeps the file');
  await driver.evaluate(`${row('renamed-by-key.md')}.focus()`);
  await driver.press('Delete');
  await driver.waitFor(`!!${confirmation}`, 'confirmation again');
  await driver.click(await at(`[...${confirmation}.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Delete')`, 'confirm Delete'));
  await until(async () => !(await exists('renamed-by-key.md')), 'deleted with the key');
  pass('F2 renames and Delete removes (after its confirmation) the focused Explorer row');

  // The bottom panel holds Terminal, Ports and the rest; the activity bar's Terminal button opens it.
  if (!(await driver.evaluate(`[...document.querySelectorAll('button,[role=tab]')].some((b) => b.innerText.trim() === 'Ports' && b.getClientRects().length)`))) await driver.click(await at(`document.querySelector('button[title="Terminal"]')`, 'Terminal button'));
  const portsTab = `[...document.querySelectorAll('button,[role=tab]')].find((b) => b.innerText.trim().toLowerCase() === 'ports' && b.getClientRects().length)`;
  await driver.waitFor(`!!${portsTab}`, 'bottom panel tabs', 15000);
  await driver.click(await at(portsTab, 'Ports tab'));
  await driver.click(await at(`document.querySelector('button[title="Forward a Port"]')`, 'Forward a Port'));
  await ask('70000');
  await driver.waitFor(`document.querySelector('#vf-ask-error')?.innerText.includes('1 to 65535')`, 'out-of-range port explained');
  await driver.click(await at(`document.querySelector('#vf-ask-input')`, 'port field'));
  await driver.replaceFocused('5173');
  await submit();
  await driver.waitFor(`!${dialogOpen} && document.body.innerText.includes('127.0.0.1:5173')`, 'port listed');
  await driver.screenshot('4-port-forwarded');
  pass('Forward a Port rejects 70000 with the allowed range, then lists 127.0.0.1:5173');
}, () => fs.rm(folder, { recursive: true, force: true }));
