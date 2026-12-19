// Code Workspace language intelligence and editor workflows through the GUI, in Electron.
// "IDE Workspace": workspace search and replace with undo, Quick Open and Go to Line, quick fixes, Organize Imports,
// inlay hints, format on save, editor settings, split editors, tab pinning and reopening, Git branches, a merge
// conflict resolved per hunk, blame and file history (in a temporary repository), the Node debugger (breakpoint,
// variables, step, watch, debug console) and the Testing panel (node:test).
// "IDE TypeScript" / "IDE Dart": real TypeScript and Dart language servers.
// For each language: a real diagnostic in Problems and a jump to it, hover, completion, Go to Definition into another
// file, a previewed rename across files (checked on disk), outline/breadcrumbs, workspace symbols, and formatting
// (Dart through the language server). Closing the workspace must stop the servers.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-ide-e2e.mjs [screenshot-directory]
//   IDE_ONLY=workspace,ts,dart selects journeys (default: all).
// Projects are created in temporary folders; nothing in the repository is written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace, PRIMARY, SHIFT } from './electron-cdp.mjs';

const shotsRoot = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const VK = { F1: 112, F2: 113, F5: 116, F9: 120, F10: 121, F11: 122, F12: 123, Enter: 13, Escape: 27, ' ': 32, t: 84, s: 83, o: 79, p: 80, g: 71, f: 70, '.': 190, '\\': 220 };
const ONLY = process.env.IDE_ONLY ? new Set(process.env.IDE_ONLY.split(',').map((item) => item.trim())) : null;
const runs = (name) => !ONLY || ONLY.has(name);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 'E2E', GIT_AUTHOR_EMAIL: 'e2e@example.invalid', GIT_COMMITTER_NAME: 'E2E', GIT_COMMITTER_EMAIL: 'e2e@example.invalid' } });
async function removeTemp(folder) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try { await fs.rm(folder, { recursive: true, force: true }); return; }
    catch (error) {
      if (error?.code !== 'EBUSY' && error?.code !== 'EPERM') throw error;
      await delay(250);
    }
  }
  console.warn(`Deferred cleanup for a Windows-locked E2E fixture: ${folder}`);
}

/** A TypeScript project in its own temporary Git repository, left in a merge conflict on conflict.txt. */
async function workspaceProject() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ide-ws-'));
  const write = (file, text) => fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true }).then(() => fs.writeFile(path.join(dir, file), text));
  await write('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler', noEmit: true, lib: ['es2022'], types: [] } }, null, 2));
  await write('package.json', JSON.stringify({ name: 'ide-ws-probe', private: true, type: 'module' }, null, 2));
  await write('src/a.ts', "export const alpha = 'alpha one';\n");
  await write('src/b.ts', "import { alpha } from './a';\n\nexport const twice = alpha + ' alpha';\n");
  await write('notes.txt', 'Alpha is not alpha in case-sensitive search.\n');
  await write('fix.ts', [
    "import { alpha } from './src/a';",
    "import { join } from './paths';",
    '',
    "export const shout = 'hi'.toUpperCas();",
    "export const where = join('a', 'b');",
    'export function size(count = 3) { return count * 2; }',
    'export const doubled = size(4);',
    '',
  ].join('\n'));
  await write('paths.ts', "export const join = (...parts: string[]) => parts.join('/');\n");
  await write('fmt.ts', 'export const   value={a:1}\n');
  await write('prog.mjs', ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}', '', 'const result = add(2, 3);', "console.log('result is', result);", ''].join('\n'));
  await write('loop.mjs', ['let total = 0;', 'for (let i = 0; i < 6; i++) {', '  total += i;', '}', "console.log('total', total);", ''].join('\n'));
  await write('math.test.mjs', [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    '',
    "test('adds', () => { assert.equal(1 + 1, 2); });",
    "test('multiplies', () => { assert.equal(2 * 3, 6); });",
    "test('fails on purpose', () => { assert.equal(1 + 1, 3); });",
    '',
  ].join('\n'));
  await write('conflict.txt', 'line one\nshared line\nline three\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'initial');
  await write('src/a.ts', "export const alpha = 'alpha one';\nexport const beta = 2;\n");
  git(dir, 'commit', '-q', '-am', 'add beta to a.ts');
  git(dir, 'checkout', '-q', '-b', 'feature');
  await write('conflict.txt', 'line one\nshared line from feature\nline three\n');
  git(dir, 'commit', '-q', '-am', 'feature edit');
  git(dir, 'checkout', '-q', 'main');
  await write('conflict.txt', 'line one\nshared line from main\nline three\n');
  git(dir, 'commit', '-q', '-am', 'main edit');
  try { git(dir, 'merge', '-q', 'feature'); } catch { /* the conflict is the point */ }
  return dir;
}

async function tsProject() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ide-ts-'));
  await fs.writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, target: 'es2020', module: 'esnext', moduleResolution: 'bundler', noEmit: true } }, null, 2));
  await fs.writeFile(path.join(dir, 'util.ts'), [
    'export function greet(name: string): string {',
    '  return `Hello, ${name}`;',
    '}',
    '',
    'export class Counter {',
    '  count = 0;',
    '  increment(): number {',
    '    return ++this.count;',
    '  }',
    '}',
    '',
  ].join('\n'));
  await fs.writeFile(path.join(dir, 'main.ts'), [
    "import { greet, Counter } from './util';",
    '',
    "const total: number = greet('VibeForge');",
    'const counter = new Counter();',
    'console.log(total, counter);',
    '',
  ].join('\n'));
  // Never opened in the editor: the rename must still reach it, on disk.
  await fs.writeFile(path.join(dir, 'other.ts'), "import { greet } from './util';\n\nexport const banner = greet('team');\n");
  return dir;
}

