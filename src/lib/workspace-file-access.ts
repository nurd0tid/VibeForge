import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// The Workspace file API reads, writes, renames and deletes files. It only acts inside the folder open in the
// workspace: the caller names that folder as `root`, and every target must resolve strictly inside it, after
// symbolic links are followed. A root that would cover the whole disk or the whole home folder is refused.

export class FileAccessError extends Error {
  status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.status = status;
  }
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const same = (a: string, b: string) => (caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b);
const within = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** The real path of the open project folder, or an error when it cannot be one. */
export async function projectRoot(root: unknown): Promise<string> {
  if (typeof root !== 'string' || !root.trim()) throw new FileAccessError('Open a project folder first.', 400);
  if (!path.isAbsolute(root)) throw new FileAccessError('The project folder must be an absolute path.', 400);
  let real: string;
  try {
    real = await fs.realpath(root);
    if (!(await fs.stat(real)).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new FileAccessError('The project folder does not exist.', 404);
  }
  const home = await fs.realpath(os.homedir()).catch(() => os.homedir());
  if (same(real, path.parse(real).root) || same(real, home)) {
    throw new FileAccessError('Open a project folder, not the whole disk or home folder.');
  }
  return real;
}

/** Resolves `target` (absolute, or relative to the root) strictly inside the root, following symbolic links. */
export async function insideProject(root: string, target: unknown): Promise<string> {
  if (typeof target !== 'string' || !target.trim()) throw new FileAccessError('A file path is required.', 400);
  // Canonicalize the root first as well as the target. Windows may expose temp
  // and workspace folders through a junction whose real path has another drive.
  const canonicalRoot = await projectRoot(root);
  const full = path.resolve(canonicalRoot, target);
  // The path as written may name the root through a different spelling or link; compare real paths.
  let existing = full;
  const rest: string[] = [];
  for (;;) {
    try {
      existing = await fs.realpath(existing);
      break;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) throw new FileAccessError('Path is outside the project.');
      rest.unshift(path.basename(existing));
      existing = parent;
    }
  }
  const real = path.join(existing, ...rest);
  if (same(real, canonicalRoot)) throw new FileAccessError('The project folder itself cannot be changed here.');
  const relative = path.relative(canonicalRoot, real);
  const inside = caseInsensitive ? within(canonicalRoot.toLowerCase(), real.toLowerCase()) : within(canonicalRoot, real);
  if (!inside || relative.split(path.sep).includes('..')) throw new FileAccessError('Path is outside the project.');
  return real;
}
