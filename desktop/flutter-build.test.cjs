const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { androidSdk } = require('./flutter-android.cjs');
const { architectures, makeFlutterBuild } = require('./flutter-build.cjs');

const sdk = { executable: process.execPath, prefix: [] };

async function project(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-build-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'macos', 'Runner', 'Configs'), { recursive: true });
  await fs.writeFile(path.join(root, 'macos', 'Runner', 'Configs', 'AppInfo.xcconfig'), 'PRODUCT_NAME = shop\n');
  return root;
}

/** A 64-bit Mach-O header for the given processor. */
function machO(cpu) {
  const bytes = Buffer.alloc(128);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(cpu, 4);
  return bytes;
}

async function finished(build, root) {
  for (let i = 0; i < 250; i++) {
    const state = await build.handle({ action: 'buildStatus' }, root);
    if (state.state !== 'building') return state;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('The build did not finish.');
}

const writes = (text, code = 0) => `const fs=require('fs');const d='build/macos/Build/Products/Release/shop.app/Contents/MacOS';fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/shop',Buffer.from('${text}','base64'));console.log('compiling');process.exitCode=${code}`;

test('a release build is unsigned, reports its artifact, and a failed build keeps the previous one', async (t) => {
  const root = await project(t);
  let script = writes(machO(0x01000007).toString('base64'));
  let seen;
  process.env.VIBEFORGE_BUILD_PROBE = 'private';
  t.after(() => { delete process.env.VIBEFORGE_BUILD_PROBE; });
  const build = makeFlutterBuild({ resolveSdk: async () => sdk, platform: 'darwin', launch: (file, args, options) => { seen = { args, options }; return spawn(file, ['-e', script], options); } });
  const [mac, , , web] = await build.handle({ action: 'buildTargets' }, root);
  assert.deepEqual([mac.target, mac.ready, web.target, web.ready], ['macos', true, 'web', false]);
  assert.match(web.reason, /no web folder/);
  await assert.rejects(build.handle({ action: 'startBuild', target: 'web' }, root), /no web folder/);
  await assert.rejects(build.handle({ action: 'startBuild', target: 'ios' }, root), /cannot build that/);

  await build.handle({ action: 'startBuild', target: 'macos' }, root);
  await assert.rejects(build.handle({ action: 'startBuild', target: 'macos' }, root), /Another build/);
  const done = await finished(build, root);
  assert.equal(done.state, 'done', done.message);
  assert.deepEqual(seen.args, ['--suppress-analytics', 'build', 'macos', '--release', '--no-pub']);
  assert.equal(seen.options.env.FLUTTER_XCODE_CODE_SIGNING_ALLOWED, 'NO');
  assert.equal(seen.options.env.VIBEFORGE_BUILD_PROBE, undefined);
  assert.deepEqual(done.artifact.architectures, ['x64']);
  assert.equal(done.artifact.path, path.join('build', 'vibeforge', 'macos', 'shop.app'));
  const kept = path.join(root, done.artifact.program);
  const before = await fs.readFile(kept);

  // The failing build already changed Flutter's own folder.
  script = writes(Buffer.from('broken').toString('base64'), 1);
  await build.handle({ action: 'startBuild', target: 'macos' }, root);
  const failed = await finished(build, root);
  assert.equal(failed.state, 'failed');
  assert.match(failed.message, /previous build is unchanged/);
  assert.deepEqual(await fs.readFile(kept), before);
  assert.deepEqual((await build.handle({ action: 'buildTargets' }, root))[0].artifact, done.artifact);

  script = 'console.log("working"); setInterval(() => {}, 1000)';
  await build.handle({ action: 'startBuild', target: 'macos' }, root);
  while (!(await build.handle({ action: 'buildStatus' }, root)).logs.length) await new Promise((resolve) => setTimeout(resolve, 20));
  await build.handle({ action: 'cancelBuild' }, root);
  assert.equal((await finished(build, root)).state, 'cancelled');
  assert.deepEqual(await fs.readFile(kept), before);
});

test('program architectures are read from the file itself', async (t) => {
  const root = await project(t);
  const read = async (bytes) => { const file = path.join(root, 'program'); await fs.writeFile(file, bytes); return architectures(file); };
  assert.deepEqual(await read(machO(0x0100000c)), ['arm64']);
  const universal = Buffer.alloc(128);
  universal.writeUInt32BE(0xcafebabe, 0);
  universal.writeUInt32BE(2, 4);
  universal.writeUInt32BE(0x01000007, 8);
  universal.writeUInt32BE(0x0100000c, 28);
  assert.deepEqual(await read(universal), ['x64', 'arm64']);
  const elf = Buffer.alloc(128);
  elf.write('\x7fELF', 'latin1');
  elf.writeUInt16LE(62, 18);
  assert.deepEqual(await read(elf), ['x64']);
  assert.deepEqual(await read(Buffer.from('text')), []);
});

test('an Android build needs the folder and a ready SDK, and what is missing is named', async (t) => {
  const root = await project(t);
  let problem = 'The Android SDK license is not accepted yet. Open Setup to read and accept it.';
  const build = makeFlutterBuild({ resolveSdk: async () => sdk, platform: 'linux', android: async () => ({ problem }) });
  const android = async () => (await build.handle({ action: 'buildTargets' }, root)).filter((target) => ['apk', 'appbundle'].includes(target.target));
  assert.deepEqual((await android()).map((target) => [target.label, target.ready]), [['Android APK', false], ['Android App Bundle', false]]);
  assert.match((await android())[0].reason, /no android folder/);
  await fs.mkdir(path.join(root, 'android'));
  assert.equal((await android())[0].reason, problem);
  problem = undefined;
  assert.deepEqual((await android()).map((target) => [target.ready, target.reason]), [[true, undefined], [true, undefined]]);
});

test('the Android SDK is found where Flutter looks, with its build tools and license', async (t) => {
  const home = await project(t);
  const find = (env = {}) => androidSdk({ env, home, platform: 'linux' });
  assert.match((await find()).problem, /No Android SDK/);
  const folder = path.join(home, 'own-sdk');
  await fs.mkdir(path.join(folder, 'platform-tools'), { recursive: true });
  assert.match((await find({ ANDROID_HOME: folder })).problem, /no build tools/);
  for (const version of ['9.0.0', '36.0.0', '35.0.1']) await fs.mkdir(path.join(folder, 'build-tools', version), { recursive: true });
  assert.match((await find({ ANDROID_HOME: folder })).problem, /license is not accepted/);
  await fs.mkdir(path.join(folder, 'licenses'));
  await fs.writeFile(path.join(folder, 'licenses', 'android-sdk-license'), 'x');
  assert.equal((await find({ ANDROID_HOME: folder })).tools, path.join(folder, 'build-tools', '36.0.0'));
  await fs.mkdir(path.join(home, '.config', 'flutter'), { recursive: true });
  await fs.writeFile(path.join(home, '.config', 'flutter', 'settings'), JSON.stringify({ 'android-sdk': folder }));
  assert.equal((await find()).root, folder);
});
