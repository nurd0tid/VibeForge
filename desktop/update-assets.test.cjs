const assert = require('node:assert/strict');
const test = require('node:test');
const { selectUpdateInstaller } = require('./update-assets.cjs');

const version = '0.1.19';
const asset = (suffix) => ({ name: `VibeForge-${version}-${suffix}`, browser_download_url: `https://example.invalid/${suffix}` });
const universal = asset('mac.dmg');
const intel = asset('mac-x64.DMG');
const arm = asset('mac-arm64.DMG');
const windows = asset('windows.exe');
const release = [arm, intel, windows, universal];

test('new macOS clients choose their native installer independently of asset order', () => {
  assert.equal(selectUpdateInstaller(release, version, 'darwin', 'x64'), intel);
  assert.equal(selectUpdateInstaller(release, version, 'darwin', 'arm64'), arm);
  assert.equal(selectUpdateInstaller([arm, universal], version, 'darwin', 'x64'), universal);
  assert.equal(selectUpdateInstaller([arm], version, 'darwin', 'x64'), undefined);
});

test('v0.1.18 still finds the universal DMG and Windows keeps its NSIS installer', () => {
  const legacyMac = (assets) => assets.find((item) => item.name.endsWith('.dmg'));
  assert.equal(legacyMac(release), universal);
  assert.equal(legacyMac([...release].reverse()), universal);
  assert.equal(selectUpdateInstaller([universal], version, 'darwin', 'arm64'), universal);
  assert.equal(selectUpdateInstaller(release, version, 'win32', 'x64'), windows);
});
