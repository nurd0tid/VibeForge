// Release builds of a Flutter project for this computer, Android and the web. Signing of desktop apps is off, Android
// apps are signed the way the project's Gradle file says, and nothing is installed or published. The result
// is copied out of Flutter's build folder once the build succeeded, so a failed build leaves the previous one as it was.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');
const { androidSdk, inspectAndroid, javaHome } = require('./flutter-android.cjs');
const { environmentDefines } = require('./flutter-environments.cjs');
const { projectEnvironment, stopProcessTree } = require('./flutter-web-preview.cjs');

const labels = { macos: 'macOS app', windows: 'Windows app', linux: 'Linux app', apk: 'Android APK', appbundle: 'Android App Bundle', web: 'Web app' };
/** The project folder a target needs, where it is not named like the target. */
const folders = { apk: 'android', appbundle: 'android' };
const androidOutput = { apk: ['flutter-apk', 'app-release.apk'], appbundle: ['bundle', 'release', 'app-release.aab'] };
const hostTarget = { darwin: 'macos', win32: 'windows', linux: 'linux' };
const outputFolder = path.join('build', 'vibeforge');
const maximumLogLines = 300;

// Xcode build settings Flutter takes from the environment: no signing identity is looked up or used.
const unsigned = {
  FLUTTER_XCODE_CODE_SIGNING_ALLOWED: 'NO', FLUTTER_XCODE_CODE_SIGNING_REQUIRED: 'NO',
  FLUTTER_XCODE_CODE_SIGN_IDENTITY: '', FLUTTER_XCODE_DEVELOPMENT_TEAM: '',
};

/** Gradle stops with the build instead of leaving a background process that keeps its memory. */
const androidEnvironment = () => ({ GRADLE_OPTS: `${process.env.GRADLE_OPTS ?? ''} -Dorg.gradle.daemon=false`.trim() });

const cpuNames = new Map([[0x01000007, 'x64'], [0x0100000c, 'arm64']]);

/** The processor architectures of a Mach-O, PE or ELF program, read from its header. */
async function architectures(file) {
  const handle = await fs.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    const head = buffer.subarray(0, bytesRead);
    if (head.length < 64) return [];
    if (head.readUInt32BE(0) === 0xcafebabe) { // Universal: a list of slices, big-endian.
      return Array.from({ length: Math.min(head.readUInt32BE(4), 16) }, (_, index) => cpuNames.get(head.readUInt32BE(8 + index * 20)) ?? 'other');
    }
    if (head.readUInt32LE(0) === 0xfeedfacf) return [cpuNames.get(head.readUInt32LE(4)) ?? 'other'];
    if (head.subarray(0, 4).equals(Buffer.from('\x7fELF', 'latin1'))) return [{ 62: 'x64', 183: 'arm64' }[head.readUInt16LE(18)] ?? 'other'];
    if (head.subarray(0, 2).toString('latin1') === 'MZ') {
      const at = head.readUInt32LE(60);
      return at + 6 <= head.length ? [{ 0x8664: 'x64', 0xaa64: 'arm64' }[head.readUInt16LE(at + 4)] ?? 'other'] : [];
    }
    return [];
  } finally {
    await handle.close();
  }
}

async function folderSize(target) {
  const info = await fs.lstat(target);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const name of await fs.readdir(target)) total += await folderSize(path.join(target, name));
  return total;
}