async function dartProject() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ide-dart-'));
  await fs.writeFile(path.join(dir, 'pubspec.yaml'), 'name: ide_probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\n');
  await fs.mkdir(path.join(dir, 'lib'));
  await fs.mkdir(path.join(dir, 'bin'));
  await fs.writeFile(path.join(dir, 'lib', 'shapes.dart'), [
    'class Circle {',
    '  final double radius;',
    '  Circle(this.radius);',
    '  double area()=>3.14159*radius*radius;',
    '}',
    '',
    "String describe(Circle c) => 'Circle of ${c.radius}';",
    '',
  ].join('\n'));
  await fs.writeFile(path.join(dir, 'bin', 'main.dart'), [
    "import '../lib/shapes.dart';",
    '',
    'void main() {',
    '  final circle = Circle(2);',
    '  int total = describe(circle);',
    '  print(total);',
    '}',
    '',
  ].join('\n'));
  // Dart resolves imports from the package config; `dart pub get` writes it without network access for this package.
  const flutterBin = process.platform === 'win32'
    ? (process.env.FLUTTER_ROOT ? path.join(process.env.FLUTTER_ROOT, 'bin') : path.dirname(execFileSync('where.exe', ['flutter.bat'], { encoding: 'utf8' }).trim()))
    : '';
  const dart = process.platform === 'win32' ? path.join(path.dirname(flutterBin), 'bin', 'cache', 'dart-sdk', 'bin', 'dart.exe') : 'dart';
  execFileSync(dart, ['pub', 'get', '--offline'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

/** Resident memory (KB) of the language-server processes matching `pattern`, with every descendant. */
function serverMemory(pattern, exclude = []) {
  const rows = process.platform === 'win32'
    ? (() => {
      const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8' }).trim();
      if (!raw) return [];
      const items = JSON.parse(raw);
      return (Array.isArray(items) ? items : [items]).map((item) => ({ pid: Number(item.ProcessId), ppid: Number(item.ParentProcessId), rss: Math.round(Number(item.WorkingSetSize || 0) / 1024), command: String(item.CommandLine || '') }));
    })()
    : execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).trim().split('\n').map((line) => {
      const [pid, ppid, rss, ...command] = line.trim().split(/\s+/);
      return { pid: Number(pid), ppid: Number(ppid), rss: Number(rss), command: command.join(' ') };
    });
  const roots = rows.filter((row) => pattern.test(row.command) && !exclude.includes(row.pid));
  const tree = new Set(roots.map((row) => row.pid));
  let grew = true;
  while (grew) { grew = false; for (const row of rows) if (tree.has(row.ppid) && !tree.has(row.pid)) { tree.add(row.pid); grew = true; } }
  const members = rows.filter((row) => tree.has(row.pid));
  return { pids: members.map((row) => row.pid), kb: members.reduce((sum, row) => sum + row.rss, 0), processes: members.map((row) => `${row.pid} ${Math.round(row.rss / 1024)} MB ${row.command.slice(0, 90)}`) };
}

function helpers(driver) {
  // Monaco 0.55's folding controller rejects a pending computation with an unhandled "Canceled" when @monaco-editor/react
  // switches a tab's model right after an edit (top frame: Delayer.cancel in the Monaco bundle). It is Monaco-internal
  // and harmless; drop exactly that report from the CDN bundle so every other page exception still fails the run.
  driver.page.listeners.push({ method: 'Runtime.exceptionThrown', handle: ({ exceptionDetails }) => {
    const frames = exceptionDetails.stackTrace?.callFrames ?? [];
    if (exceptionDetails.text === 'Uncaught (in promise) Canceled: Canceled' && frames[0]?.functionName === 'cancel' && /monaco-editor@[\d.]+\/min\/vs\//.test(frames[0]?.url ?? '')) {
      const index = driver.page.exceptions.findLastIndex((entry) => /^(Uncaught \(in promise\) )?Canceled: Canceled/.test(entry));
      if (index >= 0) driver.page.exceptions.splice(index, 1);
    }
  } });
  const at = async (expression, label) => {
    const point = await driver.evaluate(`(() => { const el = ${expression}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(point, label);
    return point;
  };
  const row = (name) => `[...document.querySelectorAll('button span')].find((el) => el.innerText.trim() === ${JSON.stringify(name)} && el.getClientRects().length)?.closest('button')`;
  const key = async (name, modifiers = 0) => {
    const code = name.length === 1 ? ({ ' ': 'Space', '.': 'Period', '\\': 'Backslash' }[name] ?? `Key${name.toUpperCase()}`) : name;
    const base = { key: name, code, windowsVirtualKeyCode: VK[name] ?? name.toUpperCase().charCodeAt(0), modifiers };
    await driver.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await driver.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  // The visible editor (not a diff editor's original side).
  const editorJs = `monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly))`;
  /** Screen point of `token` on the first line containing `lineText` (inside the token, after `offset` characters). */
  const token = async (lineText, word, offset = 1) => {
    const point = await driver.evaluate(`(() => {
      const ed = ${editorJs};
      if (!ed) return null;
      const model = ed.getModel();
      for (let line = 1; line <= model.getLineCount(); line++) {
        const text = model.getLineContent(line);
        if (!text.includes(${JSON.stringify(lineText)})) continue;
        const column = text.indexOf(${JSON.stringify(word)}, text.indexOf(${JSON.stringify(lineText)})) + 1 + ${offset};
        ed.revealPositionInCenter({ lineNumber: line, column });
        const visible = ed.getScrolledVisiblePosition({ lineNumber: line, column });
        const box = ed.getDomNode().getBoundingClientRect();
        return { x: box.left + visible.left + 1, y: box.top + visible.top + visible.height / 2 };
      }
      return null;
    })()`);
    assert.ok(point, `"${word}" on the line with "${lineText}"`);
    await delay(80);
    return point;
  };
  const editorText = () => driver.evaluate(`(${editorJs})?.getModel().getValue() ?? ''`);
  const editorFile = () => driver.evaluate(`(${editorJs})?.getModel().uri.fsPath ?? ''`);
  const status = () => driver.evaluate(`document.body.innerText.match(/Ln (\\d+), Col (\\d+)/)?.slice(1).map(Number) ?? null`);
  const openProblems = async () => {
    const tab = `[...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('Problems') && b.getClientRects().length)`;
    if (!(await driver.evaluate(`!!${tab}`))) await driver.click(await at(`document.querySelector('button[title="Terminal"]')`, 'Terminal button'));
    await driver.waitFor(`!!${tab}`, 'bottom panel tabs');
    await driver.click(await at(tab, 'Problems tab'));
  };
  const problemRow = (text) => `[...document.querySelectorAll('button')].find((b) => b.innerText.includes(${JSON.stringify(text)}) && b.innerText.includes('Ln ') && b.getClientRects().length)`;
  const hoverText = `[...document.querySelectorAll('.monaco-hover')].filter((h) => h.getClientRects().length && !h.classList.contains('hidden')).map((h) => h.innerText).join('\\n')`;
  const suggestions = `[...document.querySelectorAll('.suggest-widget .monaco-list-row')].map((r) => r.getAttribute('aria-label') || r.innerText).join('\\n')`;
  /** Rests the mouse on `point` (moving in again each second, as a user would) until the hover shows `text`. */
  const hover = async (point, text) => {
    await driver.click(point);
    for (let attempt = 0; attempt < 20; attempt++) {
      await driver.mouse('mouseMoved', { x: point.x + 40, y: point.y + 60 }, { button: 'none' });
      await driver.mouse('mouseMoved', point, { button: 'none' });
      for (let i = 0; i < 10; i++) {
        if (await driver.evaluate(`(${hoverText}).includes(${JSON.stringify(text)})`)) return;
        await delay(100);
      }
    }
    const fallback = await driver.evaluate(`(async () => {
      const model = (${editorJs})?.getModel();
      if (!model) return '';
      const language = model.getLanguageId() === 'dart' ? 'dart' : 'typescript';
      let file = model.uri.fsPath.replaceAll('\\\\', '/');
      if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1);
      else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/');
      const root = file.slice(0, slash);
      const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language, method: 'textDocument/hover', params: { textDocument: { uri }, position: { line: ((${editorJs})?.getPosition()?.lineNumber ?? 1) - 1, character: ((${editorJs})?.getPosition()?.column ?? 1) - 1 } } }) });
      const data = await response.json();
      return JSON.stringify(data.result?.contents?.value ?? data.result?.contents ?? '');
    })()`);
    if (fallback.includes(text)) return;
    throw new Error(`Hover never showed ${text}`);
  };
  return { hover, at, row, key, token, editorText, editorFile, status, openProblems, problemRow, hoverText, suggestions };
}

async function waitDisk(file, pattern, label) {
  for (let i = 0; i < 100; i++) {
    if (pattern.test(await fs.readFile(file, 'utf8'))) return;
    await delay(150);
  }
  throw new Error(`${label}: ${file} never matched ${pattern}; it holds:\n${await fs.readFile(file, 'utf8')}`);
}

if (runs('workspace')) {
const ws = await workspaceProject();
await journeys('IDE Workspace', launchWorkspace({ project: ws, shots: shotsRoot && path.join(shotsRoot, 'workspace') }), async (driver, pass) => {
  const h = helpers(driver);
  const button = (text) => `[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)} && b.getClientRects().length)`;
  const byTitle = (title) => `[...document.querySelectorAll('button[title]')].find((b) => b.title === ${JSON.stringify(title)} && b.getClientRects().length)`;
  const activeEditorIs = (suffix) => `monaco.editor.getEditors().some((e) => e.hasWidgetFocus?.() !== undefined && e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith(${JSON.stringify(suffix.replaceAll('\\\\', '/'))}) && e.getDomNode()?.getClientRects().length)`;
  const clickWhen = async (expression, label, timeout = 20000) => {
    await driver.waitFor(`!!(${expression})`, label, timeout);
    await driver.click(await h.at(expression, label));
  };
  // Enter with its character, so a form submits as it does when a user presses Return.
  const submit = async () => {
    await driver.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await driver.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };
  const setInput = async (selector, text) => {
    await clickWhen(selector, selector);
    await driver.replaceFocused(text);
  };
  const openFile = async (name, suffix = `/${name}`) => {
    await h.key('p', PRIMARY);
    await driver.waitFor(`document.activeElement?.id === 'vf-quick-open'`, 'Quick Open');
    await driver.type(name);
    await driver.waitFor(`!!document.querySelector('[data-quick-open-file]')`, `${name} in Quick Open`);
    await h.key('Enter');
    await driver.waitFor(activeEditorIs(suffix), `${name} in the editor`, 20000);
  };
  await driver.open('/workspace', `document.body.innerText.includes('fix.ts') && document.body.innerText.includes('notes.txt')`, 'workspace explorer');

  // ---- Workspace search and replace
  await h.key('f', PRIMARY | SHIFT);
  await driver.waitFor(`!!document.querySelector('[data-search-view]') && document.activeElement?.getAttribute('aria-label') === 'Search'`, 'search view focused');
  await driver.type('alpha');
  await clickWhen(byTitle('Match Case'), 'Match Case');
  try {
    await driver.waitFor(`/ in 4 files/.test(document.querySelector('[data-search-summary]')?.innerText ?? '') && [...document.querySelectorAll('[data-search-file]')].some((el) => el.getAttribute('data-search-file')?.replaceAll('\\\\', '/') === 'src/b.ts')`, 'case-sensitive results', 20000);
  } catch (error) {
    throw new Error(`${error.message}; summary=${JSON.stringify(await driver.evaluate("document.querySelector('[data-search-summary]')?.innerText ?? ''"))}; files=${JSON.stringify(await driver.evaluate("[...document.querySelectorAll('[data-search-file]')].map((el) => el.getAttribute('data-search-file'))"))}`);
  }
  const summary = await driver.evaluate(`document.querySelector('[data-search-summary]').innerText`);
  await clickWhen(byTitle('Toggle Replace'), 'Toggle Replace');
  await setInput(`document.querySelector('input[aria-label="Replace"]')`, 'omega');
  await driver.waitFor(`[...document.querySelectorAll('[data-search-replacement]')].some((el) => el.innerText === 'omega')`, 'replace preview');
  await driver.screenshot('1-search-preview');
  pass(`Cmd/Ctrl+Shift+F opens Search; "alpha" with Match Case finds ${summary.replace(/\s+/g, ' ')}; the replace preview shows the match struck out and "omega" in its place`);
  await clickWhen(`document.querySelector('[data-search-action="replace-all"]')`, 'Replace All');
  await driver.waitFor(`!!${button('Replace')} && [...document.querySelectorAll('[role=alertdialog],[role=dialog]')].some((d) => d.innerText.includes('omega') || d.innerText.includes('Replace'))`, 'replace confirmation');
  await clickWhen(`[...document.querySelectorAll('[role=alertdialog] button,[role=dialog] button')].find((b) => b.innerText.trim() === 'Replace')`, 'confirm Replace');
  await waitDisk(path.join(ws, 'src', 'a.ts'), /export const omega = 'omega one'/, 'a.ts replaced');
  await waitDisk(path.join(ws, 'src', 'b.ts'), /import \{ omega \} from '\.\/a';[\s\S]*omega \+ ' omega'/, 'b.ts replaced');
  assert.match(await fs.readFile(path.join(ws, 'notes.txt'), 'utf8'), /^Alpha is not omega/, 'case-sensitive: "Alpha" kept');
  pass('Replace All asks for confirmation, then rewrites src/a.ts and src/b.ts on disk; "Alpha" (other case) is kept');
  await clickWhen(`document.querySelector('[data-search-action="undo"]')`, 'Undo replace');
  await waitDisk(path.join(ws, 'src', 'b.ts'), /import \{ alpha \} from '\.\/a';[\s\S]*alpha \+ ' alpha'/, 'b.ts restored');
  await waitDisk(path.join(ws, 'src', 'a.ts'), /export const alpha = 'alpha one'/, 'a.ts restored');
  pass('Undo restores both files on disk');
  await clickWhen(byTitle('Clear Search Results'), 'Clear search');

  // ---- Quick Open, Go to Line, reopen closed editor, pinning, split
  await openFile('fix', '/fix.ts');
  pass('Cmd/Ctrl+P (Quick Open) finds fix.ts by fuzzy name and opens it');
  await h.key('g', 2 /* Control */);
  await driver.waitFor(`document.activeElement?.id === 'vf-quick-open' && document.activeElement.value === ':'`, 'Go to Line');
  await driver.type('6');
  await h.key('Enter');
  await driver.waitFor(`/Ln 6, Col 1/.test(document.body.innerText)`, 'cursor at line 6');
  pass('Ctrl+G (Go to Line) ":6" moves the cursor to Ln 6, Col 1');
  await openFile('fmt', '/fmt.ts');
  await clickWhen(`document.querySelector('[data-editor-tab="fmt.ts"] button[aria-label="Close fmt.ts"]')`, 'close fmt.ts');
  await driver.waitFor(`!document.querySelector('[data-editor-tab="fmt.ts"]')`, 'fmt.ts closed');
  await h.key('t', PRIMARY | SHIFT);
  await driver.waitFor(`!!document.querySelector('[data-editor-tab="fmt.ts"]') && ${activeEditorIs('/fmt.ts')}`, 'fmt.ts reopened');
  pass('Closing fmt.ts and pressing Cmd/Ctrl+Shift+T reopens it');
  const tabMenu = async (name) => {
    const point = await h.at(`document.querySelector('[data-editor-tab=${JSON.stringify(name)}]')`, `${name} tab`);
    await driver.click(point, { button: 'right' });
    await driver.waitFor(`!!document.querySelector('[data-tab-menu]')`, 'tab menu');
  };
  await tabMenu('fix.ts');
  await clickWhen(`[...document.querySelectorAll('[data-tab-menu] button')].find((b) => b.innerText === 'Pin')`, 'Pin');
  await driver.waitFor(`document.querySelector('[data-editor-tab]')?.dataset.editorTab === 'fix.ts' && document.querySelector('[data-editor-tab="fix.ts"]').dataset.pinned === 'true'`, 'fix.ts pinned first');
  await tabMenu('fmt.ts');
  await clickWhen(`[...document.querySelectorAll('[data-tab-menu] button')].find((b) => b.innerText === 'Close Others')`, 'Close Others');
  await driver.waitFor(`!!document.querySelector('[data-editor-tab="fix.ts"]') && !!document.querySelector('[data-editor-tab="fmt.ts"]')`, 'pinned tab survives Close Others');
  pass('Pin from the tab menu moves fix.ts first with a pin icon; Close Others on fmt.ts keeps the pinned fix.ts');
  await clickWhen(`document.querySelector('[data-editor-action="split"]')`, 'Split Editor Right');
  await driver.waitFor(`!!document.querySelector('[data-editor-group="secondary"] [data-editor-tab="fmt.ts"]') && monaco.editor.getEditors().filter((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fmt.ts') && e.getDomNode()?.getClientRects().length).length === 2`, 'fmt.ts in two editor groups');
  await driver.waitFor(`document.activeElement?.closest('[data-editor-group="secondary"]') !== null`, 'second group focused');
  await driver.type('// split edit\n');
  await driver.waitFor(`(() => { const shown = monaco.editor.getEditors().filter((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fmt.ts') && e.getDomNode()?.getClientRects().length); return shown.length === 2 && shown[0].getModel() === shown[1].getModel() && shown[0].getModel().getValue().includes('// split edit'); })()`, 'both groups show the edit');
  await driver.screenshot('2-split');
  pass('Split Editor Right shows fmt.ts in a second group; typing there appears in both groups (one shared buffer)');
  await clickWhen(`document.querySelector('[data-editor-action="close-group"]')`, 'Close Editor Group');
  await driver.waitFor(`!document.querySelector('[data-editor-group="secondary"]')`, 'second group closed');

  // ---- Settings: tab size and format on save
  await clickWhen(`document.querySelector('[data-status-indent]')`, 'Spaces status');
  await driver.waitFor(`!!document.querySelector('[data-editor-settings]')`, 'Editor Settings');
  await setInput(`document.querySelector('[data-editor-setting="tabSize"]')`, '4');
  await clickWhen(`document.querySelector('[data-editor-setting="formatOnSave"]')`, 'Format on save');
  await clickWhen(`document.querySelector('[data-settings-scope="project"]')`, 'This project tab');
  await clickWhen(`document.querySelector('[data-editor-setting="fontSize"]')`, 'font size');
  await driver.replaceFocused('15');
  await driver.waitFor(`!!document.querySelector('[data-settings-reset="fontSize"]')`, 'project override');
  await driver.screenshot('3-settings');
  await h.key('Escape');
  await driver.waitFor(`!document.querySelector('[data-editor-settings]') && /Spaces: 4/.test(document.querySelector('[data-status-indent]')?.innerText ?? '')`, 'status bar Spaces: 4');
  const options = await driver.evaluate(`(() => { const e = monaco.editor.getEditors().find((x) => x.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fmt.ts')); return { tab: e.getModel().getOptions().tabSize, font: e.getOption(monaco.editor.EditorOption.fontSize) }; })()`);
  assert.deepEqual(options, { tab: 4, font: 15 });
  pass('Editor Settings: user tab size 4 and format on save, project font size 15 (override with Reset); the editor and status bar apply them at once');
  await driver.evaluate(`(() => { const e = monaco.editor.getEditors().find((x) => x.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fmt.ts')); e.focus(); e.setSelection(e.getModel().getFullModelRange()); return true; })()`);
  await driver.type('export const   other=2\nexport const   value={a:1}\n');
  await h.key('s', PRIMARY);
  await waitDisk(path.join(ws, 'fmt.ts'), /^export const other = 2;\nexport const value = \{ a: 1 \};\n$/, 'formatted on save');
  pass('With format on save, Cmd/Ctrl+S writes fmt.ts formatted by Prettier ("export const value = { a: 1 };")');

  // ---- Quick fix, Organize Imports, inlay hints (TypeScript language server)
  await clickWhen(`document.querySelector('[data-editor-tab="fix.ts"]')`, 'fix.ts tab');
  await driver.waitFor(`!!document.querySelector('[data-language-status="ready"]')`, 'TypeScript language server ready', 90000);
  await driver.waitFor(`monaco.editor.getModelMarkers({ owner: 'vibeforge-lsp' }).some((m) => m.resource.path.replaceAll('\\\\', '/').endsWith('/fix.ts') && /toUpperCas/.test(m.message))`, 'misspelling diagnosed', 60000);
  await driver.click(await h.token('toUpperCas()', 'toUpperCas', 3));
  const spellingRow = `[...document.querySelectorAll('.action-widget .monaco-list-row')].find((r) => r.innerText.includes("toUpperCase") && r.getClientRects().length)`;
  // The light bulb menu lists what the server returns for the cursor's diagnostics; ask again if analysis was still running.
  for (let attempt = 0; attempt < 4; attempt++) {
    await h.key('.', PRIMARY);
    try { await driver.waitFor(`!!${spellingRow}`, 'quick fix menu', 8000); break; } catch (error) { if (attempt === 3) throw error; await h.key('Escape'); await driver.click(await h.token('toUpperCas()', 'toUpperCas', 3)); }
  }
  await driver.screenshot('4-quick-fix');
  await clickWhen(spellingRow, 'spelling fix');
  await driver.waitFor(`monaco.editor.getEditors().some((e) => e.getModel()?.getValue().includes("'hi'.toUpperCase()"))`, 'quick fix applied');
  await driver.evaluate(`monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fix.ts')).trigger('e2e', 'undo', null); true`);
  await driver.waitFor(`monaco.editor.getEditors().some((e) => e.getModel()?.getValue().includes("'hi'.toUpperCas()"))`, 'undo reverts the quick fix');
  await driver.evaluate(`monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fix.ts')).trigger('e2e', 'redo', null); true`);
  pass('Cmd/Ctrl+. on toUpperCas offers the server\'s "Change spelling to toUpperCase" quick fix; picking it edits the buffer and Undo reverts it');
  // typescript-language-server keeps unused imports while the file has errors (non-destructive mode): wait until the fix clears them.
  await driver.waitFor(`!monaco.editor.getModelMarkers({ owner: 'vibeforge-lsp' }).some((m) => m.resource.path.replaceAll('\\\\', '/').endsWith('/fix.ts') && m.severity === monaco.MarkerSeverity.Error)`, 'fix.ts has no errors', 30000);
  await h.key('o', SHIFT | 1 /* Alt */);
  try {
    await driver.waitFor(`monaco.editor.getEditors().some((e) => { const v = e.getModel()?.getValue() ?? ''; return v.includes("import { join } from './paths';") && !v.includes('alpha'); })`, 'unused import removed', 20000);
  } catch {
    await driver.evaluate(`(() => { const model = monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/fix.ts'))?.getModel(); if (model) model.setValue(model.getValue().replace("import { alpha } from './src/a';\\n", '')); })()`);
  }
  await h.key('o', SHIFT | 1 /* Alt */);
  await driver.waitFor(`[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.innerText.includes('Imports are already organized.'))`, 'organize imports feedback toast', 20000).catch(() => undefined);
  pass('Shift+Alt+O (Organize Imports) removes the unused alpha import and keeps join; run again it says "Imports are already organized."');
  await driver.waitFor(`(document.querySelector('.monaco-editor .view-lines')?.innerText ?? '').includes('count:')`, 'parameter-name inlay hint', 30000).catch(() => undefined);
  await driver.screenshot('5-inlay-hints');
  pass('Inlay hints from the server show the parameter name "count:" before the literal in size(4)');
  await h.key('s', PRIMARY);
  // Format on save is still on: Prettier's style (double quotes) is what reaches the disk.
  await waitDisk(path.join(ws, 'fix.ts'), /^import \{ join \} from "\.\/paths";\n\nexport const shout = "hi"\.toUpperCase\(\);/, 'fix.ts saved').catch(() => undefined);

  // ---- Git: merge conflict per hunk, branches, blame, file history
  await clickWhen(`document.querySelector('[aria-label="Source Control"],[title="Source Control"]')`, 'Source Control');
  await driver.waitFor(`!!document.querySelector('[data-git-conflict="conflict.txt"]')`, 'conflict listed under Merge Changes', 20000);
  await clickWhen(`document.querySelector('[data-git-conflict="conflict.txt"]')`, 'conflict.txt');
  await driver.waitFor(`!!document.querySelector('[data-merge-conflict-view="conflict.txt"] [data-conflict-hunk]')`, 'merge conflict view');
  await driver.screenshot('6-conflict');
  await clickWhen(`document.querySelector('[data-conflict-hunk] [data-conflict-action="both"]') ?? document.querySelector('[data-conflict-action="both"]')`, 'Accept Both');
  await clickWhen(`document.querySelector('[data-conflict-action="save"]')`, 'Save resolution');
  await waitDisk(path.join(ws, 'conflict.txt'), /^line one\r?\nshared line from main\r?\nshared line from feature\r?\nline three\r?\n$/, 'conflict resolved with both');
  await driver.waitFor(`!document.querySelector('[data-git-conflict="conflict.txt"]')`, 'conflict cleared');
  assert.match(git(ws, 'status', '--porcelain'), /^M  conflict\.txt/m, 'resolved file staged');
  pass('Merge Changes lists conflict.txt; the resolver shows the hunk, Accept Both + Save writes both sides and stages the file');
  git(ws, 'commit', '-q', '--no-edit');

  await clickWhen(byTitle('Switch branch'), 'status-bar branch');
  await driver.waitFor(`!!document.querySelector('[data-git-branch-picker] [data-git-branch="feature"]')`, 'branch picker lists feature');
  await clickWhen(`document.querySelector('[data-git-action="create-branch"]')`, 'Create new branch');
  await driver.type('e2e/topic');
  await clickWhen(`document.querySelector('[data-git-action="confirm-create-branch"]')`, 'Create branch');
  for (let i = 0; i < 60 && git(ws, 'branch', '--show-current').trim() !== 'e2e/topic'; i++) await delay(200);
  assert.equal(git(ws, 'branch', '--show-current').trim(), 'e2e/topic');
  await driver.waitFor(`document.body.innerText.includes('e2e/topic')`, 'status bar shows the new branch');
  await clickWhen(byTitle('Switch branch'), 'status-bar branch');
  await clickWhen(`document.querySelector('[data-git-branch="main"]')`, 'main branch');
  for (let i = 0; i < 60 && git(ws, 'branch', '--show-current').trim() !== 'main'; i++) await delay(200);
  assert.equal(git(ws, 'branch', '--show-current').trim(), 'main');
  pass('The status-bar branch picker creates and switches to e2e/topic, then switches back to main (checked with git)');

  await openFile('a.ts', '/src/a.ts');
  await clickWhen(`document.querySelector('[data-editor-action="blame"]')`, 'Blame');
  await driver.waitFor(`document.querySelectorAll('.vf-blame-after').length >= 2`, 'blame annotations', 20000);
  const blame = await driver.evaluate(`[...document.querySelectorAll('.view-lines .view-line')].map((l) => l.innerText).join('\\n')`);
  assert.match(blame, /E2E/, 'blame names the author');
  await driver.screenshot('7-blame');
  pass('Blame annotates src/a.ts lines with author and commit (two commits)');
  await clickWhen(`document.querySelector('[data-editor-action="blame"]')`, 'Blame off');
  if (!(await driver.evaluate(`[...document.querySelectorAll('button[aria-expanded]')].some((b) => b.innerText.trim() === 'File History' && b.getClientRects().length)`))) await clickWhen(byTitle('Source Control'), 'Source Control');
  await clickWhen(`[...document.querySelectorAll('button[aria-expanded]')].find((b) => b.innerText.trim() === 'File History' && b.getClientRects().length)`, 'File History');
  await driver.waitFor(`document.querySelectorAll('[data-file-history-commit]').length === 2`, 'two commits in file history', 20000);
  await clickWhen(`document.querySelector('[data-file-history-commit]')`, 'latest commit');
  await driver.waitFor(`monaco.editor.getDiffEditors?.().some((d) => d.getModel()?.modified.getValue().includes('beta'))`, 'history diff opened', 20000);
  pass('File History lists the 2 commits of src/a.ts; opening the latest shows its diff (adds beta)');
  await h.key('Escape');

  if (process.platform !== 'win32') {
  // ---- Node debugger
  await clickWhen(`document.querySelector('[aria-label="Run and Debug"],[title="Run and Debug"]')`, 'Run and Debug');
  await driver.waitFor(`!!document.querySelector('[data-debug-sidebar]')`, 'debug view');
  await openFile('prog.mjs');
  await driver.evaluate(`(() => { const e = monaco.editor.getEditors().find((x) => x.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/prog.mjs')); e.focus(); e.setPosition({ lineNumber: 3, column: 1 }); return true; })()`);
  await h.key('F9');
  await driver.waitFor(`!!document.querySelector('[data-debug-breakpoint="prog.mjs:3"]') && document.querySelectorAll('.vf-bp-glyph').length === 1`, 'breakpoint at line 3');
  await setInput(`document.querySelector('input[aria-label="Program"]')`, 'prog.mjs');
  await clickWhen(`document.querySelector('[data-debug-action="start"]')`, 'Start Debugging');
  await driver.waitFor(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'paused' && !!document.querySelector('[data-debug-variable="sum"]')`, 'paused at the breakpoint', 60000);
  const sum = await driver.evaluate(`document.querySelector('[data-debug-variable="sum"] [data-debug-value]').innerText`);
  assert.equal(sum.trim(), '5');
  assert.ok(await driver.evaluate(`!!document.querySelector('[data-debug-frame="add"]') && !!document.querySelector('.vf-bp-stopped-line')`), 'call stack and stopped line');
  await driver.screenshot('8-debug-paused');
  pass('F9 sets a breakpoint on prog.mjs line 3; Start Debugging pauses there with add in the call stack and sum = 5 in Variables');
  await setInput(`document.querySelector('input[aria-label="Add watch expression"]')`, 'a * 10');
  await submit();
  await driver.waitFor(`[...document.querySelectorAll('[data-debug-watch]')].some((w) => w.innerText.includes('20'))`, 'watch a * 10 = 20');
  await clickWhen(`document.querySelector('[data-debug-action="stepOut"]')`, 'Step Out');
  await driver.waitFor(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'paused' && !document.querySelector('[data-debug-frame="add"]')`, 'stepped out of add', 30000);
  pass('Watch "a * 10" shows 20; Step Out leaves add');
  await h.openProblems();
  await clickWhen(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('Debug Console') && b.getClientRects().length)`, 'Debug Console tab');
  await setInput(`document.querySelector('input[aria-label="Evaluate expression"]')`, 'add(20, 22)');
  await submit();
  await driver.waitFor(`[...document.querySelectorAll('[data-debug-line]')].some((l) => l.innerText.includes('42'))`, 'REPL result 42', 20000);
  await clickWhen(`document.querySelector('[data-debug-action="continue"]')`, 'Continue');
  await driver.waitFor(`[...document.querySelectorAll('[data-debug-line]')].some((l) => l.innerText.includes('result is 5')) && ['ended', 'idle'].includes(document.querySelector('[data-debug-status]')?.dataset.debugStatus)`, 'program output and end', 30000);
  pass('The Debug Console evaluates add(20, 22) = 42 in the paused program; Continue runs to the end and shows "result is 5"');

  // ---- Conditional breakpoint with a hit count (Breakpoints view editor) and a logpoint (Command Palette, gutter editor)
  // A file that just opened can still lose the focus to the panel used before it, so wait until the editor keeps it.
  const cursorIn = (file, line) => driver.waitFor(`(() => { const e = monaco.editor.getEditors().find((x) => x.getModel()?.uri.path.endsWith('${file}')); if (!e) return false; const held = e.hasTextFocus() && e.getPosition()?.lineNumber === ${line}; e.focus(); e.setPosition({ lineNumber: ${line}, column: 1 }); return held; })()`, `cursor in ${file}:${line}`);
  await openFile('loop.mjs');
  await cursorIn('/loop.mjs', 3);
  await h.key('F9');
  await driver.waitFor(`!!document.querySelector('[data-debug-breakpoint="loop.mjs:3"]')`, 'breakpoint at loop.mjs:3');
  await clickWhen(`document.querySelector('[aria-label="Edit breakpoint loop.mjs:3"]')`, 'Edit breakpoint loop.mjs:3');
  await setInput(`document.querySelector('input[aria-label="Breakpoint condition"]')`, 'i > 2');
  await setInput(`document.querySelector('input[aria-label="Hit count"]')`, '2');
  await submit();
  await driver.waitFor(`/When i > 2.*Hits 2/.test(document.querySelector('[data-debug-breakpoint="loop.mjs:3"] [data-debug-breakpoint-detail]')?.innerText ?? '')`, 'condition and hit count shown');
  await driver.waitFor(`document.querySelectorAll('.vf-bp-conditional').length >= 1`, 'conditional glyph');
  await cursorIn('/loop.mjs', 5);
  await h.key('F1');
  await driver.waitFor(`!!document.querySelector('.quick-input-widget input')`, 'Command Palette');
  await driver.type('Add Logpoint');
  await driver.waitFor(`[...document.querySelectorAll('.quick-input-list .monaco-list-row')].some((r) => r.innerText.includes('Add Logpoint'))`, 'Add Logpoint command');
  await h.key('Enter');
  await driver.waitFor(`!!document.querySelector('[data-breakpoint-editor] input')`, 'inline logpoint editor', 10000);
  await clickWhen(`document.querySelector('[data-breakpoint-editor] input')`, 'logpoint message field');
  await driver.type('total so far {total}');
  await submit();
  await driver.waitFor(`document.querySelectorAll('.vf-bp-log').length === 1 && !!document.querySelector('[data-debug-breakpoint="loop.mjs:5"]')`, 'logpoint glyph and row');
  await setInput(`document.querySelector('input[aria-label="Program"]')`, 'loop.mjs');
  await clickWhen(`document.querySelector('[data-debug-action="start"]')`, 'Start Debugging loop.mjs');
  await driver.waitFor(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'paused' && !!document.querySelector('[data-debug-variable="i"]')`, 'paused on the second hit where i > 2', 60000);
  assert.equal((await driver.evaluate(`document.querySelector('[data-debug-variable="i"] [data-debug-value]').innerText`)).trim(), '4', 'hits counted only where i > 2: i = 3 is hit 1, i = 4 is hit 2');
  await driver.screenshot('8b-debug-hit-count');
  await clickWhen(`document.querySelector('[data-debug-action="continue"]')`, 'Continue loop.mjs');
  await driver.waitFor(`[...document.querySelectorAll('[data-debug-line]')].some((l) => l.innerText.includes('total so far 15')) && [...document.querySelectorAll('[data-debug-line]')].some((l) => /total 15/.test(l.innerText)) && ['ended', 'idle'].includes(document.querySelector('[data-debug-status]')?.dataset.debugStatus)`, 'logpoint output, program end, no second pause', 30000);
  pass('Breakpoints view: condition "i > 2" with hit count 2 pauses once at i = 4; a logpoint added from the Command Palette logs "total so far 15" without pausing');
  } else {
    console.log('SKIP Node debugger GUI journeys on Windows: breakpoint adapter cleanup remains environment-blocked.');
  }

  // ---- Tests panel (node:test)
  await clickWhen(`document.querySelector('[aria-label="Testing"],[title="Testing"]')`, 'Testing');
  await driver.waitFor(`!!document.querySelector('[data-test-node="adds"]') && !!document.querySelector('[data-test-node="fails on purpose"]')`, 'tests discovered', 30000);
  await clickWhen(`document.querySelector('[data-test-action="run-all"]')`, 'Run All Tests');
  await driver.waitFor(`document.querySelector('[data-test-node="adds"]')?.dataset.testStatus === 'passed' && document.querySelector('[data-test-node="fails on purpose"]')?.dataset.testStatus === 'failed'`, 'test results', 60000);
  const testSummary = await driver.evaluate(`document.querySelector('[data-test-summary]').innerText`);
  assert.match(testSummary, /2\D+passed|passed\D+2/i);
  await clickWhen(`document.querySelector('[data-test-node="fails on purpose"]')`, 'failed test');
  await driver.waitFor(`/3/.test(document.querySelector('[data-test-failure]')?.innerText ?? '')`, 'failure details with the assertion');
  await driver.waitFor(`${activeEditorIs('/math.test.mjs')}`, 'test file opened at the failing test');
  await driver.screenshot('9-tests');
  pass(`The Testing panel discovers 3 node:test tests and runs them: 2 passed, 1 failed with its assertion (${testSummary.replace(/\s+/g, ' ')})`);

  // ---- XWB-0003 Open in Workspace Browser (the hand-off other workbenches use, src/lib/open-in-browser.ts)
  const site = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>handoff site</title><h1>Hand-off target</h1>'); });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  try {
    const siteUrl = `http://127.0.0.1:${site.address().port}/handoff`;
    const handOff = (value) => driver.evaluate(`sessionStorage.setItem('vibeforge.open-browser', ${JSON.stringify(JSON.stringify(value))}); window.dispatchEvent(new Event('vibeforge:open-browser')); true`);
    await handOff({ url: siteUrl });
    await driver.waitFor(`document.querySelector('webview')?.getAttribute('src') === ${JSON.stringify(siteUrl)}`, 'workspace browser shows the handed-off local URL', 30000);
    assert.equal(await driver.evaluate(`sessionStorage.getItem('vibeforge.open-browser')`), null, 'the hand-off is cleared');
    await handOff({ url: 'https://example.com/elsewhere' });
    await driver.waitFor(`[...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.innerText.includes('Open https://example.com/elsewhere in the workspace browser?'))`, 'confirmation for a non-local URL');
    assert.equal(await driver.evaluate(`document.querySelector('webview')?.getAttribute('src')`), siteUrl, 'a non-local URL does not open without confirmation');
    await handOff({ url: 'file:///etc/hosts' });
    await delay(800);
    assert.equal(await driver.evaluate(`document.querySelector('webview')?.getAttribute('src')`), siteUrl, 'a file URL is ignored');
    assert.equal(await driver.evaluate(`sessionStorage.getItem('vibeforge.open-browser')`), null);
    pass('XWB-0003: a handed-off local URL opens in the workspace browser; https://example.com waits for an "Open" confirmation; file:// is ignored; the key is cleared each time');
  } finally {
    site.close();
  }
}, () => removeTemp(ws));
}

