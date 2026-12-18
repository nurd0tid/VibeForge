import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { androidChecks, inspectRelease, iosChecks, webChecks, type ReleaseCheck } from './remote/release-prep.ts';

const state = (checks: ReleaseCheck[], id: string) => checks.find((entry) => entry.id === id)?.state;

const kotlin = (release: string, extra = '') => `${extra}\nandroid {\n  defaultConfig { applicationId = "dev.fixture.app" }\n  buildTypes {\n    debug { signingConfig = signingConfigs.getByName("other") }\n    release {\n      // signingConfig = signingConfigs.getByName("commented")\n      ${release}\n    }\n  }\n}`;

test('DEP-0007 Android: debug, missing and real signing configurations are told apart, in Kotlin and Groovy', () => {
  assert.equal(state(androidChecks(kotlin('signingConfig = signingConfigs.getByName("debug")'), '', false), 'signing'), 'todo');
  assert.match(androidChecks(kotlin('signingConfig = signingConfigs.getByName("debug")'), '', false).find((entry) => entry.id === 'signing')!.detail, /debug key/);
  assert.match(androidChecks(kotlin(''), '', false).find((entry) => entry.id === 'signing')!.detail, /no signing configuration/);
  assert.equal(state(androidChecks(kotlin('signingConfig = signingConfigs.getByName("release")'), '', false), 'signing'), 'ok');
  const groovy = 'def p = rootProject.file("key.properties")\nandroid { defaultConfig { applicationId "com.example.app" }\n buildTypes { release { signingConfig signingConfigs.release } } }';
  const missing = androidChecks(groovy, '<application android:label="App">', false);
  assert.deepEqual(['application-id', 'signing', 'key-properties', 'internet', 'label'].map((id) => state(missing, id)), ['todo', 'ok', 'todo', 'info', 'ok']);
  assert.equal(state(androidChecks(groovy, '', true), 'key-properties'), 'ok');
});

test('DEP-0008 iOS: template identifier, missing team and manual signing without a profile are reported', () => {
  const template = iosChecks('PRODUCT_BUNDLE_IDENTIFIER = com.example.app.RunnerTests; PRODUCT_BUNDLE_IDENTIFIER = com.example.app; IPHONEOS_DEPLOYMENT_TARGET = 13.0;', '', 'linux');
  assert.deepEqual(['mac', 'bundle-id', 'team', 'style', 'deployment-target'].map((id) => state(template, id)), ['todo', 'todo', 'todo', 'info', 'ok']);
  const ready = iosChecks('PRODUCT_BUNDLE_IDENTIFIER = "dev.fixture.app"; DEVELOPMENT_TEAM = ABCDE12345; CODE_SIGN_STYLE = Manual;', '<key>CFBundleDisplayName</key>\n<string>App</string>', 'darwin');
  assert.deepEqual(['bundle-id', 'team', 'style', 'display-name'].map((id) => state(ready, id)), ['ok', 'ok', 'todo', 'ok']);
  assert.ok(!JSON.stringify(ready).includes('ABCDE12345'), 'the team ID is not repeated');
});

test('DEP-0006 web: base path and built output', () => {
  assert.equal(state(webChecks('<base href="$FLUTTER_BASE_HREF"><title>A</title>', ''), 'base-href'), 'ok');
  assert.equal(state(webChecks('<base href="/">', ''), 'base-href'), 'todo');
  assert.match(webChecks('', '<base href="/app/">').find((entry) => entry.id === 'output')!.detail, /served from \/app\//);
});

test('key.properties is only checked for presence, never read', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'vf-release-'));
  try {
    assert.deepEqual(await inspectRelease(folder), { flutter: false, platforms: [] });
    writeFileSync(path.join(folder, 'pubspec.yaml'), 'name: demo\nversion: 1.2.3+4 # note\ndependencies:\n  flutter:\n    sdk: flutter\n');
    mkdirSync(path.join(folder, 'android', 'app'), { recursive: true });
    writeFileSync(path.join(folder, 'android', 'app', 'build.gradle'), 'file("key.properties")\nandroid { buildTypes { release { signingConfig signingConfigs.release } } }');
    // Unreadable on purpose: reading it would fail.
    writeFileSync(path.join(folder, 'android', 'key.properties'), 'storePassword=do-not-read', { mode: 0o000 });
    const report = await inspectRelease(folder);
    assert.equal(report.version, '1.2.3+4');
    assert.deepEqual(report.platforms.map((entry) => entry.present), [false, true, false]);
    assert.equal(state(report.platforms[1].checks, 'key-properties'), 'ok');
    assert.ok(!JSON.stringify(report).includes('do-not-read'));
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
