// Package changes with preview (SETUP-0002), run only in throwaway fixture projects with local path packages, offline.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyChange, lineDiff, previewChange, versionChanges } from './package-changes.ts';

const work = mkdtempSync(path.join(os.tmpdir(), 'vf-packages-test-'));
after(() => rmSync(work, { recursive: true, force: true }));
const has = (tool: string) => spawnSync(tool, ['--version'], { stdio: 'ignore' }).status === 0;
const json = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function jsPackage(dir: string, name: string, version: string) {
  mkdirSync(dir, { recursive: true });
  json(path.join(dir, 'package.json'), { name, version });
  writeFileSync(path.join(dir, 'index.js'), 'module.exports = 1;\n');
}

test('line diff and version comparison mark major changes', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nB\nc\nd'), ['- b', '+ B', '+ d']);
  const before = JSON.stringify({ packages: { '': {}, 'node_modules/x': { version: '1.4.0' }, 'node_modules/y': { version: '0.2.0' } } });
  const afterLock = JSON.stringify({ packages: { '': {}, 'node_modules/x': { version: '2.0.0' }, 'node_modules/y': { version: '0.3.0' }, 'node_modules/z': { version: '1.0.0' } } });
  assert.deepEqual(versionChanges('npm', before, afterLock), [
    { name: 'x', from: '1.4.0', to: '2.0.0', major: true }, { name: 'y', from: '0.2.0', to: '0.3.0', major: true }, { name: 'z', from: null, to: '1.0.0', major: false },
  ]);
});

test('rejects invalid names and versions before running anything', async () => {
  const project = path.join(work, 'invalid');
  jsPackage(project, 'invalid', '1.0.0');
  await assert.rejects(previewChange(project, { op: 'add', name: 'bad name; rm -rf /' }), /valid package name/);
  await assert.rejects(previewChange(project, { op: 'add', name: 'ok', version: '$(whoami)' }), /valid version/);
  await assert.rejects(previewChange(path.join(work, 'missing'), { op: 'add', name: 'x' }), /no package.json or pubspec.yaml/);
});

test('npm: preview adds a local package without touching the project, then applies exactly the preview', { skip: has('npm') ? false : 'npm missing' }, async () => {
  jsPackage(path.join(work, 'libs', 'shared'), 'shared', '1.0.0');
  const project = path.join(work, 'npm-app');
  jsPackage(project, 'npm-app', '1.0.0');
  const original = readFileSync(path.join(project, 'package.json'), 'utf8');
  const preview = await previewChange(project, { op: 'add', name: 'shared', version: 'file:../libs/shared' });
  assert.equal(preview.manager, 'npm');
  assert.equal(readFileSync(path.join(project, 'package.json'), 'utf8'), original, 'preview leaves the project unchanged');
  assert.ok(!existsSync(path.join(project, 'package-lock.json')));
  assert.ok(preview.manifestDiff.some((line) => line.startsWith('+') && line.includes('"shared": "file:../libs/shared"')), preview.manifestDiff.join('\n'));
  assert.deepEqual(preview.files.map((entry) => entry.file).sort(), ['package-lock.json', 'package.json']);
  assert.ok(!preview.files.some((entry) => entry.after.includes(work)), 'no temporary or absolute paths leak into the files');
  assert.deepEqual(preview.versions, [{ name: 'shared', from: null, to: '1.0.0', major: false }], 'a linked local package reports its version');
  const applied = await applyChange(preview.id);
  assert.deepEqual(applied.written.sort(), ['package-lock.json', 'package.json']);
  assert.equal(JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8')).dependencies.shared, 'file:../libs/shared');
  assert.equal(readFileSync(path.join(applied.backup, 'package.json'), 'utf8'), original, 'the previous manifest is backed up');
  assert.ok(!existsSync(path.join(project, 'node_modules')), 'no install ran');

  const removal = await previewChange(project, { op: 'remove', name: 'shared' });
  writeFileSync(path.join(project, 'package.json'), readFileSync(path.join(project, 'package.json'), 'utf8').replace('"1.0.0"', '"1.0.1"'));
  await assert.rejects(applyChange(removal.id), /changed after the preview/);
});

test('pnpm: lockfile-only add and remove of a local package', { skip: has('pnpm') ? false : 'pnpm missing' }, async () => {
  jsPackage(path.join(work, 'libs', 'util'), 'util-lib', '2.1.0');
  const project = path.join(work, 'pnpm-app');
  jsPackage(project, 'pnpm-app', '1.0.0');
  writeFileSync(path.join(project, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
  const add = await previewChange(project, { op: 'add', name: 'util-lib', version: 'file:../libs/util' });
  assert.equal(add.manager, 'pnpm');
  assert.ok(add.manifestDiff.some((line) => line.includes('"util-lib": "file:../libs/util"')), add.manifestDiff.join('\n'));
  await applyChange(add.id);
  assert.match(readFileSync(path.join(project, 'pnpm-lock.yaml'), 'utf8'), /util-lib/);
  assert.ok(!existsSync(path.join(project, 'node_modules')));
  const remove = await previewChange(project, { op: 'remove', name: 'util-lib' });
  assert.ok(remove.manifestDiff.some((line) => line.startsWith('-') && line.includes('util-lib')));
  await applyChange(remove.id);
  assert.equal(JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8')).dependencies, undefined);
});

test('flutter pub: an upgrade across a major version needs approval', { skip: has('flutter') ? false : 'flutter missing' }, async () => {
  const pkg = path.join(work, 'dart', 'calc');
  mkdirSync(path.join(pkg, 'lib'), { recursive: true });
  const pubspec = (version: string) => `name: calc\nversion: ${version}\nenvironment:\n  sdk: '>=3.0.0 <4.0.0'\n`;
  writeFileSync(path.join(pkg, 'pubspec.yaml'), pubspec('1.0.0'));
  writeFileSync(path.join(pkg, 'lib', 'calc.dart'), 'int one() => 1;\n');
  const project = path.join(work, 'dart', 'app');
  mkdirSync(path.join(project, 'lib'), { recursive: true });
  writeFileSync(path.join(project, 'pubspec.yaml'), "name: app\nenvironment:\n  sdk: '>=3.0.0 <4.0.0'\ndependencies:\n  calc:\n    path: ../calc\n");
  const get = spawnSync('flutter', ['pub', 'get', '--offline'], { cwd: project, encoding: 'utf8' });
  assert.equal(get.status, 0, get.stderr);
  rmSync(path.join(project, '.dart_tool'), { recursive: true, force: true });
  writeFileSync(path.join(pkg, 'pubspec.yaml'), pubspec('2.0.0'));
  const lockBefore = readFileSync(path.join(project, 'pubspec.lock'), 'utf8');
  const preview = await previewChange(project, { op: 'upgrade', name: 'calc' });
  assert.equal(preview.manager, 'flutter');
  assert.deepEqual(preview.majorUpgrades.map((entry) => [entry.name, entry.from, entry.to]), [['calc', '1.0.0', '2.0.0']]);
  assert.equal(readFileSync(path.join(project, 'pubspec.lock'), 'utf8'), lockBefore);
  await assert.rejects(applyChange(preview.id), /major version \(calc 1\.0\.0 → 2\.0\.0\)/);
  const applied = await applyChange(preview.id, { allowMajor: true });
  assert.deepEqual(applied.written, ['pubspec.lock']);
  assert.match(readFileSync(path.join(project, 'pubspec.lock'), 'utf8'), /version: "2\.0\.0"/);
  assert.ok(!readdirSync(project).includes('.dart_tool'), 'the preview ran in a copy, not in the project');
});
