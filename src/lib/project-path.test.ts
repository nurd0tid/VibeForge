import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { requiresApproval } from './agent-approval.ts';
import { replaceOnce, resolveInsideProject } from './project-path.ts';

test('an approved edit replaces the first match and stays inside the project', async () => {
  assert.equal(requiresApproval('manual', 'edit_file'), true);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-'));
  try {
    const file = resolveInsideProject(root, 'note.txt');
    await fs.writeFile(file, 'alpha beta alpha');
    const next = replaceOnce(await fs.readFile(file, 'utf8'), 'alpha', 'gamma');
    assert.equal(next, 'gamma beta alpha');
    await fs.writeFile(file, next || '');
    assert.equal(await fs.readFile(file, 'utf8'), 'gamma beta alpha');
    assert.equal(replaceOnce('alpha', 'missing', 'gamma'), null);
    assert.throws(() => resolveInsideProject(root, '../outside.txt'), /outside the project/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
