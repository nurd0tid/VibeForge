import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { insideProject, projectRoot } from './workspace-file-access.ts';

export async function writeWorkspaceAsset(root: string, target: string, bytes: Uint8Array) {
  if (!bytes.byteLength) throw new Error('The image asset is empty.');
  const canonicalRoot = await projectRoot(root);
  const resolved = await insideProject(canonicalRoot, target);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  const hash = createHash('sha256').update(bytes).digest('hex');
  try {
    await fs.writeFile(resolved, bytes, { flag: 'wx' });
    return { path: path.relative(canonicalRoot, resolved), bytes: bytes.byteLength, sha256: hash, unchanged: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = await fs.readFile(resolved);
    if (!existing.equals(bytes)) throw new Error('A different file already uses this asset path.');
    return { path: path.relative(canonicalRoot, resolved), bytes: bytes.byteLength, sha256: hash, unchanged: true };
  }
}
