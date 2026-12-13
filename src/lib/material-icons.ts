import fs from 'fs';
import path from 'path';

export interface MaterialIconMap {
  file: string;
  folder: string;
  folderExpanded: string;
  fileExtensions: Record<string, string>;
  fileNames: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
}

const root = path.join(process.cwd(), 'node_modules', 'material-icon-theme');
let cached: MaterialIconMap | null = null;

export function materialIconMap(): MaterialIconMap {
  if (cached) return cached;
  const full = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'material-icons.json'), 'utf8')) as MaterialIconMap;
  cached = {
    file: full.file,
    folder: full.folder,
    folderExpanded: full.folderExpanded,
    fileExtensions: full.fileExtensions,
    fileNames: full.fileNames,
    folderNames: full.folderNames,
    folderNamesExpanded: full.folderNamesExpanded,
  };
  return cached;
}

export function materialIconFile(name: string) {
  if (!/^[a-z0-9_-]+$/i.test(name)) return null;
  const file = path.join(root, 'icons', `${name}.svg`);
  const iconsDir = path.join(root, 'icons');
  if (!file.startsWith(iconsDir + path.sep)) return null;
  if (!fs.existsSync(file)) return null;
  return file;
}
