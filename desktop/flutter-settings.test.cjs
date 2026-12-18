const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { changeSettings, withNetwork } = require('./flutter-settings.cjs');
const { makeFlutterBuilder } = require('./flutter-builder.cjs');

const entitlements = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>com.apple.security.app-sandbox</key>\n\t<true/>\n</dict>\n</plist>\n';
const fixture = {
  'pubspec.yaml': 'name: shop\ndescription: "x"\nversion: 1.0.0+1 # first\n',
  'android/app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application\n        android:label="shop"\n        android:icon="@mipmap/ic_launcher">\n        <activity android:label="@string/title"/>\n    </application>\n</manifest>\n',
  'android/app/build.gradle.kts': 'android {\n    namespace = "com.example.shop"\n    defaultConfig {\n        applicationId = "com.example.shop"\n    }\n}\n',
  'ios/Runner/Info.plist': '<plist>\n<dict>\n\t<key>CFBundleDisplayName</key>\n\t<string>Shop</string>\n\t<key>CFBundleName</key>\n\t<string>shop</string>\n</dict>\n</plist>\n',
  'ios/Runner.xcodeproj/project.pbxproj': 'A { PRODUCT_BUNDLE_IDENTIFIER = com.example.shop; }\nT { PRODUCT_BUNDLE_IDENTIFIER = com.example.shop.RunnerTests; }\n',
  'macos/Runner/Configs/AppInfo.xcconfig': 'PRODUCT_NAME = shop\nPRODUCT_BUNDLE_IDENTIFIER = com.example.shop\nPRODUCT_COPYRIGHT = me\n',
  'macos/Runner/DebugProfile.entitlements': entitlements, 'macos/Runner/Release.entitlements': entitlements,
  'web/index.html': '<html><head><meta name="apple-mobile-web-app-title" content="shop"><title>shop</title></head></html>\n',
  'web/manifest.json': '{\n    "name": "shop",\n    "short_name": "shop",\n    "icons": []\n}\n',
};

async function setup(t) {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-settings-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(fixture)) {
    await fs.mkdir(path.dirname(path.join(projectPath, file)), { recursive: true });
    await fs.writeFile(path.join(projectPath, file), text);
  }
  const builder = makeFlutterBuilder();
  const call = (fields) => builder.handle({ projectPath, ...fields });
  return { projectPath, call, ok: async (fields) => { const result = await call(fields); assert.ok('data' in result, result.error); return result.data; }, read: (file) => fs.readFile(path.join(projectPath, file), 'utf8') };
}

test('settings are read per platform, and one change is reviewed, backed up and written only where it belongs', async (t) => {
  const { projectPath, ok, call, read } = await setup(t);
  const { settings } = await ok({ action: 'settings' });
  assert.deepEqual(settings, {
    name: { android: 'shop', ios: 'Shop', macos: 'shop', web: 'shop' }, id: { android: 'com.example.shop', ios: 'com.example.shop', macos: 'com.example.shop' },
    version: '1.0.0+1', network: { android: false, macos: false },
  });
  const review = await ok({ action: 'settings', change: { name: "Nur's Café" }, dryRun: true });
  assert.equal(await read('web/manifest.json'), fixture['web/manifest.json'], 'a review writes nothing');
  assert.deepEqual(review.changes.map((entry) => entry.path).sort(), ['android/app/src/main/AndroidManifest.xml', 'ios/Runner/Info.plist', 'macos/Runner/Configs/AppInfo.xcconfig', 'web/index.html', 'web/manifest.json']);
  const { written, backup } = await ok({ action: 'settings', change: { name: "Nur's Café" }, digest: review.digest });
  assert.equal(written.length, 5);
  assert.equal(await fs.readFile(path.join(projectPath, backup, 'web/index.html'), 'utf8'), fixture['web/index.html']);
  assert.match(await read('android/app/src/main/AndroidManifest.xml'), /android:label="Nur's Café"\n[\s\S]*@string\/title/);
  assert.equal(JSON.parse(await read('web/manifest.json')).short_name, "Nur's Café");
  assert.match(await read('ios/Runner/Info.plist'), /<string>shop<\/string>/, 'other keys stay');
  assert.deepEqual((await ok({ action: 'settings' })).settings.name, { android: "Nur's Café", ios: "Nur's Café", macos: "Nur's Café", web: "Nur's Café" });
  assert.match((await call({ action: 'settings', change: { name: 'Other' }, digest: review.digest })).error, /changed since this was reviewed/);
});

