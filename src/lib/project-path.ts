import path from 'path';

export function resolveInsideProject(root: string, target: string) {
  const base = path.resolve(root);
  const full = path.resolve(base, target);
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error('Path is outside the project.');
  }
  return full;
}

export function replaceOnce(content: string, oldString: string, newString: string) {
  if (!content.includes(oldString)) return null;
  return content.replace(oldString, newString);
}