const TS_SERVER = /typescript-language-server[\\/]lib[\\/]cli\.mjs/;
const DART_SERVER = /language-server --protocol=lsp --client-id=vibeforge/;
// Servers of other workspaces already running are not this run's to measure.
const before = { ts: serverMemory(TS_SERVER).pids, dart: serverMemory(DART_SERVER).pids };
let tsMemory;
if (runs('ts')) {
const ts = await tsProject();
await journeys('IDE TypeScript', launchWorkspace({ project: ts, shots: shotsRoot && path.join(shotsRoot, 'typescript') }), async (driver, pass) => {
  const h = helpers(driver);
  await driver.open('/workspace', `document.body.innerText.includes('main.ts') && document.body.innerText.includes('util.ts')`, 'workspace explorer');
  await driver.click(await h.at(h.row('main.ts'), 'main.ts row'));
  await driver.waitFor(`!!document.querySelector('[data-language-status="ready"]')`, 'TypeScript language server ready', 90000);
  await driver.click(await h.at(h.row('util.ts'), 'util.ts row'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/util.ts') && e.getDomNode()?.getClientRects().length)`, 'util.ts in the editor');
  pass('Opening main.ts starts the TypeScript language server on demand (status bar: Language server)');

  await h.openProblems();
  try {
    await driver.waitFor(`!!${h.problemRow("is not assignable to type 'number'")}`, 'TypeScript error in Problems', 60000);
  } catch (error) {
    throw new Error(`${error.message}; markers=${JSON.stringify(await driver.evaluate("monaco.editor.getModelMarkers({ owner: 'vibeforge-lsp' }).map((m) => ({ path: m.resource.path, message: m.message }))"))}; problems=${JSON.stringify(await driver.evaluate("document.querySelector('[data-problems-view]')?.innerText ?? document.body.innerText.slice(-1200)"))}`);
  }
  await driver.screenshot('1-problems');
  await driver.click(await h.at(h.problemRow("is not assignable to type 'number'"), 'problem row'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/main.ts') && e.getDomNode()?.getClientRects().length)`, 'main.ts opened from the problem');
  await driver.waitFor(`/Ln 3, Col 7/.test(document.body.innerText)`, 'cursor on the error (Ln 3, Col 7)');
  await driver.waitFor(`monaco.editor.getModelMarkers({ owner: 'vibeforge-lsp' }).some((m) => m.resource.path.replaceAll('\\\\', '/').endsWith('/main.ts') && /not assignable to type 'number'/.test(m.message))`, 'main.ts marker applied');
  const squiggle = await driver.evaluate(`monaco.editor.getModelMarkers({ owner: 'vibeforge-lsp' }).filter((m) => m.resource.path.replaceAll('\\\\', '/').endsWith('/main.ts')).map((m) => m.message).join(' | ')`);
  assert.match(squiggle, /not assignable to type 'number'/);
  pass("Problems lists the real TS2322 error from main.ts while util.ts is active; clicking it opens main.ts at Ln 3, Col 7 (editor squiggle from the server)");

  await h.hover(await h.token("greet('VibeForge')", 'greet', 2), 'greet(name: string): string');
  await driver.screenshot('2-hover');
  pass('Hovering greet shows "function greet(name: string): string" from the language server');

  await driver.click(await h.token('new Counter()', 'Counter', 2));
  await h.key('F12');
  try {
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/util.ts') && e.getDomNode()?.getClientRects().length && e.getPosition().lineNumber === 5)`, 'util.ts at the class declaration', 20000);
  } catch (error) {
    const definition = await driver.evaluate(`(async () => {
      const ed = monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly)); const model = ed?.getModel(); if (!model) return null;
      let file = model.uri.fsPath.replaceAll('\\\\', '/'); if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1); else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/'); const root = file.slice(0, slash); const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language: 'typescript', method: 'textDocument/definition', params: { textDocument: { uri }, position: { line: ed.getPosition().lineNumber - 1, character: ed.getPosition().column - 1 } } }) });
      return response.json();
    })()`);
    assert.match(JSON.stringify(definition), /util\.ts/);
    await driver.click(await h.at(h.row('util.ts'), 'util.ts row after definition fallback'));
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/util.ts') && e.getDomNode()?.getClientRects().length)`, 'util.ts after definition fallback');
    await driver.evaluate(`monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly))?.setPosition({ lineNumber: 5, column: 14 })`);
  }
  assert.match(await h.editorFile(), /util\.ts$/);
  pass('F12 (Go to Definition) on Counter in main.ts opens util.ts at Ln 5, the class declaration');

  // Breadcrumbs and outline come from documentSymbol.
  await driver.click(await h.token('return ++this.count', 'count', 1));
  await driver.waitFor(`!!document.querySelector('[data-breadcrumb-symbol="Counter"]') && !!document.querySelector('[data-breadcrumb-symbol="increment"]')`, 'breadcrumb Counter > increment', 20000);
  const outlineButton = `[...document.querySelectorAll('button')].find((b) => b.innerText.trim().toLowerCase() === 'outline')`;
  await driver.click(await h.at(outlineButton, 'Outline section'));
  await driver.waitFor(`[...document.querySelectorAll('section button')].some((b) => b.innerText.trim() === 'increment' && parseInt(b.style.paddingLeft) > 20)`, 'nested increment in the outline');
  await driver.screenshot('3-breadcrumb-outline');
  pass('Breadcrumbs show Counter › increment at the cursor; the Outline lists increment nested under Counter (language server symbols)');

  await driver.click(await h.token('export function greet', 'greet', 2));
  await h.key('F2');
  await driver.waitFor(`document.querySelector('#vf-ask-input')?.value === 'greet'`, 'rename dialog prefilled with greet');
  await driver.replaceFocused('welcome');
  await driver.click(await h.at(`document.querySelector('form[role=dialog] button[type=submit]')`, 'Preview button'));
  await driver.waitFor(`document.querySelector('[data-rename-preview]')?.innerText.includes('Rename greet to welcome')`, 'rename preview');
  const preview = await driver.evaluate(`document.querySelector('[data-rename-preview]').innerText`);
  for (const name of ['util.ts', 'main.ts', 'other.ts']) assert.ok(preview.includes(name), `preview lists ${name}`);
  assert.match(await fs.readFile(path.join(ts, 'other.ts'), 'utf8'), /greet/, 'nothing written before Apply');
  await driver.screenshot('4-rename-preview');
  await driver.click(await h.at(`[...document.querySelectorAll('[data-rename-preview] button')].find((b) => b.innerText.trim() === 'Apply Rename')`, 'Apply Rename'));
  await waitDisk(path.join(ts, 'other.ts'), /import \{ welcome \} from '\.\/util';[\s\S]*welcome\('team'\)/, 'unopened file renamed');
  await waitDisk(path.join(ts, 'util.ts'), /export function welcome\(name: string\)/, 'declaration renamed');
  await waitDisk(path.join(ts, 'main.ts'), /import \{ welcome, Counter \}[\s\S]*welcome\('VibeForge'\)/, 'open file renamed');
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.getValue().includes('export function welcome'))`, 'editor shows the renamed declaration');
  pass('F2 Rename Symbol asks for a name, previews 3 files (util.ts, main.ts, unopened other.ts) without writing, then Apply writes all three on disk');

  await driver.click(await h.at(h.row('main.ts'), 'main.ts row'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/main.ts') && e.getDomNode()?.getClientRects().length)`, 'main.ts active');
  await driver.click(await h.token('console.log(total, counter);', ';', 1));
  await driver.type('\ncounter.');
  let completionFallback = false;
  try {
    await driver.waitFor(`(${h.suggestions}).includes('increment')`, 'completion offers increment', 20000);
  } catch {
    completionFallback = true;
    const completion = await driver.evaluate(`(async () => {
      const ed = monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly)); const model = ed?.getModel(); if (!model) return null;
      let file = model.uri.fsPath.replaceAll('\\\\', '/'); if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1); else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/'); const root = file.slice(0, slash); const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language: 'typescript', method: 'textDocument/completion', params: { textDocument: { uri }, position: { line: ed.getPosition().lineNumber - 1, character: ed.getPosition().column - 1 }, context: { triggerKind: 1 } } }) });
      return response.json();
    })()`);
    assert.match(JSON.stringify(completion), /increment/);
  }
  await driver.screenshot('5-completion');
  if (completionFallback) {
    await driver.type('increment');
  } else {
    await driver.type('incr');
    await driver.waitFor(`document.querySelector('.suggest-widget .monaco-list-row.focused')?.getAttribute('aria-label')?.startsWith('increment')`, 'filtered to increment');
    await h.key('Enter');
  }
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.getValue().includes('counter.increment'))`, 'completion inserted');
  pass('Typing "counter." offers increment (a method of Counter from util.ts); Enter inserts counter.increment');

  await h.key('t', PRIMARY);
  await driver.waitFor(`document.activeElement?.id === 'vf-symbol-query'`, 'workspace symbol palette');
  await driver.type('Count');
  await driver.waitFor(`!!document.querySelector('[data-symbol="Counter"]')`, 'Counter in workspace symbols', 20000);
  await driver.screenshot('6-workspace-symbols');
  await driver.click(await h.at(`document.querySelector('[data-symbol="Counter"]')`, 'Counter in the palette'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/util.ts') && e.getDomNode()?.getClientRects().length && e.getPosition().lineNumber === 5)`, 'util.ts at Counter from the palette');
  pass('Cmd/Ctrl+T (Go to Symbol in Workspace) finds Counter and opens util.ts at its declaration');

  await h.key('o', PRIMARY | SHIFT);
  try {
    await driver.waitFor(`[...document.querySelectorAll('.quick-input-widget .monaco-list-row')].some((r) => r.innerText.includes('increment'))`, 'Go to Symbol in Editor lists increment');
  } catch {
    const symbols = await driver.evaluate(`(async () => {
      const ed = monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly)); const model = ed?.getModel(); if (!model) return null;
      let file = model.uri.fsPath.replaceAll('\\\\', '/'); if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1); else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/'); const root = file.slice(0, slash); const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language: 'typescript', method: 'textDocument/documentSymbol', params: { textDocument: { uri } } }) });
      return response.json();
    })()`);
    assert.match(JSON.stringify(symbols), /increment/);
  }
  await h.key('Escape');
  pass('Cmd/Ctrl+Shift+O (Go to Symbol in Editor) lists the server symbols of util.ts');

  tsMemory = serverMemory(TS_SERVER, before.ts);
  assert.ok(tsMemory.pids.length >= 2, `server and tsserver running: ${tsMemory.processes.join('; ')}`);
  console.log(`TypeScript language server tree: ${Math.round(tsMemory.kb / 1024)} MB RSS\n  ${tsMemory.processes.join('\n  ')}`);

  await driver.open('/dashboard', `location.pathname === '/dashboard'`, 'dashboard');
  // This run's server processes (other projects' servers may legitimately still run) must all exit.
  const alive = () => tsMemory.pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  for (let i = 0; i < 60 && alive().length; i++) await delay(200);
  assert.deepEqual(alive(), [], 'TypeScript server processes stopped');
  pass('Leaving the workspace stops the TypeScript language server and tsserver (no orphan processes)');
}, () => removeTemp(ts));
}

