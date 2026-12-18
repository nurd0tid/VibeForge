// The Android SDK and Java a release build uses, and what an APK or App Bundle says about itself: its package, versions,
// processors and signature are read from the file with Google's and Java's own tools. No keystore is opened or made.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { inflateRawSync } = require('node:zlib');

const isFolder = (folder) => fs.stat(folder).then((info) => info.isDirectory(), () => false);
const isFile = (file) => fs.stat(file).then((info) => info.isFile(), () => false);
const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 120_000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ ok: !error, started: !error || typeof error.code === 'number', text: `${stdout}\n${stderr}` }));
});

async function flutterSettings(env, home) {
  for (const file of [env.XDG_CONFIG_HOME && path.join(env.XDG_CONFIG_HOME, 'flutter', 'settings'), path.join(home, '.config', 'flutter', 'settings'), path.join(home, '.flutter_settings'), env.APPDATA && path.join(env.APPDATA, '.flutter_settings')]) {
    const text = file && await fs.readFile(file, 'utf8').catch(() => undefined);
    if (text) try { return JSON.parse(text) ?? {}; } catch { /* The next place may have it. */ }
  }
  return {};
}

/** The SDK folder in the order Flutter looks, and the newest build tools in it; `problem` says what is missing. */
async function androidSdk({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const settings = await flutterSettings(env, home);
  const usual = platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : platform === 'win32' ? env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : path.join(home, 'Android', 'Sdk');
  let root;
  for (const folder of [settings['android-sdk'], env.ANDROID_HOME, env.ANDROID_SDK_ROOT, usual]) {
    if (typeof folder === 'string' && folder && (await isFolder(path.join(folder, 'platform-tools')) || await isFolder(path.join(folder, 'licenses')))) { root = folder; break; }
  }
  if (!root) return { problem: 'No Android SDK was found. Open Setup to add one.' };
  const versions = (await fs.readdir(path.join(root, 'build-tools')).catch(() => [])).filter((name) => /^\d+(\.\d+)*$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  if (!versions.length) return { root, problem: 'The Android SDK has no build tools. Open Setup to add them.' };
  if (!await isFile(path.join(root, 'licenses', 'android-sdk-license'))) return { root, problem: 'The Android SDK license is not accepted yet. Open Setup to read and accept it.' };
  return { root, tools: path.join(root, 'build-tools', versions[0]), settings };
}

/** The folder of a Java installation, in the order Flutter looks; undefined when there is none. */
async function javaHome({ env = process.env, home = os.homedir(), platform = process.platform, settings = {} } = {}) {
  const name = platform === 'win32' ? 'java.exe' : 'java';
  const studio = platform === 'darwin' ? ['/Applications', path.join(home, 'Applications')].map((folder) => path.join(folder, 'Android Studio.app', 'Contents', 'jbr', 'Contents', 'Home'))
    : platform === 'win32' ? [env.ProgramFiles && path.join(env.ProgramFiles, 'Android', 'Android Studio', 'jbr')] : ['/opt/android-studio/jbr'];
  for (const folder of [settings['jdk-dir'], ...studio, env.JAVA_HOME]) if (folder && await isFile(path.join(folder, 'bin', name))) return folder;
  if (platform === 'darwin') { // /usr/bin/java may offer to install Java; java_home never does.
    const found = await run('/usr/libexec/java_home', []);
    return found.ok ? found.text.trim().split('\n')[0] : undefined;
  }
  for (const folder of (env.PATH ?? '').split(path.delimiter)) {
    const real = folder && await fs.realpath(path.join(folder, name)).catch(() => undefined);
    if (real) return path.dirname(path.dirname(real));
  }
  return undefined;
}

/** The entries of a zip file: name, and where its bytes are. Both artifacts are zip files under 4 GB. */
async function zipEntries(handle) {
  const { size } = await handle.stat();
  const read = async (at, length) => { const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, at); if (bytesRead < length) throw new Error('The file ends too early.'); return buffer; };
  const tail = await read(Math.max(0, size - 65_557), Math.min(size, 65_557));
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('This is not a zip file.');
  const list = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
  const entries = [];
  for (let at = 0; at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50;) {
    const [name, extra, comment] = [28, 30, 32].map((offset) => list.readUInt16LE(at + offset));
    entries.push({ name: list.toString('utf8', at + 46, at + 46 + name), method: list.readUInt16LE(at + 10), packed: list.readUInt32LE(at + 20), at: list.readUInt32LE(at + 42) });
    at += 46 + name + extra + comment;
  }
  return { entries, content: async (entry) => {
    const head = await read(entry.at, 30);
    const bytes = await read(entry.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), entry.packed);
    return entry.method === 8 ? inflateRawSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }) : bytes;
  } };
}

