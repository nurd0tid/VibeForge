import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeWorkspaceFile } from './workspace-file-content.ts';

test('workspace file reader keeps binary bytes out of editor text', () => {
  assert.deepEqual(decodeWorkspaceFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1])), { content: '', isBinary: true, size: 6 });
});

test('workspace file reader preserves ordinary UTF-8 source', () => {
  assert.deepEqual(decodeWorkspaceFile(new TextEncoder().encode('const title = "Foodieland";')), { content: 'const title = "Foodieland";', isBinary: false });
});
