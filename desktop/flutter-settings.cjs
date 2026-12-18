// Settings of a Flutter project that live in its platform folders: the name people see, the app ID, the version and
// permission to use the network. Only this project's own files are read and changed, and everything else in them stays.
const { createHash } = require('node:crypto');

const xml = { encode: (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), decode: (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&') };
const plain = { encode: (text) => text, decode: (text) => text };
const manifest = 'android/app/src/main/AndroidManifest.xml';
const entitlements = ['macos/Runner/DebugProfile.entitlements', 'macos/Runner/Release.entitlements'];

/** Where each platform keeps a value: the pattern's groups are the text before it, the value, and the text after it. */
const slots = {
  name: [
    { platform: 'android', file: manifest, pattern: /(<application\b[^>]*?\bandroid:label=")([^"]*)(")/, ...xml },
    { platform: 'ios', file: 'ios/Runner/Info.plist', pattern: /(<key>CFBundleDisplayName<\/key>\s*<string>)([^<]*)(<\/string>)/, ...xml },
    { platform: 'macos', file: 'macos/Runner/Configs/AppInfo.xcconfig', pattern: /(^PRODUCT_NAME[ \t]*=[ \t]*)(.*?)([ \t]*$)/m, ...plain },
    { platform: 'web', file: 'web/index.html', pattern: /(<title>)([^<]*)(<\/title>)/, ...xml },
    { platform: 'web', file: 'web/index.html', pattern: /(<meta name="apple-mobile-web-app-title" content=")([^"]*)(")/, ...xml },
    { platform: 'web', file: 'web/manifest.json', pattern: /("name"\s*:\s*")((?:[^"\\]|\\.)*)(")/, ...plain },
    { platform: 'web', file: 'web/manifest.json', pattern: /("short_name"\s*:\s*")((?:[^"\\]|\\.)*)(")/, ...plain },
    { platform: 'windows', file: 'windows/runner/main.cpp', pattern: /(\.Create\(L")([^"]*)(")/, ...plain },
    { platform: 'linux', file: 'linux/runner/my_application.cc', pattern: /(gtk_header_bar_set_title\(header_bar, ")([^"]*)(")/, ...plain },
    { platform: 'linux', file: 'linux/runner/my_application.cc', pattern: /(gtk_window_set_title\(window, ")([^"]*)(")/, ...plain },
  ],
  id: [
    { platform: 'android', file: 'android/app/build.gradle.kts', pattern: /(\bapplicationId\s*=\s*")([^"]*)(")/, ...plain },
    { platform: 'android', file: 'android/app/build.gradle', pattern: /(\bapplicationId\s*=?\s*["'])([^"']*)(["'])/, ...plain },
    { platform: 'ios', file: 'ios/Runner.xcodeproj/project.pbxproj', pattern: /(PRODUCT_BUNDLE_IDENTIFIER = "?)([^";]*?)((?:\.RunnerTests)?"?;)/g, ...plain },
    { platform: 'macos', file: 'macos/Runner/Configs/AppInfo.xcconfig', pattern: /(^PRODUCT_BUNDLE_IDENTIFIER[ \t]*=[ \t]*)(.*?)([ \t]*$)/m, ...plain },
    { platform: 'linux', file: 'linux/CMakeLists.txt', pattern: /(set\(APPLICATION_ID ")([^"]*)("\))/, ...plain },
  ],
  version: [{ platform: 'all', file: 'pubspec.yaml', pattern: /(^version:[ \t]*["']?)([^\s"'#]*)(["']?[ \t]*(?:#.*)?$)/m, ...plain }],
};
const internet = /[ \t]*<uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>[ \t]*\r?\n?/;
const networkClient = /[ \t]*<key>com\.apple\.security\.network\.client<\/key>\s*<(true|false)\/>[ \t]*\r?\n?/;
const networkFiles = [manifest, ...entitlements];
const files = [...new Set([...Object.values(slots).flat().map((slot) => slot.file), ...networkFiles])];

const canUseNetwork = (file, text) => (file === manifest ? internet.test(text) : networkClient.exec(text)?.[1] === 'true');

/** A manifest or entitlements file with network access on or off, or undefined when it already is or has no place for it. */
function withNetwork(file, text, on) {
  if (canUseNetwork(file, text) === on) return undefined;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (file === manifest) {
    if (!on) return text.replace(internet, '');
    const open = /<manifest\b[^>]*>[ \t]*\r?\n?/.exec(text);
    if (!open) return undefined;
    const end = open.index + open[0].length;
    return `${text.slice(0, end)}${/\n$/.test(open[0]) ? '' : eol}    <uses-permission android:name="android.permission.INTERNET"/>${eol}${text.slice(end)}`;
  }
  const cleared = text.replace(networkClient, '');
  if (!on) return cleared;
  const end = /<\/dict>\s*<\/plist>\s*$/.exec(cleared);
  return end ? `${cleared.slice(0, end.index)}\t<key>com.apple.security.network.client</key>${eol}\t<true/>${eol}${cleared.slice(end.index)}` : undefined;
}

const problems = {
  name: (value) => (/^[^\s"\\/$<>&@?](?:[^"\\/$<>&\r\n\t]{0,48}[^\s"\\/$<>&])?$/.test(value) ? undefined : 'The app name is 1 to 50 characters without double quotes, slashes or the signs < > & $, and does not start with @ or ?.'),
  id: (value) => (value.length <= 155 && /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/.test(value) ? undefined : 'The app ID is two or more words joined by dots, such as com.example.shop. Each word starts with a letter and has only letters and digits.'),
  version: (value) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}(?:\+[1-9]\d{0,8})?$/.test(value) ? undefined : 'Write the version as 1.2.3, or 1.2.3+4 with a build number.'),
};

/** The settings as they stand, per platform, from the text of each file (`read` resolves to undefined for a missing one). */
async function readSettings(read) {
  const texts = new Map();
  for (const file of files) { const text = await read(file); if (text !== undefined) texts.set(file, text); }
  const values = {};
  for (const [field, list] of Object.entries(slots)) {
    values[field] = {};
    for (const { platform, file, pattern, decode } of list) {
      if (platform in values[field] || !texts.has(file)) continue;
      const match = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(texts.get(file));
      if (match) values[field][platform] = decode(match[2]);
    }
  }
  const network = {};
  if (texts.has(manifest)) network.android = canUseNetwork(manifest, texts.get(manifest));
  const mac = entitlements.filter((file) => texts.has(file));
  if (mac.length) network.macos = mac.every((file) => canUseNetwork(file, texts.get(file)));
  return {
    texts, digest: createHash('sha256').update(JSON.stringify([...texts])).digest('hex'),
    settings: { name: values.name, id: values.id, version: values.version.all ?? null, network },
  };
}

/** The files that change for new values, as `{ path, current, next }`. A name Android takes from a resource is left alone. */
function changeSettings(texts, change) {
  if (!change || typeof change !== 'object' || !Object.keys(change).length || Object.keys(change).some((key) => !['name', 'id', 'version', 'network'].includes(key))) throw new Error('Choose a project setting to change.');
  const next = new Map(texts);
  for (const field of ['name', 'id', 'version']) {
    if (change[field] === undefined) continue;
    const problem = typeof change[field] === 'string' ? problems[field](change[field]) : 'The setting must be text.';
    if (problem) throw new Error(problem);
    let found = false;
    for (const { file, pattern, encode } of slots[field]) {
      if (!next.has(file)) continue;
      next.set(file, next.get(file).replace(pattern, (whole, before, value, after) => {
        found = true;
        return value.startsWith('@') ? whole : `${before}${encode(change[field])}${after}`;
      }));
    }
    if (!found && field === 'version') { next.set('pubspec.yaml', `${next.get('pubspec.yaml').replace(/\n?$/, '\n')}version: ${change.version}\n`); found = true; }
    if (!found) throw new Error(field === 'name' ? 'No platform folder of this project shows an app name. Add a platform first.' : 'No platform folder of this project has an app ID; web apps have none.');
  }
  if (change.network !== undefined) {
    if (typeof change.network !== 'boolean') throw new Error('Network access is on or off.');
    for (const file of networkFiles) if (next.has(file)) next.set(file, withNetwork(file, next.get(file), change.network) ?? next.get(file));
  }
  return [...next].filter(([file, text]) => text !== texts.get(file)).map(([file, text]) => ({ path: file, current: texts.get(file), next: text }));
}

module.exports = { changeSettings, networkFiles, readSettings, withNetwork };