/** What a finished build left in Flutter's build folder: the artifact and the program inside it. */
async function findArtifact(root, target) {
  if (androidOutput[target]) {
    const source = path.join(root, 'build', 'app', 'outputs', ...androidOutput[target]);
    return await fs.stat(source).catch(() => null) ? { source, name: path.basename(source) } : null;
  }
  if (target === 'web') return { source: path.join(root, 'build', 'web'), name: 'web' };
  if (target === 'macos') {
    const folder = path.join(root, 'build', 'macos', 'Build', 'Products', 'Release');
    const products = path.join(root, 'macos', 'Runner', 'Configs', 'AppInfo.xcconfig');
    const named = /^\s*PRODUCT_NAME\s*=\s*(.+?)\s*$/m.exec(await fs.readFile(products, 'utf8').catch(() => ''))?.[1];
    const apps = (await fs.readdir(folder).catch(() => [])).filter((name) => name.endsWith('.app'));
    const name = apps.find((candidate) => candidate === `${named}.app`) ?? (apps.length === 1 ? apps[0] : undefined);
    if (!name) return null;
    const programs = path.join(folder, name, 'Contents', 'MacOS');
    const [program] = await fs.readdir(programs).catch(() => []);
    return program ? { source: path.join(folder, name), name, program: path.join('Contents', 'MacOS', program) } : null;
  }
  const parts = target === 'windows' ? ['runner', 'Release'] : ['release', 'bundle'];
  for (const arch of ['x64', 'arm64']) {
    const source = path.join(root, 'build', target, arch, ...parts);
    for (const name of await fs.readdir(source).catch(() => [])) {
      const info = await fs.stat(path.join(source, name));
      if (info.isFile() && (target === 'windows' ? name.endsWith('.exe') : info.mode & 0o111)) return { source, name: path.basename(name, '.exe'), program: name };
    }
  }
  return null;
}

