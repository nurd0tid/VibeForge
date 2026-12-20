// P0-PKG-0005: compare supported Windows installer compression settings with the
// exact same staged app, then install each artifact silently into a disposable
// directory and persist hashes/configuration for the result.
// Usage: node scripts/desktop-package-compression-benchmark.mjs <evidence-dir>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

assert.equal(process.platform, 'win32', 'this benchmark measures the Windows NSIS package');
const evidence = path.resolve(process.argv[2] ?? 'docs/overview/evidence/acceptance/package-compression-windows-rerun-20261220');
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-package-compression-'));
const outputRoot = path.join(workspace, 'packages');
const installRoot = path.join(workspace, 'installed');
await fs.mkdir(evidence, { recursive: true });
await fs.mkdir(outputRoot, { recursive: true });
await fs.mkdir(installRoot, { recursive: true });

const root = path.resolve(import.meta.dirname, '..');
const packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const pnpm = process.env.npm_execpath || 'pnpm';
const commandOptions = { cwd: root, encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 };

async function hashFile(file) {
  return createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

async function manifest(folder) {
  const files = [];
  const ignored = new Set(['.git', '.next', 'node_modules', 'release', 'target', 'build', '.dart_tool']);
  async function visit(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (ignored.has(entry.name)) continue;
      const file = path.join(current, entry.name);
      const link = await fs.lstat(file);
      if (link.isSymbolicLink()) continue;
      const stat = link;
      if (stat.isDirectory()) await visit(file);
      else if (stat.isFile()) files.push({ path: path.relative(folder, file).split(path.sep).join('/'), bytes: stat.size, sha256: await hashFile(file) });
    }
  }
  await visit(folder);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function run(args, label) {
  const started = performance.now();
  const result = spawnSync(pnpm, args, commandOptions);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0) throw new Error(`${label} failed (${result.status})\n${output.slice(-8000)}`);
  return { seconds: Number(((performance.now() - started) / 1000).toFixed(3)), output };
}

const sourceManifest = await manifest(root);
const results = [];
for (const compression of ['store', 'maximum']) {
  const output = path.join(outputRoot, compression);
  const configPath = path.join(workspace, `electron-builder-${compression}.json`);
  const config = { ...packageJson.build, compression, directories: { ...packageJson.build.directories, output } };
  await fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  const build = run(['exec', 'electron-builder', '--win', 'nsis', '--publish', 'never', '--config', configPath], `electron-builder ${compression}`);
  const installer = (await fs.readdir(output)).filter((name) => name.endsWith('.exe') && !name.endsWith('.blockmap')).map((name) => path.join(output, name)).sort()[0];
  assert.ok(installer, `installer for ${compression}`);
  const install = path.join(installRoot, compression);
  await fs.mkdir(install, { recursive: true });
  const installStarted = performance.now();
  const installed = spawnSync(installer, ['/S', `/D=${install}`], { cwd: root, encoding: 'utf8', stdio: 'pipe', windowsHide: true, timeout: 180000 });
  const installSeconds = Number(((performance.now() - installStarted) / 1000).toFixed(3));
  assert.equal(installed.status, 0, `${compression} installer exited ${installed.status}: ${installed.stderr ?? ''}`);
  const asar = path.join(install, 'resources', 'app.asar');
  await fs.access(asar);
  const installedManifest = await manifest(install);
  const artifact = {
    compression,
    config,
    buildSeconds: build.seconds,
    installSeconds,
    installer: {
      path: path.basename(installer),
      bytes: (await fs.stat(installer)).size,
      sha256: await hashFile(installer),
    },
    installedManifest,
  };
  await fs.writeFile(path.join(evidence, `${compression}.json`), `${JSON.stringify(artifact, null, 2)}\n`);
  results.push(artifact);
  console.log(`PASS ${compression}: ${(artifact.installer.bytes / 1024 / 1024).toFixed(2)} MiB installer, ${installSeconds}s silent install`);
}

await fs.writeFile(path.join(evidence, 'source-manifest.json'), `${JSON.stringify({ root: 'repository working tree', files: sourceManifest }, null, 2)}\n`);
await fs.writeFile(path.join(evidence, 'report.json'), `${JSON.stringify({ platform: `${process.platform} ${process.arch}`, node: process.version, sourceFileCount: sourceManifest.length, results }, null, 2)}\n`);
console.log(`PASS compression benchmark: ${results.map((result) => result.compression).join(' vs ')}`);
