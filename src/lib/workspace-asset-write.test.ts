import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { writeWorkspaceAsset } from './workspace-asset-write.ts';
import { FileAccessError } from './workspace-file-access.ts';

test('writes original image bytes into the project and makes identical exports idempotent', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-assets-'));
  const root = path.join(base, 'project');
  const bytes = new Uint8Array([0, 255, 137, 80, 78, 71, 13, 10, 26, 10, 4, 0]);
  try {
    await fs.mkdir(root);
    const saved = await writeWorkspaceAsset(root, 'assets/food-photo.png', bytes);
    assert.equal(saved.path, path.join('assets', 'food-photo.png'));
    assert.equal(saved.bytes, bytes.byteLength);
    assert.equal(saved.unchanged, false);
    assert.deepEqual(await fs.readFile(path.join(root, 'assets', 'food-photo.png')), Buffer.from(bytes));
    assert.equal((await writeWorkspaceAsset(root, 'assets/food-photo.png', bytes)).unchanged, true);
    await assert.rejects(writeWorkspaceAsset(root, 'assets/food-photo.png', new Uint8Array([1, 2])), /different file already uses/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('refuses asset paths that escape the project and empty payloads', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-assets-'));
  const root = path.join(base, 'project');
  try {
    await fs.mkdir(root);
    await assert.rejects(writeWorkspaceAsset(root, '../outside.png', new Uint8Array([1])), (error) => error instanceof FileAccessError);
    await assert.rejects(writeWorkspaceAsset(root, 'assets/empty.png', new Uint8Array()), /empty/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
