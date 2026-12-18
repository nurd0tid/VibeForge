// "Build release…" for Android with real Flutter, Gradle and Android tools: an APK and an App Bundle of a generated app,
// with the package, versions, processors and signature read from the files. Everything comes from local caches, the debug
// key is made in a folder of this script, and nothing is installed, uploaded or run on a device.
// Usage: ANDROID_HOME=… node scripts/flutter-builder-android-verify.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { createDocument } from '../src/lib/flutter-builder/model.ts';

const { makeFlutterBuild } = createRequire(import.meta.url)('../desktop/flutter-build.cjs');
const flutter = await fs.realpath(process.env.FLUTTER ?? spawnSync('which', ['flutter'], { encoding: 'utf8' }).stdout.trim());
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-android-')));
const project = path.join(workspace, 'shop');
process.env.ANDROID_USER_HOME = path.join(workspace, 'android-home');
const run = (args, cwd = project) => {
  const result = spawnSync(flutter, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed\n${`${result.stdout}\n${result.stderr}`.slice(-6000)}`);
};
try {
  await fs.mkdir(process.env.ANDROID_USER_HOME);
  run(['create', '--offline', '--no-pub', '--platforms=android', '--org', 'id.nur', '--project-name', 'shop', project], workspace);
  const settings = path.join(project, 'android', 'settings.gradle.kts');
  await fs.writeFile(settings, `gradle.startParameter.isOffline = true\n${await fs.readFile(settings, 'utf8')}`);
  let next = 0;
  for (const file of generate(createDocument('Shop', () => `w${++next}`))) {
    await fs.mkdir(path.dirname(path.join(project, file.path)), { recursive: true });
    await fs.writeFile(path.join(project, file.path), file.content);
  }
  await fs.writeFile(path.join(project, 'lib/main.dart'), entryPoint());
  run(['pub', 'get', '--offline']);
  const build = makeFlutterBuild({ resolveSdk: async () => ({ executable: flutter, prefix: [] }) });
  const targets = await build.handle({ action: 'buildTargets' }, project);
  assert.deepEqual(targets.filter((target) => target.ready).map((target) => target.target), ['apk', 'appbundle'], JSON.stringify(targets));
  for (const target of ['apk', 'appbundle']) {
    const started = Date.now();
    await build.handle({ action: 'startBuild', target }, project);
    let status;
    do { await new Promise((resolve) => setTimeout(resolve, 1000)); status = await build.handle({ action: 'buildStatus' }, project); } while (status.state === 'building');
    if (status.state !== 'done') throw new Error(`${status.message}\n${status.logs.slice(-60).join('\n')}`);
    const { artifact } = status;
    assert.equal(artifact.app.package, 'id.nur.shop');
    assert.deepEqual([artifact.app.versionName, artifact.app.versionCode], ['1.0.0', '1']);
    assert.ok(Number(artifact.app.minSdk) >= 21 && Number(artifact.app.targetSdk) >= 35, JSON.stringify(artifact.app));
    assert.deepEqual(artifact.architectures, ['arm64-v8a', 'armeabi-v7a', 'x86_64']);
    assert.equal(artifact.signing.state, 'debug', JSON.stringify(artifact.signing));
    assert.match(artifact.signing.subject, /CN=Android Debug/);
    console.log(`PASS ${artifact.path}: ${(artifact.bytes / 1e6).toFixed(1)} MB, ${JSON.stringify(artifact.app)}, ${artifact.architectures.join(' ')}, ${artifact.signing.subject} (${Math.round((Date.now() - started) / 1000)} s)`);
  }
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