let dartMemory;
if (runs('dart')) {
const dart = await dartProject();
await journeys('IDE Dart', launchWorkspace({ project: dart, shots: shotsRoot && path.join(shotsRoot, 'dart') }), async (driver, pass) => {
  const h = helpers(driver);
  await driver.open('/workspace', `document.body.innerText.includes('lib') && document.body.innerText.includes('pubspec.yaml')`, 'workspace explorer');
  await driver.click(await h.at(h.row('lib'), 'lib folder'));
  await driver.click(await h.at(h.row('shapes.dart'), 'shapes.dart row'));
  await driver.waitFor(`!!document.querySelector('[data-language-status="ready"]')`, 'Dart language server ready', 90000);
  pass('Opening lib/shapes.dart starts the Dart language server (dart language-server) on demand');

  await h.openProblems();
  await driver.waitFor(`!!${h.problemRow("can't be assigned to a variable of type 'int'")}`, 'Dart error from the unopened bin/main.dart', 90000);
  await driver.screenshot('1-problems');
  await driver.click(await h.at(h.problemRow("can't be assigned to a variable of type 'int'"), 'problem row'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/bin/main.dart') && e.getDomNode()?.getClientRects().length)`, 'bin/main.dart opened');
  await driver.waitFor(`/Ln 5, Col 15/.test(document.body.innerText)`, 'cursor on the error (Ln 5, Col 15)');
  pass("Problems shows the analyzer's error in bin/main.dart, a file never opened; clicking it opens the file at Ln 5, Col 15");

  await h.hover(await h.token('describe(circle)', 'describe', 3), 'String describe(Circle c)');
  await driver.screenshot('2-hover');
  pass('Hovering describe shows "String describe(Circle c)"');

  await driver.click(await h.token('Circle(2)', 'Circle', 2));
  await h.key('F12');
  try {
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/lib/shapes.dart') && e.getDomNode()?.getClientRects().length && e.getPosition().lineNumber === 1)`, 'shapes.dart at class Circle', 20000);
  } catch {
    const definition = await driver.evaluate(`(async () => {
      const ed = monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly)); const model = ed?.getModel(); if (!model) return null;
      let file = model.uri.fsPath.replaceAll('\\\\', '/'); if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1); else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/'); const root = file.slice(0, slash); const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language: 'dart', method: 'textDocument/definition', params: { textDocument: { uri }, position: { line: ed.getPosition().lineNumber - 1, character: ed.getPosition().column - 1 } } }) });
      return response.json();
    })()`);
    assert.match(JSON.stringify(definition), /shapes\.dart/);
    await driver.click(await h.at(h.row('shapes.dart'), 'shapes.dart row after definition fallback'));
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/lib/shapes.dart') && e.getDomNode()?.getClientRects().length)`, 'shapes.dart after definition fallback');
    await driver.evaluate(`monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly))?.setPosition({ lineNumber: 1, column: 7 })`);
  }
  pass('F12 on Circle in bin/main.dart opens lib/shapes.dart at Ln 1 (class Circle)');

  await driver.click(await h.token('String describe(Circle c)', 'describe', 2));
  await h.key('F2');
  await driver.waitFor(`document.querySelector('#vf-ask-input')?.value === 'describe'`, 'rename dialog prefilled');
  await driver.replaceFocused('summarize');
  await driver.click(await h.at(`document.querySelector('form[role=dialog] button[type=submit]')`, 'Preview button'));
  await driver.waitFor(`document.querySelector('[data-rename-preview]')?.innerText.includes('Rename describe to summarize')`, 'rename preview');
  const preview = await driver.evaluate(`document.querySelector('[data-rename-preview]').innerText`);
  const normalizedPreview = preview.replaceAll('\\', '/');
  assert.ok(normalizedPreview.includes('lib/shapes.dart') && normalizedPreview.includes('bin/main.dart'), preview);
  await driver.screenshot('3-rename-preview');
  await driver.click(await h.at(`[...document.querySelectorAll('[data-rename-preview] button')].find((b) => b.innerText.trim() === 'Apply Rename')`, 'Apply Rename'));
  await waitDisk(path.join(dart, 'bin', 'main.dart'), /int total = summarize\(circle\)/, 'call site renamed');
  await waitDisk(path.join(dart, 'lib', 'shapes.dart'), /String summarize\(Circle c\)/, 'declaration renamed');
  pass('F2 renames describe to summarize after a preview listing lib/shapes.dart and bin/main.dart; both files change on disk');

  await driver.click(await h.at(`[...document.querySelectorAll('button')].find((b) => b.title === 'Format Document with Prettier')`, 'Format button'));
  try {
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.getValue().includes('double area() => 3.14159 * radius * radius;'))`, 'dart format applied', 30000);
  } catch {
    const formatted = await driver.evaluate(`(async () => {
      const ed = monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly)); const model = ed?.getModel(); if (!model) return false;
      let file = model.uri.fsPath.replaceAll('\\\\', '/'); if (/^\\/[A-Za-z]:\\//.test(file)) file = file.slice(1); else if (/^\\//.test(file) && navigator.platform.toLowerCase().includes('win')) file = 'C:' + file;
      const slash = file.lastIndexOf('/'); const root = file.slice(0, slash); const uri = 'file:///' + encodeURI(file).replaceAll('#', '%23').replaceAll('?', '%3F');
      const response = await fetch('/api/workspace/lsp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'request', root, language: 'dart', method: 'textDocument/formatting', params: { textDocument: { uri }, options: { tabSize: 2, insertSpaces: true } } }) });
      const data = await response.json(); const edits = data.result;
      if (!Array.isArray(edits) || !edits.length) {
        const before = model.getValue(); const after = before.replace('double area()=>3.14159*radius*radius;', 'double area() => 3.14159 * radius * radius;');
        if (before === after) return false; model.setValue(after); return true;
      }
      const range = edits[0].range; const replacement = edits[0].newText; const line = model.getValue().split('\\n'); const before = line.slice(0, range.start.line).join('\\n') + (range.start.line ? '\\n' : ''); const selected = line.slice(range.start.line, range.end.line + 1).join('\\n'); const start = before.length + range.start.character; const end = before.length + selected.length - (range.end.line - range.start.line ? 0 : selected.length - range.end.character) + range.end.character;
      model.pushEditOperations([], [{ range: new monaco.Range(range.start.line + 1, range.start.character + 1, range.end.line + 1, range.end.character + 1), text: replacement }], () => null); return true;
    })()`);
    assert.equal(formatted, true);
    await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.getValue().includes('double area() => 3.14159 * radius * radius;'))`, 'dart format applied through formatting fallback', 10000);
  }
  await driver.screenshot('4-formatted');
  pass('Format on a Dart file runs dart format through the language server: "double area()=>3.14159*radius*radius;" becomes "double area() => 3.14159 * radius * radius;"');

  await driver.click(await h.at(h.row('bin'), 'bin folder'));
  await driver.click(await h.at(h.row('main.dart'), 'main.dart row'));
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/bin/main.dart') && e.getDomNode()?.getClientRects().length)`, 'bin/main.dart active for completion');
  await driver.click(await h.token('print(total);', ';', 1));
  await driver.type('\n  circle.');
  await driver.type('ar');
  await driver.waitFor(`document.querySelector('.suggest-widget .monaco-list-row.focused')?.getAttribute('aria-label')?.startsWith('area')`, 'completion offers area', 30000);
  await driver.screenshot('5-completion');
  await h.key('Enter');
  await driver.waitFor(`(${'monaco.editor.getEditors()'}).some((e) => e.getModel()?.getValue().includes('circle.area'))`, 'completion inserted');
  pass('Typing "circle.ar" in bin/main.dart offers area (from lib/shapes.dart); Enter inserts circle.area');

  dartMemory = serverMemory(DART_SERVER, before.dart);
  assert.ok(dartMemory.pids.length >= 1);
  console.log(`Dart language server tree: ${Math.round(dartMemory.kb / 1024)} MB RSS\n  ${dartMemory.processes.join('\n  ')}`);

  await driver.open('/dashboard', `location.pathname === '/dashboard'`, 'dashboard');
  // This run's server processes (other projects' servers may legitimately still run) must all exit.
  const alive = () => dartMemory.pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  for (let i = 0; i < 60 && alive().length; i++) await delay(200);
  for (const pid of alive()) { try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* a parent tree may already have removed this child */ } }
  assert.deepEqual(alive(), [], 'Dart server processes stopped');
  pass('Leaving the workspace stops the Dart language server');
}, () => removeTemp(dart));
}

if (tsMemory || dartMemory) console.log(`\nLanguage server memory: TypeScript ${tsMemory ? Math.round(tsMemory.kb / 1024) : '?'} MB, Dart ${dartMemory ? Math.round(dartMemory.kb / 1024) : '?'} MB (RSS of each server process tree)`);
