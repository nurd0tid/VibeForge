'use strict';
// Where each widget is in the Dart that is really in the project. Every generated widget has a key with its ID, so the
// place is read from the file as it is now, with hand edits and new lines, and never from a stored line number.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { projectEnvironment } = require('./flutter-web-preview.cjs');

const folder = 'lib/vibeforge';
const closing = { '(': ')', '[': ']', '{': '}' };

/** The constructor call around every `ValueKey('vf:<id>')` in a Dart file. Offsets are UTF-16, lines and columns start at 1. */
function mapSource(text) {
  const spans = [];
  const open = [];
  let at = 0;
  // The call a key belongs to: `Text(key: const ValueKey('vf:…'))` has the key's own bracket inside the widget's.
  const keyed = (value) => {
    const id = /^vf:([A-Za-z0-9][A-Za-z0-9_-]{0,127})(?::|$)/.exec(value)?.[1];
    const call = id && open.length > 1 && /\bValueKey(?:<String>)?$/.test(text.slice(Math.max(0, open.at(-1).at - 24), open.at(-1).at)) && open.at(-2);
    if (call && call.bracket === '(' && !call.id) call.id = id;
  };
  const string = () => {
    const raw = /(?:^|[^\w$])r$/.test(text.slice(Math.max(0, at - 2), at));
    const quote = text.startsWith(text[at].repeat(3), at) ? text[at].repeat(3) : text[at];
    at += quote.length;
    const start = at;
    let plain;
    while (at < text.length && !text.startsWith(quote, at)) {
      if (!raw && text[at] === '\\') at += 2;
      else if (!raw && text[at] === '$') {
        plain ??= text.slice(start, at);
        if (text[at + 1] === '{') { at += 1; code(); } else at++;
      } else at++;
    }
    keyed(plain ?? text.slice(start, at));
    at += quote.length;
  };
  // Reads code to the bracket that closes the one it starts on, or to the end of the file.
  function code() {
    const depth = open.length;
    while (at < text.length) {
      const character = text[at];
      if (character === '/' && text[at + 1] === '/') { const end = text.indexOf('\n', at); at = end < 0 ? text.length : end; continue; }
      if (character === '/' && text[at + 1] === '*') {
        let level = 1;
        for (at += 2; at < text.length && level; at++) {
          if (text.startsWith('/*', at)) { level++; at++; } else if (text.startsWith('*/', at)) { level--; at++; }
        }
        continue;
      }
      if (character === "'" || character === '"') { string(); continue; }
      if (closing[character]) open.push({ bracket: character, at });
      else if (')]}'.includes(character)) {
        const last = open.pop();
        if (!last || closing[last.bracket] !== character) return;
        if (last.id) {
          const name = /(?:\bconst\s+)?[A-Za-z_$][\w$.]*(?:<[\w$<>, ?]*>)?$/.exec(text.slice(Math.max(0, last.at - 200), last.at))?.[0] ?? '';
          spans.push({ id: last.id, start: last.at - name.length, end: at + 1 });
        }
        if (open.length === depth) { at++; return; }
      }
      at++;
    }
  }
  while (at < text.length) { const before = at; code(); if (at === before) at++; }
  const lines = [0];
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) lines.push(index + 1);
  const place = (offset) => {
    let [low, high] = [0, lines.length - 1];
    while (low < high) { const middle = (low + high + 1) >> 1; if (lines[middle] <= offset) low = middle; else high = middle - 1; }
    return { line: low + 1, column: offset - lines[low] + 1 };
  };
  return spans.map((span) => ({ ...span, ...place(span.start), endLine: place(span.end).line }));
}

/** The innermost widget around a line and column. */
function widgetAt(spans, line, column, text) {
  let offset = -1;
  for (let current = 1; current < line; current++) { offset = text.indexOf('\n', offset + 1); if (offset < 0) return undefined; }
  offset += column;
  return spans.filter((span) => span.start <= offset && offset < span.end).toSorted((a, b) => (a.end - a.start) - (b.end - b.start))[0]?.id;
}

async function dartFiles(root) {
  const names = await fs.readdir(path.join(root, folder), { recursive: true, withFileTypes: true }).catch(() => []);
  return names.filter((entry) => entry.isFile() && entry.name.endsWith('.dart')).map((entry) => path.join(entry.parentPath, entry.name)).sort();
}

/** Every place a widget has in the project's Dart; a widget inside a branch can be written more than once. */
async function findSource(root, id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) throw new Error('Choose a widget.');
  const found = [];
  for (const file of await dartFiles(root)) {
    const text = await fs.readFile(file, 'utf8');
    if (!text.includes(`vf:${id}`)) continue;
    for (const { id: key, line, column, endLine } of mapSource(text)) if (key === id) found.push({ file, path: path.relative(root, file).split(path.sep).join('/'), line, column, endLine });
  }
  return found;
}

/** What the Dart analyzer says about lib/vibeforge, each problem with the widget whose code it is in. */
async function analyze(root, dart) {
  if (!dart) throw new Error('Choose an installed Flutter SDK in Devices and SDK.');
  if (!(await dartFiles(root)).length) throw new Error('There is no generated Dart yet. Generate Dart first.');
  const { output, failure } = await new Promise((resolve) => {
    const analyzerFolder = process.platform === 'win32' ? `"${folder.replace(/"/g, '""')}"` : folder;
    execFile(dart, ['analyze', '--format=machine', analyzerFolder], {
      cwd: root,
      env: projectEnvironment(),
      timeout: 170_000,
      windowsHide: true,
      shell: process.platform === 'win32',
      maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({ output: `${stdout}\n${stderr}`, failure: error });
    });
  });
  const problems = [];
  for (const row of output.split('\n')) {
    // SEVERITY|TYPE|CODE|file|line|column|length|message, with \| and \\ escaped.
    const parts = row.trim().split(/(?<!\\)\|/).map((part) => part.replace(/\\([\\|])/g, '$1'));
    if (parts.length < 8 || !['ERROR', 'WARNING', 'INFO'].includes(parts[0])) continue;
    problems.push({ severity: parts[0].toLowerCase(), code: parts[2].toLowerCase(), file: parts[3], path: path.relative(root, parts[3]).split(path.sep).join('/'), line: Number(parts[4]), column: Number(parts[5]), message: parts.slice(7).join('|') });
  }
  if (failure && !problems.length) throw new Error(failure.killed ? 'The analyzer took too long and was stopped.' : `The analyzer could not run. ${output.trim().slice(0, 1500)}`);
  const maps = new Map();
  for (const problem of problems.slice(0, 500)) {
    if (!maps.has(problem.file)) {
      const text = await fs.readFile(problem.file, 'utf8').catch(() => '');
      maps.set(problem.file, { text, spans: mapSource(text) });
    }
    const { text, spans } = maps.get(problem.file);
    const widget = widgetAt(spans, problem.line, problem.column, text);
    if (widget) problem.widget = widget;
  }
  return { problems: problems.slice(0, 500), total: problems.length };
}

module.exports = { analyze, findSource, mapSource, widgetAt };