function makeFlutterBuild({ resolveSdk, launch = spawn, platform = process.platform, showItem, android = androidSdk } = {}) {
  /** Project → its last or running build. */
  const builds = new Map();
  let active;
  process.once('exit', () => { if (active?.child) stopProcessTree(active.child, true); });

  const manifest = (root, target) => path.join(root, outputFolder, `${target}.json`);
  /** The last good artifact of a target, if it is still there. */
  async function previous(root, target) {
    try {
      const data = JSON.parse(await fs.readFile(manifest(root, target), 'utf8'));
      if (data.target !== target || typeof data.path !== 'string') return undefined;
      const real = await fs.realpath(path.join(root, data.path));
      if (!real.startsWith(path.join(root, outputFolder) + path.sep)) return undefined;
      return data;
    } catch { return undefined; }
  }

  async function targets(root) {
    const own = hostTarget[platform];
    const result = [];
    for (const target of [own, 'apk', 'appbundle', 'web'].filter(Boolean)) {
      const folder = folders[target] ?? target;
      const present = Boolean(await fs.stat(path.join(root, folder)).catch(() => null));
      const reason = !present ? `The project has no ${folder} folder. Run flutter create --platforms=${folder} . in it to add the platform.` : folder === 'android' ? (await android()).problem : undefined;
      result.push({ target, label: labels[target], ready: !reason, reason, artifact: await previous(root, target) });
    }
    return result;
  }

  async function keep(root, target, found, environment) {
    const folder = path.join(root, outputFolder);
    await fs.mkdir(folder, { recursive: true });
    if (!(await fs.realpath(folder)).startsWith(root + path.sep)) throw new Error('The build folder leads outside the project.');
    const incoming = path.join(folder, `.${randomUUID()}`);
    const final = path.join(folder, target);
    try {
      await fs.mkdir(incoming);
      await fs.cp(found.source, path.join(incoming, found.name), { recursive: true, verbatimSymlinks: true });
      const artifact = path.join(incoming, found.name);
      const sdk = androidOutput[target] && await android();
      // Read from the file itself: what the project asks for is not proof of what was built.
      const seen = sdk && await inspectAndroid(artifact, { tools: sdk.tools, java: await javaHome({ settings: sdk.settings }) });
      const data = {
        target, path: path.join(outputFolder, target, found.name), mode: 'release', signed: false, ...(seen && { signed: ['debug', 'own'].includes(seen.signing.state), signing: seen.signing, app: seen.app }), builtAt: new Date().toISOString(), ...(environment && { environment }), bytes: await folderSize(artifact),
        architectures: seen ? seen.architectures : found.program ? await architectures(path.join(artifact, found.program)) : [],
        program: found.program && path.join(outputFolder, target, found.name, found.program),
      };
      await fs.rm(final, { recursive: true, force: true });
      await fs.rename(incoming, final);
      await fs.writeFile(manifest(root, target), JSON.stringify(data, null, 2));
      return data;
    } finally {
      await fs.rm(incoming, { recursive: true, force: true });
    }
  }

  function view(build) {
    if (!build) return { state: 'idle', logs: [] };
    const { state, target, message, logs, artifact, startedAt, finishedAt } = build;
    return { state, target, message, logs: logs.slice(), artifact, startedAt, finishedAt };
  }

  async function run(root, build) {
    const finish = (state, message, artifact) => { Object.assign(build, { state, message, artifact, finishedAt: Date.now(), child: undefined }); active = undefined; };
    let defines;
    try {
      const sdk = await resolveSdk(root);
      if (!sdk?.executable || !path.isAbsolute(sdk.executable) || !Array.isArray(sdk.prefix)) throw new Error('Choose an installed Flutter SDK in Flutter Devices.');
      if (build.cancelled) { finish('cancelled', 'The build was cancelled.'); return; }
      defines = await environmentDefines(root, { id: build.environment });
      if (defines) build.logs.push(`Environment: ${defines.name}${defines.missing.length ? `. No value on this computer for ${defines.missing.join(', ')}.` : ''}`);
      const code = await new Promise((resolve, reject) => {
        const child = launch(sdk.executable, [...sdk.prefix, '--suppress-analytics', 'build', build.target, '--release', '--no-pub', ...(build.target === 'web' ? ['--no-web-resources-cdn'] : []), ...(defines ? [`--dart-define-from-file=${defines.file}`] : [])], {
          cwd: root, env: projectEnvironment(androidOutput[build.target] ? androidEnvironment() : unsigned), detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        });
        build.child = child;
        for (const stream of [child.stdout, child.stderr]) {
          let pending = '';
          const add = (line) => { if (line.trim()) { build.logs.push(line.slice(0, 2000)); if (build.logs.length > maximumLogLines) build.logs.shift(); } };
          stream.setEncoding('utf8');
          stream.on('data', (chunk) => { const lines = (pending + stripVTControlCharacters(chunk)).split('\n'); pending = lines.pop().slice(-16_384); lines.forEach(add); });
          stream.once('end', () => add(pending));
        }
        child.once('error', reject);
        child.once('close', resolve);
      });
      if (build.cancelled) { finish('cancelled', 'The build was cancelled. The previous build is unchanged.'); return; }
      if (code !== 0) { finish('failed', 'Flutter could not build the app. The output below says why. The previous build is unchanged.'); return; }
      const found = await findArtifact(root, build.target);
      if (!found) { finish('failed', 'Flutter reported success, but the built app was not found.'); return; }
      finish('done', undefined, await keep(root, build.target, found, defines?.name));
    } catch (error) {
      finish('failed', error?.code ? 'The build could not be started or saved. Check the Flutter SDK and the free disk space.' : error.message);
    } finally {
      await defines?.remove().catch(() => {});
    }
  }

  return {
    async handle(request, root) {
      if (request.action === 'buildTargets') return targets(root);
      if (request.action === 'buildStatus') return view(builds.get(root));
      if (request.action === 'cancelBuild') {
        const build = builds.get(root);
        if (build?.state === 'building') {
          build.cancelled = true;
          if (build.child) {
            const { child } = build;
            stopProcessTree(child, false);
            setTimeout(() => { if (build.child === child) stopProcessTree(child, true); }, 3000).unref();
          }
        }
        return view(build);
      }
      if (request.action === 'showBuild') {
        const data = await previous(root, request.target);
        if (!data) throw new Error('That build is no longer there.');
        (showItem ?? ((file) => require('electron').shell.showItemInFolder(file)))(path.join(root, data.path));
        return true;
      }
      const target = (await targets(root)).find((item) => item.target === request.target);
      if (!target) throw new Error(`This computer cannot build that. It builds ${[hostTarget[platform], 'apk', 'appbundle', 'web'].filter(Boolean).map((item) => labels[item]).join(', ')}.`);
      if (!target.ready) throw new Error(target.reason);
      if (active) throw new Error('Another build is running. Wait for it or cancel it.');
      if (request.environment !== undefined && typeof request.environment !== 'string') throw new Error('Choose an environment.');
      const build = { state: 'building', target: target.target, environment: request.environment, logs: [], startedAt: Date.now() };
      active = build;
      builds.set(root, build);
      void run(root, build);
      return view(build);
    },
  };
}

module.exports = { architectures, findArtifact, makeFlutterBuild };
