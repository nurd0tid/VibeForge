// Package changes with a preview (SETUP-0002): add, remove or upgrade a dependency of a Flutter (pubspec) or
// JavaScript (npm/pnpm) project. The change first runs in a temporary copy of the manifest and lockfile, so the user
// sees the manifest diff and every locked version change before anything in the project is written. Applying writes
// exactly the previewed files, refuses if the project changed meanwhile, and keeps a backup. Major-version upgrades
// are listed separately and need explicit approval; nothing is upgraded across a major version silently.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { childEnvironment } from './child-env.ts';

export type Manager = 'pnpm' | 'npm' | 'flutter';
export type Change = { op: 'add' | 'remove' | 'upgrade'; name?: string; version?: string; dev?: boolean };
export type VersionChange = { name: string; from: string | null; to: string | null; major: boolean };
export type Preview = {
  id: string; manager: Manager; project: string; change: Change; files: { file: string; before: string | null; after: string }[];
  manifestDiff: string[]; versions: VersionChange[]; majorUpgrades: VersionChange[]; output: string;
};

const packageName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]{0,213}$/;
const dartName = /^[a-z][a-z0-9_]{0,63}$/;
const versionSpec = /^[\w.^~<>=*| -]{1,64}$/;
// A local package folder next to the project, such as file:../shared.
const localSpec = /^(?:file|link):\.{1,2}\/[\w./-]{1,512}$/;
const previews = new Map<string, Preview & { hashes: Record<string, string | null> }>();
const hash = (text: string | null) => (text === null ? null : createHash('sha256').update(text).digest('hex'));

const read = (file: string) => fs.readFile(file, 'utf8').catch(() => null);

export async function detectManager(project: string): Promise<Manager> {
  if (!path.isAbsolute(project)) throw new Error('Choose a project folder.');
  if (await read(path.join(project, 'pubspec.yaml')) !== null) return 'flutter';
  if (await read(path.join(project, 'package.json')) === null) throw new Error('This folder has no package.json or pubspec.yaml.');
  if (await read(path.join(project, 'pnpm-lock.yaml')) !== null) return 'pnpm';
  return 'npm';
}

function filesFor(manager: Manager) {
  return manager === 'flutter' ? ['pubspec.yaml', 'pubspec.lock'] : manager === 'pnpm' ? ['package.json', 'pnpm-lock.yaml'] : ['package.json', 'package-lock.json'];
}

function commandFor(manager: Manager, change: Change): [string, string[]] {
  const name = change.name ?? '';
  if (change.op !== 'upgrade' || name) {
    if (!(manager === 'flutter' ? dartName : packageName).test(name)) throw new Error('Enter a valid package name.');
  }
  if (change.version && !versionSpec.test(change.version) && !(manager !== 'flutter' && localSpec.test(change.version))) throw new Error('Enter a valid version constraint, such as ^1.2.0.');
  if (manager === 'flutter') {
    if (change.op === 'add') return ['flutter', ['pub', 'add', `${change.dev ? 'dev:' : ''}${name}${change.version ? `:${change.version}` : ''}`]];
    if (change.op === 'remove') return ['flutter', ['pub', 'remove', name]];
    return ['flutter', ['pub', 'upgrade', ...(name ? [name] : [])]];
  }
  const spec = change.version ? `${name}@${change.version}` : name;
  if (manager === 'pnpm') {
    // --lockfile-only resolves without installing, so no package scripts run.
    const common = ['--lockfile-only'];
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    if (change.op === 'add') return [pnpm, ['add', spec, ...(change.dev ? ['--save-dev'] : []), ...common]];
    if (change.op === 'remove') return [pnpm, ['remove', name, ...common]];
    return [pnpm, ['update', ...(name ? [name] : []), ...common]];
  }
  const common = ['--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'];
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (change.op === 'add') return [npm, ['install', spec, ...(change.dev ? ['--save-dev'] : []), ...common]];
  if (change.op === 'remove') return [npm, ['uninstall', name, ...common]];
  return [npm, ['update', ...(name ? [name] : []), ...common]];
}

