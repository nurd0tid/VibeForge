import fs from 'node:fs/promises';
import path from 'node:path';
import { replaceOnce, resolveInsideProject } from '@/lib/project-path';
import type { AgentFileChange } from '@/lib/agent-changes';

export async function applyAgentFileEdit(root: string, name: 'edit_file' | 'write_file', args: Record<string, string>, signal: AbortSignal): Promise<AgentFileChange> {
  if (!args.path) throw new Error('A file path is required.');
  const target = resolveInsideProject(root, args.path);
  const before = await fs.readFile(target, { encoding: 'utf8', signal }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' && name === 'write_file') return null;
    throw error;
  });
  const after = name === 'edit_file'
    ? before !== null && args.old_string ? replaceOnce(before, args.old_string, args.new_string ?? '') : null
    : args.content ?? '';
  if (after === null) throw new Error(`The text to replace is no longer in ${args.path}.`);

  await fs.mkdir(path.dirname(target), { recursive: true });
  signal.throwIfAborted();
  await fs.writeFile(target, after, 'utf8');
  const line = name === 'edit_file' && before
    ? before.slice(0, before.indexOf(args.old_string)).split('\n').length
    : 1;
  return { path: target, before, after, line };
}
