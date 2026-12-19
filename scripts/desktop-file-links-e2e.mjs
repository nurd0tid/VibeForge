// Links into files, in Electron: from Problems into files that other programs change, and from the address\n// (/workspace?file=…&line=…&column=…, XWB-0005), with Show in Builder for the way back.
// Usage: node scripts/desktop-file-links-e2e.mjs [screenshot-directory]   (isolated server: scripts/e2e-server.mjs)
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-links-')));
const target = path.join(dir, 'target.txt');
const numbered = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix} line ${i + 1}`).join('\n') + '\n';
await fs.writeFile(target, numbered('old', 12));
await fs.writeFile(path.join(dir, 'other.txt'), 'other\n');
await fs.writeFile(path.join(dir, 'report.log'), 'target.txt(3,5): error TS1001: third line\ntarget.txt(8,5): error TS1002: eighth line\n');

await fs.mkdir(path.join(dir, 'sub dir'));
await fs.writeFile(path.join(dir, 'sub dir', 'deep.txt'), numbered('deep', 30));
await fs.mkdir(path.join(dir, 'lib', 'vibeforge', 'pages'), { recursive: true });
await fs.writeFile(path.join(dir, 'lib', 'vibeforge', 'pages', 'home_page.dart'), `class HomePage extends StatelessWidget {
  @override
  Widget build(BuildContext context) => Scaffold(
    key: const ValueKey('vf:root'),
    body: Column(
      key: const ValueKey('vf:col-1'),
      children: [
        Text('Hello', key: const ValueKey('vf:title')),
        Card(
          key: const ValueKey('vf:card'),
          child: SizedBox(height: 8),
        ),
      ],
    ),
  );
}
`);
const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-links-outside-')));
await fs.writeFile(path.join(outside, 'private.txt'), 'outside text\n');
await fs.symlink(path.join(outside, 'private.txt'), path.join(dir, 'escape.txt'));

await journeys('File links', launchWorkspace({ project: dir, shots: process.argv[2] }), async (driver, pass) => {
  const shown = (expression) => `[...document.querySelectorAll(${JSON.stringify(expression)})].find((e) => e.getClientRects().length)`;
  const at = async (expression, label) => {
    await driver.waitFor(`!!(${expression})`, label, 20000);
    return driver.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  };
  const click = async (expression, label) => driver.click(await at(expression, label));
  const text = (words) => `[...document.querySelectorAll('button')].find((b) => b.innerText.includes(${JSON.stringify(words)}) && b.getClientRects().length)`;
  const tabNamed = (name) => `[...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith(${JSON.stringify(name)}) && b.getClientRects().length)`;
  const editor = `monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.endsWith('/target.txt') && e.getDomNode()?.getClientRects().length)`;
  const onLine = (line, content) => driver.waitFor(`(() => { const e = window.monaco && ${editor}; const p = e?.getPosition(); return p?.lineNumber === ${line} && p.column === 5 && e.getModel().getLineContent(${line}) === ${JSON.stringify(content)}; })()`, `the cursor on "${content}" (Ln ${line}, Col 5)`, 20000);
  // The cursor must stay there once the editor has settled.
  const settled = async (line, content) => { await onLine(line, content); await new Promise((done) => setTimeout(done, 700)); await onLine(line, content); };
  const dirty = () => driver.evaluate(`JSON.stringify([...document.querySelectorAll('[data-editor-tab], [role=tab], div.min-w-max')].map((e) => e.innerText))`);

  await driver.open('/workspace', `document.body.innerText.includes('target.txt')`, 'workspace explorer');
  if (!(await driver.evaluate(`!!${tabNamed('Output')}`))) await click(shown('button[title="Terminal"]'), 'Terminal button');
  await click(tabNamed('Output'), 'Output tab');
  await click(shown('input[aria-label="Workspace command"]'), 'command field');
  await driver.replaceFocused('cat report.log');
  await click(shown('button[aria-label="Run"]'), 'Run');
  await driver.waitFor(`(document.querySelector('pre[aria-label="Command output"]')?.innerText ?? '').includes('[Process exited with code')`, 'the command ended', 30000);
  await click(tabNamed('Problems'), 'Problems tab');

  await click(text('third line'), 'problem on line 3');
  await settled(3, 'old line 3');
  pass('A problem opens its file at the line');

  await fs.writeFile(target, numbered('new', 12));
  await click(text('eighth line'), 'problem on line 8');
  await settled(8, 'new line 8');
  pass('A file that another program changed is read again before the jump (Ln 8 shows the new text)');

  for (let round = 0; round < 4; round++) {
    const [words, line] = round % 2 ? ['eighth line', 8] : ['third line', 3];
    await driver.evaluate(`${editor}.focus()`);
    const close = `[...document.querySelectorAll('button')].find((b) => /^close target\\.txt/i.test(b.getAttribute('aria-label') || b.title) && b.getClientRects().length)`;
    await click(close, 'close target.txt');
    await driver.waitFor(`!(window.monaco && ${editor})`, 'target.txt closed');
    await click(text(words), `problem on line ${line}`);
    await settled(line, `new line ${line}`);
  }
  await driver.screenshot('1-reopened');
  pass('Jumped to, closed and reopened from another problem, four times: the cursor is on the line of the problem each time');

  await driver.evaluate(`${editor}.focus()`);
  await driver.type('MINE ');
  await driver.waitFor(`${editor}.getValue().includes('MINE ')`, 'an unsaved edit');
  const edited = await driver.evaluate(`${editor}.getValue()`);
  await fs.writeFile(target, numbered('disk', 12));
  await click(text('third line'), 'problem on line 3');
  await onLine(3, 'new line 3');
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal(await driver.evaluate(`${editor}.getValue()`), edited, `unsaved edits stay (${await dirty()})`);
  assert.equal(await fs.readFile(target, 'utf8'), numbered('disk', 12), 'nothing is written to the disk');
  pass('A file with unsaved edits keeps them, and the file on disk is not written');

  // ---- /workspace?file=…&line=…&column=…
  const go = (query) => driver.evaluate(`window.next.router.push(${JSON.stringify(`/workspace?${new URLSearchParams(query)}`)}), true`);
  const cursorIn = (file, line, column, content) => driver.waitFor(`(() => { const e = window.monaco?.editor.getEditors().find((x) => x.getModel()?.uri.path.endsWith(${JSON.stringify(file)}) && x.getDomNode()?.getClientRects().length); const p = e?.getPosition(); return p?.lineNumber === ${line} && p.column === ${column} && e.getModel().getLineContent(${line}).includes(${JSON.stringify(content)}); })()`, `Ln ${line}, Col ${column} of ${file}`, 30000);
  const cleanAddress = () => driver.waitFor(`location.pathname === '/workspace' && location.search === ''`, 'the request gone from the address');
  await go({ file: 'sub dir/deep.txt', line: 21, column: 6 });
  await cursorIn('deep.txt', 21, 6, 'deep line 21');
  await cleanAddress();
  await go({ file: 'sub dir/deep.txt', line: 2 });
  await cursorIn('deep.txt', 2, 1, 'deep line 2');
  await go({ file: 'target.txt', line: 3, column: 5 });
  await onLine(3, 'new line 3');
  assert.equal(await driver.evaluate(`${editor}.getValue()`), edited, 'unsaved edits stay');
  pass('/workspace?file=…&line=…&column=… opens the file at that place, again for a second link, clears the address and keeps unsaved edits');

  const active = () => driver.evaluate(`window.monaco.editor.getEditors().filter((e) => e.getDomNode()?.getClientRects().length).map((e) => e.getModel()?.uri.path).join()`);
  const toast = `document.querySelector('[data-sonner-toaster]')?.innerText ?? ''`;
  const before = await active();
  for (const [query, reason] of [
    [{ file: path.join(outside, 'private.txt') }, 'Path is outside the project.'], [{ file: '../x.txt' }, 'Path is outside the project.'], [{ file: 'escape.txt', line: 1 }, 'Path is outside the project.'],
    [{ file: 'target.txt', line: 0 }, 'no valid line number'], [{ file: 'target.txt', line: 2, column: '1.5' }, 'no valid column number'], [{ file: 'missing.txt' }, 'missing.txt could not be opened'],
  ]) {
    await driver.waitFor(`!document.querySelector('[data-sonner-toast]')`, 'no older message', 20000);
    await go(query);
    await driver.waitFor(`(${toast}).includes(${JSON.stringify(reason)})`, `"${reason}" for ${JSON.stringify(query)}`, 20000);
    await cleanAddress();
    assert.equal(await active(), before, `nothing else opens for ${JSON.stringify(query)}`);
  }
  assert.ok(!(await driver.evaluate(`document.body.innerText`)).includes('outside text'));
  pass('An absolute path, "..", a link file that leads outside, a wrong line or column and a missing file are refused with the reason');

  // A new window on the link: the project is restored first.
  await driver.open(`/workspace?${new URLSearchParams({ file: 'lib/vibeforge/pages/home_page.dart', line: 11, column: 12 })}`, `document.body.innerText.includes('target.txt')`, 'workspace explorer');
  await cursorIn('home_page.dart', 11, 12, 'SizedBox');
  await cleanAddress();
  await driver.screenshot('2-opened-from-link');
  pass('The link also works as the first page: the project opens, then the file at its place');

  // ---- Show in Builder
  const palette = async () => {
    await driver.evaluate(`window.monaco.editor.getEditors().find((e) => e.getDomNode()?.getClientRects().length).focus()`);
    await driver.press('F1');
    await driver.waitFor(`document.activeElement?.closest('.quick-input-widget') !== null`, 'the editor commands');
    await driver.type('Show in Builder');
    await new Promise((done) => setTimeout(done, 500));
    return driver.evaluate(`document.querySelector('.quick-input-list')?.innerText ?? ''`);
  };
  await go({ file: 'target.txt', line: 1 });
  await onLine(1, 'new line 1').catch(() => {});
  assert.doesNotMatch(await palette(), /Show in Builder/, 'not offered for other files');
  await driver.press('Escape');
  await go({ file: 'lib/vibeforge/pages/home_page.dart', line: 11, column: 12 });
  await cursorIn('home_page.dart', 11, 12, 'SizedBox');
  assert.match(await palette(), /Show in Builder/);
  await driver.screenshot('3-show-in-builder');
  await driver.evaluate(`(() => { window.__went = []; const push = history.pushState; history.pushState = function (...a) { window.__went.push(String(a[2])); return push.apply(this, a); }; return true; })()`);
  await driver.press('Enter');
  await driver.waitFor(`location.pathname === '/flutter-builder'`, 'Flutter Builder', 90000);
  assert.deepEqual(await driver.evaluate(`window.__went.map((url) => new URL(url, location.origin)).map((url) => url.pathname + url.search)`), ['/flutter-builder?widget=card']);
  pass('Show in Builder is offered only in Dart of the Builder and opens it with the widget around the cursor');
}, async () => {
  for (const folder of [dir, outside]) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try { await fs.rm(folder, { recursive: true, force: true }); break; }
      catch (error) {
        if (error?.code !== 'EBUSY' && error?.code !== 'EPERM') throw error;
        await delay(250);
      }
    }
  }
});
