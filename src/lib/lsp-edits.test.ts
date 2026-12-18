import assert from 'node:assert/strict';
import test from 'node:test';
import { applyTextEdits, documentSymbols, flattenSymbols, previewLines, symbolPath, workspaceEditFiles, type LspDocumentSymbol } from './lsp-edits.ts';

const r = (sl: number, sc: number, el: number, ec: number) => ({ start: { line: sl, character: sc }, end: { line: el, character: ec } });

test('applies edits in any order, including insertions at the same place', () => {
  const text = 'const greet = 1;\nconsole.log(greet);\n';
  const edits = [{ range: r(1, 12, 1, 17), newText: 'welcome' }, { range: r(0, 6, 0, 11), newText: 'welcome' }];
  assert.equal(applyTextEdits(text, edits), 'const welcome = 1;\nconsole.log(welcome);\n');
  assert.equal(applyTextEdits('ab', [{ range: r(0, 1, 0, 1), newText: 'X' }, { range: r(0, 1, 0, 1), newText: 'Y' }]), 'aXYb');
  assert.equal(applyTextEdits('a\r\nb', [{ range: r(1, 0, 1, 1), newText: 'c' }]), 'a\r\nc');
  assert.equal(applyTextEdits('abc', [{ range: r(5, 0, 6, 0), newText: '!' }]), 'abc!', 'past the end appends');
  assert.throws(() => applyTextEdits('abcdef', [{ range: r(0, 0, 0, 3), newText: '' }, { range: r(0, 2, 0, 4), newText: '' }]), /overlapping/);
});

test('reads both WorkspaceEdit forms and refuses file operations', () => {
  const edit = { range: r(0, 0, 0, 1), newText: 'x' };
  assert.deepEqual(workspaceEditFiles({ changes: { 'file:///a.ts': [edit] } }), [{ uri: 'file:///a.ts', edits: [edit] }]);
  assert.deepEqual(workspaceEditFiles({ documentChanges: [{ textDocument: { uri: 'file:///a.ts', version: 1 }, edits: [edit] }, { textDocument: { uri: 'file:///a.ts' }, edits: [edit] }] }), [{ uri: 'file:///a.ts', edits: [edit, edit] }]);
  assert.throws(() => workspaceEditFiles({ documentChanges: [{ kind: 'rename', oldUri: 'file:///a', newUri: 'file:///b' }] }), /rename a file/);
  assert.deepEqual(workspaceEditFiles(null), []);
});

test('previews changed lines', () => {
  assert.deepEqual(previewLines('a greet\nb\ngreet()', [{ range: r(0, 2, 0, 7), newText: 'hi' }, { range: r(2, 0, 2, 5), newText: 'hi' }]), [
    { line: 1, before: 'a greet', after: 'a hi' }, { line: 3, before: 'greet()', after: 'hi()' },
  ]);
});

test('symbol paths and outlines', () => {
  const method: LspDocumentSymbol = { name: 'run', kind: 6, range: r(2, 2, 4, 3), selectionRange: r(2, 2, 2, 5) };
  const klass: LspDocumentSymbol = { name: 'App', kind: 5, range: r(1, 0, 5, 1), selectionRange: r(1, 6, 1, 9), children: [method] };
  const fn: LspDocumentSymbol = { name: 'main', kind: 12, range: r(0, 0, 0, 20), selectionRange: r(0, 9, 0, 13) };
  assert.deepEqual(symbolPath([klass, fn], { line: 3, character: 4 }).map((s) => s.name), ['App', 'run']);
  assert.deepEqual(symbolPath([klass, fn], { line: 9, character: 0 }), []);
  assert.deepEqual(flattenSymbols([klass, fn]).map(({ symbol, depth }) => `${depth}:${symbol.name}`), ['1:main', '1:App', '2:run']);
  const flat = documentSymbols([{ name: 'x', kind: 13, location: { uri: 'file:///a', range: r(0, 0, 0, 1) }, containerName: 'mod' }]);
  assert.equal(flat[0].selectionRange.start.line, 0);
  assert.deepEqual(documentSymbols(null), []);
});