function run(command: string, args: string[], cwd: string, signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    execFile(command, args, { cwd, signal, timeout: 300000, maxBuffer: 8 << 20, shell: process.platform === 'win32', env: childEnvironment({ CI: '1', npm_config_update_notifier: 'false' }) }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr}`.trim();
      if (error) reject(new Error((output.split('\n').filter((line) => /err|error|not found|could not|because/i.test(line)).slice(-4).join(' ') || error.message).slice(0, 600)));
      else resolve(output);
    });
  });
}

/** Locked versions: name -> version, from package-lock.json, pnpm-lock.yaml or pubspec.lock. */
export function lockedVersions(manager: Manager, text: string | null) {
  const versions = new Map<string, string>();
  if (!text) return versions;
  if (manager === 'npm') {
    const lock = JSON.parse(text) as { packages?: Record<string, { version?: string; link?: boolean; resolved?: string }> };
    const packages = lock.packages ?? {};
    for (const [key, value] of Object.entries(packages)) {
      if (!key.startsWith('node_modules/')) continue;
      // Local path dependencies (file:…) are links; their version is recorded under the target folder's own entry.
      const version = value.link && value.resolved ? packages[value.resolved]?.version : value.version;
      if (version) versions.set(key.slice(key.lastIndexOf('node_modules/') + 13), version);
    }
  } else if (manager === 'pnpm') {
    let section = '';
    for (const line of text.split('\n')) {
      if (/^\S/.test(line)) section = line.replace(/:.*/, '');
      const match = /^ {2}'?((?:@[^/@\s]+\/)?[^@\s'/]+)@([^('\s:]+)/.exec(line);
      if (match && (section === 'packages' || section === 'snapshots')) versions.set(match[1], match[2]);
      const importer = /^ {6}version: '?([^\s'(]+)/.exec(line);
      if (importer && section === 'importers') { /* direct versions are covered by packages */ }
    }
  } else {
    let name = '';
    for (const line of text.split('\n')) {
      const entry = /^ {2}([a-z0-9_]+):$/.exec(line);
      if (entry) name = entry[1];
      const version = /^ {4}version: "?([^"\s]+)"?/.exec(line);
      if (version && name) versions.set(name, version[1]);
    }
  }
  return versions;
}

const majorOf = (version: string) => {
  const parts = version.replace(/^[^\d]*/, '').split('.').map(Number);
  return parts[0] === 0 ? `0.${parts[1] ?? 0}` : String(parts[0]);
};

export function versionChanges(manager: Manager, before: string | null, after: string | null): VersionChange[] {
  const a = lockedVersions(manager, before);
  const b = lockedVersions(manager, after);
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  return names.filter((name) => a.get(name) !== b.get(name)).map((name) => {
    const from = a.get(name) ?? null;
    const to = b.get(name) ?? null;
    return { name, from, to, major: Boolean(from && to && majorOf(from) !== majorOf(to)) };
  });
}

/** A small line diff (removed lines with "-", added with "+") of the manifest. */
export function lineDiff(before: string, after: string) {
  const a = before.split('\n');
  const b = after.split('\n');
  const lcs = a.map(() => new Array<number>(b.length + 1).fill(0));
  lcs.push(new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j < b.length && (i >= a.length || lcs[i][j + 1] > lcs[i + 1][j])) out.push(`+ ${b[j++]}`);
    else out.push(`- ${a[i++]}`);
  }
  return out;
}

/** Runs the change in a temporary copy and returns what it would write. The project is not modified. */
export async function previewChange(project: string, change: Change, signal?: AbortSignal): Promise<Preview> {
  if (!['add', 'remove', 'upgrade'].includes(change.op)) throw new Error('Choose add, remove or upgrade.');
  const manager = await detectManager(project);
  const [command, args] = commandFor(manager, change);
  const names = filesFor(manager);
  const scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-packages-')));
  try {
    // The copy sits a few folders deep in the scratch folder, and every relative package folder the manifest (or the
    // new spec) points at is linked at the same relative place, so relative paths resolve and are written unchanged.
    const copy = path.join(scratch, 'a', 'b', 'c', 'd', path.basename(project));
    await fs.mkdir(copy, { recursive: true });
    const before: Record<string, string | null> = {};
    for (const name of names) {
      before[name] = await read(path.join(project, name));
      if (before[name] !== null) await fs.writeFile(path.join(copy, name), before[name]!);
    }
    if (manager === 'flutter') await fs.mkdir(path.join(copy, 'lib'));
    const relatives = [...(before[names[0]] ?? '').matchAll(manager === 'flutter' ? /^\s+path:\s*['"]?([^'"\n#]+?)['"]?\s*$/gm : /"(?:file|link):([^"]+)"/g)].map((match) => match[1].trim());
    if (change.version && localSpec.test(change.version)) relatives.push(change.version.slice(change.version.indexOf(':') + 1));
    for (const relative of new Set(relatives)) {
      if (path.isAbsolute(relative)) continue;
      const inside = path.resolve(copy, relative);
      if (!inside.startsWith(scratch + path.sep) || inside.startsWith(copy + path.sep)) continue;
      await fs.mkdir(path.dirname(inside), { recursive: true });
      await fs.symlink(path.resolve(project, relative), inside).catch(() => {});
    }
    const output = await run(command, args, copy, signal);
    const files: Preview['files'] = [];
    for (const name of names) {
      let after = await read(path.join(copy, name));
      if (after === null) continue;
      after = await relocate(after, copy, project);
      if (after !== before[name]) files.push({ file: name, before: before[name], after });
    }
    const manifest = files.find((entry) => entry.file === names[0]);
    const lock = files.find((entry) => entry.file === names[1]);
    const versions = versionChanges(manager, before[names[1]], lock?.after ?? before[names[1]]);
    const preview: Preview = {
      id: randomUUID(), manager, project, change, files,
      manifestDiff: manifest ? lineDiff(manifest.before ?? '', manifest.after) : [],
      versions, majorUpgrades: versions.filter((entry) => entry.major), output: output.slice(-4000),
    };
    previews.set(preview.id, { ...preview, hashes: Object.fromEntries(names.map((name) => [name, hash(before[name])])) });
    for (const [id] of previews) if (previews.size > 20) previews.delete(id);
    return preview;
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Package managers write local package paths relative to the copy's real location (after resolving links). Map every
 * relative path in the output that leaves the copy back to the same target, relative to the real project.
 */
async function relocate(text: string, copy: string, project: string) {
  const [copyReal, projectReal] = await Promise.all([fs.realpath(copy), fs.realpath(project)]);
  const pattern = /(?<![\w./-])((?:\.\.\/)+[\w.@/-]*)/g;
  const mapped = new Map<string, string>();
  for (const [found] of text.matchAll(pattern)) {
    if (mapped.has(found)) continue;
    const resolved = path.resolve(copyReal, found);
    if (resolved === copyReal || resolved.startsWith(copyReal + path.sep)) continue;
    // Follow the linked package folder to the real one, then express it from the project.
    const real = await fs.realpath(resolved).catch(() => resolved);
    const relative = path.relative(projectReal, real).split(path.sep).join('/');
    mapped.set(found, relative.startsWith('..') ? relative : `./${relative}`);
  }
  return text.replace(pattern, (found: string) => mapped.get(found) ?? found);
}

/**
 * Writes the previewed files. Refuses if the project's files changed since the preview, and refuses major upgrades
 * unless `allowMajor`. The previous files are saved in `.vibeforge/package-backups/<time>/`.
 */
export async function applyChange(id: string, { allowMajor = false } = {}) {
  const preview = previews.get(id);
  if (!preview) throw new Error('That preview expired. Preview the change again.');
  if (preview.majorUpgrades.length && !allowMajor) {
    throw new Error(`This change upgrades across a major version (${preview.majorUpgrades.map((entry) => `${entry.name} ${entry.from} → ${entry.to}`).join(', ')}). Approve major upgrades to apply it.`);
  }
  for (const [name, expected] of Object.entries(preview.hashes)) {
    if (hash(await read(path.join(preview.project, name))) !== expected) throw new Error(`${name} changed after the preview. Preview the change again.`);
  }
  if (!preview.files.length) throw new Error('The preview has no file changes to apply.');
  const backup = path.join(preview.project, '.vibeforge', 'package-backups', new Date().toISOString().replace(/[:.]/g, '-'));
  await fs.mkdir(backup, { recursive: true });
  for (const entry of preview.files) if (entry.before !== null) await fs.writeFile(path.join(backup, entry.file), entry.before);
  for (const entry of preview.files) {
    const target = path.join(preview.project, entry.file);
    const temporary = `${target}.${randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(temporary, entry.after, { flag: 'wx' });
    await fs.rename(temporary, target);
  }
  previews.delete(id);
  return { written: preview.files.map((entry) => entry.file), backup, install: installHint(preview.manager) };
}

function installHint(manager: Manager) {
  return manager === 'flutter' ? 'flutter pub get' : manager === 'pnpm' ? 'pnpm install' : 'npm install';
}