test('app ID and version keep their surroundings, and bad values are explained', async (t) => {
  const { ok, call, read } = await setup(t);
  const change = { id: 'id.nur.store', version: '2.1.0+7' };
  await ok({ action: 'settings', change, digest: (await ok({ action: 'settings' })).digest });
  assert.match(await read('android/app/build.gradle.kts'), /namespace = "com\.example\.shop"[\s\S]*applicationId = "id\.nur\.store"/);
  assert.match(await read('ios/Runner.xcodeproj/project.pbxproj'), /= id\.nur\.store;[\s\S]*= id\.nur\.store\.RunnerTests;/);
  assert.match(await read('pubspec.yaml'), /^version: 2\.1\.0\+7 # first$/m);
  for (const [bad, reason] of [[{ id: 'shop' }, /two or more words/], [{ version: '1.0' }, /1\.2\.3/], [{ name: 'a/b' }, /50 characters/], [{ name: ' x' }, /50 characters/], [{}, /Choose/], [{ colour: 1 }, /Choose/]]) {
    assert.match((await call({ action: 'settings', change: bad, dryRun: true })).error, reason);
  }
  assert.equal(changeSettings(new Map([['pubspec.yaml', 'name: a\n']]), { version: '1.0.0' })[0].next, 'name: a\nversion: 1.0.0\n');
});

test('network access is granted on Android and macOS when the app needs it, with an undo', async (t) => {
  const { ok, read } = await setup(t);
  const files = [{ path: 'lib/vibeforge/app.dart', content: 'x();\n' }];
  const result = await ok({ action: 'generate', files, network: true });
  assert.equal(result.written.length, 4);
  assert.match(await read('android/app/src/main/AndroidManifest.xml'), /<manifest[^>]*>\n {4}<uses-permission android:name="android\.permission\.INTERNET"\/>\n {4}<application/);
  assert.match(await read('macos/Runner/Release.entitlements'), /network\.client<\/key>\n\t<true\/>\n<\/dict>/);
  assert.deepEqual((await ok({ action: 'settings' })).settings.network, { android: true, macos: true });
  assert.equal((await ok({ action: 'generate', files, network: true })).written.length, 0);
  await ok({ action: 'settings', change: { network: false }, digest: (await ok({ action: 'settings' })).digest });
  assert.equal(await read('macos/Runner/Release.entitlements'), entitlements);
  assert.equal(await read('android/app/src/main/AndroidManifest.xml'), fixture['android/app/src/main/AndroidManifest.xml']);
  assert.equal(withNetwork('macos/Runner/Release.entitlements', entitlements.replace('</dict>', '\t<key>com.apple.security.network.client</key>\n\t<false/>\n</dict>'), true).match(/network\.client/g).length, 1);
});

test('a rename finds the old name in the developer\'s own Dart only', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  for (const [file, text] of [['lib/mine.dart', "import 'vibeforge/pages/home_page.dart';\nfinal a = HomePage();\nfinal b = HomePageX();\n"], ['lib/vibeforge/app.dart', 'HomePage();\n'], ['test/a_test.dart', '// HomePage\n']]) {
    await fs.mkdir(path.dirname(path.join(projectPath, file)), { recursive: true });
    await fs.writeFile(path.join(projectPath, file), text);
  }
  const { uses } = await ok({ action: 'findSymbols', names: ['HomePage', 'home_page.dart'] });
  assert.deepEqual(uses.map((use) => `${use.path}:${use.line}`), ['lib/mine.dart:1', 'lib/mine.dart:2', 'test/a_test.dart:1']);
  assert.match((await call({ action: 'findSymbols', names: ['a|b'] })).error, /Choose the names/);
});