/** The fields of one protocol buffer message: numbers for varints, bytes for the rest. */
function fields(bytes) {
  const result = [];
  let at = 0;
  const varint = () => { let value = 0, scale = 1; for (;;) { if (at >= bytes.length) throw new Error('The manifest ends too early.'); const byte = bytes[at++]; value += (byte & 127) * scale; if (byte < 128) return value; scale *= 128; } };
  while (at < bytes.length) {
    const tag = varint(), kind = tag & 7;
    if (kind === 0) { result.push([tag >>> 3, varint()]); continue; }
    const length = kind === 2 ? varint() : kind === 5 ? 4 : kind === 1 ? 8 : -1;
    if (length < 0 || at + length > bytes.length) throw new Error('The manifest cannot be read.');
    result.push([tag >>> 3, bytes.subarray(at, at + length)]);
    at += length;
  }
  return result;
}

/** Package, versions and SDK levels from the manifest of an App Bundle, which is stored as aapt2's XmlNode message. */
function bundleManifest(bytes) {
  const sub = (message, number) => message.filter(([field, value]) => field === number && Buffer.isBuffer(value)).map(([, value]) => value);
  const element = (node) => { const [inner] = sub(fields(node), 1); return inner && fields(inner); };
  const text = (message, number) => sub(message, number)[0]?.toString('utf8') ?? '';
  const attributes = (message) => Object.fromEntries(sub(message, 4).map((entry) => { const attribute = fields(entry); return [text(attribute, 2), text(attribute, 3)]; }));
  const manifest = element(bytes);
  if (!manifest || text(manifest, 3) !== 'manifest') throw new Error('The bundle has no manifest.');
  const own = attributes(manifest);
  const uses = sub(manifest, 5).map(element).find((child) => child && text(child, 3) === 'uses-sdk');
  const sdk = uses ? attributes(uses) : {};
  return { package: own.package, versionCode: own.versionCode, versionName: own.versionName, minSdk: sdk.minSdkVersion, targetSdk: sdk.targetSdkVersion };
}

const badge = (text) => {
  const first = (pattern) => pattern.exec(text)?.[1];
  return {
    package: first(/^package: name='([^']*)'/m), versionCode: first(/^package:.* versionCode='([^']*)'/m), versionName: first(/^package:.* versionName='([^']*)'/m),
    minSdk: first(/^(?:minSdkVersion|sdkVersion):'([^']*)'/m), targetSdk: first(/^targetSdkVersion:'([^']*)'/m),
  };
};

/** Who signed the artifact, as the tools print it. The Android tools make their debug key for "CN=Android Debug". */
function signer(text, pattern) {
  const subject = pattern.exec(text)?.[1]?.trim().slice(0, 300);
  if (!subject) return { state: 'unknown' };
  return { state: /(^|,\s*)CN=Android Debug(,|$)/.test(subject) ? 'debug' : 'own', subject };
}

async function signature(file, bundle, tools, java) {
  if (!java) return { state: 'unknown', problem: 'no Java was found to check it' };
  const program = (name) => path.join(java, 'bin', process.platform === 'win32' ? `${name}.exe` : name);
  if (bundle) {
    if (!await isFile(program('jarsigner'))) return { state: 'unknown', problem: 'this Java has no jarsigner to check it' };
    const result = await run(program('jarsigner'), ['-J-Duser.language=en', '-verify', '-verbose:summary', '-certs', file]);
    if (/^jar is unsigned/m.test(result.text)) return { state: 'unsigned' };
    if (!result.ok || !/^jar verified/m.test(result.text)) return { state: 'unknown', problem: 'jarsigner could not verify it' };
    return signer(result.text, /X\.509, (.+)/);
  }
  const result = await run(program('java'), ['-jar', path.join(tools, 'lib', 'apksigner.jar'), 'verify', '--print-certs', file]);
  if (result.ok) return signer(result.text, /certificate DN: (.+)/);
  return /Missing META-INF\/MANIFEST\.MF|No APK Signing Block|No JAR signatures|NOT_SIGNED|Not signed/i.test(result.text) ? { state: 'unsigned' } : { state: 'unknown', problem: 'apksigner could not verify it' };
}

/** What an APK (.apk) or App Bundle (.aab) says about itself. A part that cannot be read is left out. */
async function inspectAndroid(file, { tools, java }) {
  const bundle = file.endsWith('.aab');
  const handle = await fs.open(file, 'r');
  let architectures, app;
  try {
    const { entries, content } = await zipEntries(handle);
    architectures = [...new Set(entries.flatMap(({ name }) => (bundle ? /^base\/lib\/([^/]+)\// : /^lib\/([^/]+)\//).exec(name)?.[1] ?? []))].sort();
    if (bundle) {
      const manifest = entries.find(({ name }) => name === 'base/manifest/AndroidManifest.xml');
      app = manifest && await content(manifest).then(bundleManifest).catch(() => undefined);
    }
  } finally {
    await handle.close();
  }
  if (!bundle) app = badge((await run(path.join(tools, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2'), ['dump', 'badging', file])).text);
  return { architectures, app: app?.package ? app : undefined, signing: await signature(file, bundle, tools, java) };
}

module.exports = { androidSdk, bundleManifest, inspectAndroid, javaHome };
