import assert from 'node:assert/strict';
import test from 'node:test';
import { replaceWorkspaceText } from './workspace-text-edit.ts';

test('replaces one exact source span and preserves surrounding file content', () => {
  assert.deepEqual(replaceWorkspaceText('<header>old</header>\n<main>keep</main>', 'old', 'new'), {
    content: '<header>new</header>\n<main>keep</main>',
    matches: 1,
  });
});

test('asks for a more specific snippet when a replacement is ambiguous', () => {
  assert.throws(() => replaceWorkspaceText('same\nother\nsame', 'same', 'new'), /appears more than once/);
});

test('can replace every occurrence when explicitly requested', () => {
  assert.deepEqual(replaceWorkspaceText('same\nother\nsame', 'same', 'new', true), {
    content: 'new\nother\nnew',
    matches: 2,
  });
});

test('reports stale snippets instead of silently rewriting another part of the file', () => {
  assert.throws(() => replaceWorkspaceText('current source', 'old source', 'new source'), /not found/);
});
