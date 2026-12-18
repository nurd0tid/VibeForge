import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

const [location, ...artifacts] = process.argv.slice(2);
if (!location) throw new Error('Usage: node scripts/desktop-footprint.mjs <app bundle> [installer ...]');

const root = path.resolve(location);
const groups = new Map();
const files = [];
const inodes = new Set();
let links = 0;
let allocatedBytes = 0;

function category(relative) {
  const server = relative.split('/Resources/server/')[1] ?? relative.split(/^resources\/server\//)[1];
  if (server !== undefined) {
    const match = /^(\.next\/(?:static|server|node_modules)|node_modules|public|docs)(?:\/|$)/.exec(server);
    return `server/${match?.[1] ?? 'other'}`;
  }
  if (relative.includes('/Electron Framework.framework/')) return 'Electron framework';
  if (relative.includes('app.asar.unpacked/')) return 'app.asar.unpacked';
  if (relative.endsWith('/app.asar')) return 'app.asar';
  return 'desktop other';
}

async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) { links++; continue; }
    if (entry.isDirectory()) { await scan(file); continue; }
    if (!entry.isFile()) continue;
    const stat = await lstat(file);
    const relative = path.relative(root, file).split(path.sep).join('/');
    const group = category(relative);
    groups.set(group, (groups.get(group) ?? 0) + stat.size);
    files.push({ path: relative, bytes: stat.size });
    const inode = `${stat.dev}:${stat.ino}`;
    if (!inodes.has(inode)) allocatedBytes += stat.blocks * 512;
    inodes.add(inode);
  }
}

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

await scan(root);
const candidates = Map.groupBy(files.filter(({ path: file, bytes }) => bytes >= 4096 && !/(?:^|\/)(?:\.env(?:\.|$)|\.vibeforge\/)/.test(file)), ({ bytes }) => bytes);
const duplicates = [];
for (const sameSize of candidates.values()) {
  if (sameSize.length < 2) continue;
  const hashes = new Map();
  for (const file of sameSize) {
    const key = await hash(path.join(root, file.path));
    if (!hashes.has(key)) hashes.set(key, []);
    hashes.get(key).push(file);
  }
  for (const sameContent of hashes.values()) {
    if (sameContent.length < 2) continue;
    duplicates.push({ redundantBytes: sameContent[0].bytes * (sameContent.length - 1), paths: sameContent.map((file) => file.path) });
  }
}

console.log(JSON.stringify({
  regularFileBytes: files.reduce((sum, file) => sum + file.bytes, 0), allocatedBytes, symlinks: links, files: files.length,
  groups: Object.fromEntries([...groups].sort((a, b) => b[1] - a[1])),
  largest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 25),
  duplicateBytes: duplicates.reduce((sum, item) => sum + item.redundantBytes, 0),
  largestDuplicateGroups: duplicates.sort((a, b) => b.redundantBytes - a.redundantBytes).slice(0, 15),
  artifacts: await Promise.all(artifacts.map(async (file) => ({ name: path.basename(file), bytes: (await lstat(file)).size, sha256: await hash(file) }))),
}, null, 2));
