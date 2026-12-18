// Track F — Setup / Environment Center probes.
// Each probe inspects one capability on demand and reports a distinct readiness state with found paths, versions and
// guided remediation. Probes only read the system: they never install, configure or elevate anything.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const dockerProviderCatalog = require('./docker-inventory.cjs');

const maxOutput = 2 * 1024 * 1024;
// Generated Builder code relies on Material 3 being the default theme, which Flutter made the default in 3.16.
const minimumFlutter = '3.16.0';
// Android Gradle Plugin 8 (used by current `flutter create` templates) requires JDK 17.
const minimumJdk = 17;

const states = [
  'not-required', 'not-installed', 'not-detected', 'incompatible', 'missing-dependency',
  'license', 'not-running', 'permission-denied', 'offline', 'broken', 'ready',
];

// Official sources the remediation may open. The renderer only ever sends a key.
const officialLinks = {
  'flutter-install': { label: 'Flutter install guide', href: 'https://docs.flutter.dev/get-started/install' },
  'flutter-update': { label: 'Upgrading Flutter', href: 'https://docs.flutter.dev/release/upgrade' },
  fvm: { label: 'FVM installation', href: 'https://fvm.app/documentation/getting-started/installation' },
  'android-studio': { label: 'Android Studio download', href: 'https://developer.android.com/studio' },
  'android-setup': { label: 'Flutter Android setup', href: 'https://docs.flutter.dev/platform-integration/android/setup' },
  'android-sdkmanager': { label: 'sdkmanager reference', href: 'https://developer.android.com/tools/sdkmanager' },
  'android-avd': { label: 'Create and manage virtual devices', href: 'https://developer.android.com/studio/run/managing-avds' },
  jdk: { label: 'Eclipse Temurin JDK', href: 'https://adoptium.net/temurin/releases/' },
  xcode: { label: 'Xcode on the Mac App Store', href: 'https://apps.apple.com/app/xcode/id497799835' },
  'ios-setup': { label: 'Flutter iOS setup', href: 'https://docs.flutter.dev/platform-integration/ios/setup' },
  cocoapods: { label: 'CocoaPods getting started', href: 'https://guides.cocoapods.org/using/getting-started.html' },
  orbstack: { label: 'OrbStack download', href: 'https://orbstack.dev/download' },
  'docker-desktop': { label: 'Docker Desktop', href: 'https://docs.docker.com/desktop/' },
  'docker-engine': { label: 'Docker Engine install', href: 'https://docs.docker.com/engine/install/' },
  'docker-linux-postinstall': { label: 'Run Docker without root', href: 'https://docs.docker.com/engine/install/linux-postinstall/' },
  colima: { label: 'Colima', href: 'https://github.com/abiosoft/colima' },
  rancher: { label: 'Rancher Desktop', href: 'https://rancherdesktop.io/' },
  podman: { label: 'Podman', href: 'https://podman.io/docs/installation' },
  git: { label: 'Git downloads', href: 'https://git-scm.com/downloads' },
  node: { label: 'Node.js downloads', href: 'https://nodejs.org/en/download' },
  pnpm: { label: 'pnpm installation', href: 'https://pnpm.io/installation' },
  chrome: { label: 'Google Chrome', href: 'https://www.google.com/chrome/' },
  'flutter-web': { label: 'Flutter web setup', href: 'https://docs.flutter.dev/platform-integration/web/install-web' },
};

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

/** Run a program without a shell. Rejects with code ENOENT, EACCES, timeout, cancelled or output-limit. */
function execute(file, args, { env, cwd, timeout = 15000, signal, input, onData } = {}) {
  if (signal?.aborted) return Promise.reject(failure('Cancelled.', 'cancelled'));
  const windows = process.platform === 'win32';
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, args, { env, cwd, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let force;
    const kill = (name) => {
      try {
        if (windows || !child.pid) child.kill(name);
        else process.kill(-child.pid, name);
      } catch {}
    };
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(force);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve(result);
    };
    const stop = (error) => {
      kill('SIGTERM');
      force = setTimeout(() => { kill('SIGKILL'); finish(error); }, 800);
      child.once('close', () => finish(error));
    };
    const onAbort = () => stop(failure('Cancelled.', 'cancelled'));
    const timer = setTimeout(() => stop(failure('The command did not finish before the timeout.', 'timeout')), timeout);
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const collect = (stream) => (chunk) => {
      if (stream === 'stdout') stdout += chunk; else stderr += chunk;
      onData?.(chunk, stream);
      if (stdout.length + stderr.length > maxOutput) stop(failure('The command returned too much output.', 'output-limit'));
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.stdin.on('error', () => {});
    child.once('error', (error) => finish(error));
    child.once('close', (code) => finish(null, { code, stdout, stderr }));
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

const clean = (value, limit = 400) => String(value ?? '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, limit);
const tail = (value, lines = 6) => clean(String(value ?? '').trim().split('\n').slice(-lines).join('\n'), 1200);

function compareVersions(a, b) {
  const left = String(a).split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0);
  const right = String(b).split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** Filesystem helpers bound to one probe context. */
function files() {
  const stat = (target) => { try { return fs.statSync(target); } catch { return null; } };
  return {
    exists: (target) => Boolean(target && stat(target)),
    isSocket: (target) => Boolean(target && stat(target)?.isSocket()),
    isDirectory: (target) => Boolean(target && stat(target)?.isDirectory()),
    isExecutable(target) {
      if (!target || !stat(target)?.isFile()) return false;
      if (process.platform === 'win32') return true;
      try { fs.accessSync(target, fs.constants.X_OK); return true; } catch { return false; }
    },
    realpath: (target) => { try { return fs.realpathSync(target); } catch { return null; } },
    list: (target) => { try { return fs.readdirSync(target); } catch { return []; } },
    readJson(target) {
      const info = stat(target);
      if (!info?.isFile() || info.size > 256 * 1024) return null;
      try { return JSON.parse(fs.readFileSync(target, 'utf8')); } catch { return null; }
    },
    readText(target, limit = 256 * 1024) {
      const info = stat(target);
      if (!info?.isFile() || info.size > limit) return null;
      try { return fs.readFileSync(target, 'utf8'); } catch { return null; }
    },
  };
}

/**
 * A probe context. `isolated` (test mode) means only the given PATH and HOME are consulted: well-known system
 * locations such as /usr/local/bin or /Applications are skipped so a missing tool can be simulated without touching
 * the real installation.
 */
function makeContext({ platform = process.platform, env = process.env, home, isolated = false, run = execute, signal, settings = {}, fsx = files() }) {
  const windows = platform === 'win32';
  const homeDir = home || env.HOME || env.USERPROFILE || '';
  const extraPath = !isolated && platform === 'darwin' ? ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'] : [];
  const searchPath = [...new Set([...(env.PATH || env.Path || '').split(windows ? ';' : ':'), ...extraPath])].filter((entry) => entry && path.isAbsolute(entry));
  const commandEnv = { ...env, PATH: searchPath.join(windows ? ';' : ':'), HOME: homeDir };
  if (isolated) delete commandEnv.XDG_CONFIG_HOME;
  const extensions = windows ? ['.exe', '.cmd', '.bat', ''] : [''];
  const context = {
    platform, windows, home: homeDir, isolated, env, settings, signal, fsx, commandEnv, searchPath,
    which(name) {
      for (const directory of searchPath) {
        for (const extension of extensions) {
          const candidate = path.join(directory, name + extension);
          if (fsx.isExecutable(candidate)) return candidate;
        }
      }
      return null;
    },
    /** A system location consulted only outside isolated mode. */
    system: (...candidates) => (isolated ? [] : candidates.filter(Boolean)),
    run(file, args, options = {}) {
      return run(file, args, { env: { ...commandEnv, ...options.env }, cwd: options.cwd, timeout: options.timeout ?? 15000, signal, input: options.input });
    },
  };
  return context;
}

/** Wraps a command so a missing executable, timeout or permission problem becomes data rather than an exception. */
async function attempt(context, file, args, options) {
  try {
    const result = await context.run(file, args, options);
    return { ...result, ok: result.code === 0 };
  } catch (error) {
    if (error.code === 'cancelled') throw error;
    return { ok: false, code: null, stdout: '', stderr: '', error: error.code || 'error', message: error.message };
  }
}

function item(id, label, state, extra = {}) {
  return { id, label, state, required: true, ...extra };
}

function result(capability, title, items, extra = {}) {
  const blocking = items.find((entry) => entry.required && entry.state !== 'ready');
  return {
    capability, title,
    state: extra.state ?? (blocking ? blocking.state : 'ready'),
    summary: extra.summary ?? (blocking ? blocking.detail : extra.readySummary ?? `${title} is ready.`),
    remediation: extra.remediation ?? blocking?.remediation ?? null,
    version: extra.version ?? null,
    path: extra.path ?? null,
    provider: extra.provider ?? null,
    ...(extra.meta ? { meta: extra.meta } : {}),
    details: extra.details ?? [],
    items,
  };
}

// ---------------------------------------------------------------------------------------------------------- Flutter

function sdkLayout(context, root) {
  if (!root || !context.fsx.isDirectory(root)) return null;
  const wrapper = path.join(root, 'bin', context.windows ? 'flutter.bat' : 'flutter');
  if (!context.fsx.exists(wrapper) || !context.fsx.exists(path.join(root, 'packages', 'flutter_tools', 'pubspec.yaml'))) return null;
  if (!context.windows) return { root, file: wrapper, prefix: [] };
  // An initialized Windows SDK is invoked through Dart, avoiding cmd.exe argument parsing.
  const dart = path.join(root, 'bin', 'cache', 'dart-sdk', 'bin', 'dart.exe');
  const snapshot = path.join(root, 'bin', 'cache', 'flutter_tools.snapshot');
  return context.fsx.exists(dart) && context.fsx.exists(snapshot) ? { root, file: dart, prefix: [snapshot], wrapper } : { root, file: null, prefix: [], wrapper };
}

function flutterCandidates(context) {
  const { fsx, home } = context;
  const candidates = [];
  const add = (root, source) => {
    if (!root || candidates.some((entry) => entry.root === root)) return;
    candidates.push({ root, source });
  };
  if (context.settings.flutterSdk) add(context.settings.flutterSdk, 'selected');
  if (context.env.FLUTTER_ROOT) add(context.env.FLUTTER_ROOT, 'FLUTTER_ROOT');
  const onPath = context.which('flutter');
  if (onPath) add(path.dirname(path.dirname(fsx.realpath(onPath) || onPath)), 'PATH');
  const fvmDefault = path.join(home, 'fvm', 'default');
  if (fsx.exists(fvmDefault)) add(fsx.realpath(fvmDefault), 'FVM global');
  const common = [
    ...context.system(context.platform === 'darwin' && '/opt/homebrew/share/flutter', context.platform === 'darwin' && '/usr/local/share/flutter',
      context.platform === 'linux' && '/opt/flutter', context.platform === 'linux' && '/snap/flutter/common/flutter',
      context.windows && 'C:\\src\\flutter', context.windows && 'C:\\flutter'),
    path.join(home, 'development', 'flutter'), path.join(home, 'flutter'),
  ];
  for (const root of common) if (fsx.exists(root)) add(fsx.realpath(root) || root, 'common location');
  return { candidates, onPath };
}

function parseFlutterVersion(stdout) {
  const text = String(stdout);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    const payload = JSON.parse(text.slice(start, end + 1));
    const flutter = clean(payload.frameworkVersion || payload.flutterVersion, 64);
    return flutter ? { flutter, dart: clean(payload.dartSdkVersion, 64), channel: clean(payload.channel, 32), root: clean(payload.flutterRoot, 1024) } : null;
  } catch {
    return null;
  }
}

async function probeFlutter(context) {
  const { candidates, onPath } = flutterCandidates(context);
  const installRemediation = {
    why: 'Flutter builds, previews and runs every app you create in VibeForge. VibeForge uses your own installed SDK and never bundles one.',
    link: 'flutter-install',
    commands: context.platform === 'darwin' ? [{ text: 'brew install --cask flutter', description: 'Homebrew cask (optional; the official guide also offers a zip download)' }] : [],
    note: 'The SDK download is about 1–2 GB and needs a network connection. After installing, choose its folder below or re-check.',
    actions: [{ id: 'set-flutter-sdk', kind: 'set-sdk', label: 'Use an SDK folder…' }, { id: 'open-flutter-install', kind: 'url', label: 'Open the install guide', link: 'flutter-install' }],
  };
  const fvmVersions = context.fsx.list(path.join(context.home, 'fvm', 'versions'));
  const valid = candidates.map((candidate) => ({ ...candidate, layout: sdkLayout(context, candidate.root) }));
  const chosen = valid.find((candidate) => candidate.layout);
  const details = valid.map((candidate) => ({ label: `${candidate.source}`, value: `${candidate.root}${candidate.layout ? '' : ' (not a Flutter SDK)'}` }));
  if (!chosen) {
    if (valid.length || fvmVersions.length) {
      const detail = fvmVersions.length && !valid.length
        ? `FVM has Flutter ${fvmVersions.slice(0, 3).join(', ')} installed, but no global version is set.`
        : `A Flutter location was configured (${valid.map((entry) => entry.root).join(', ')}) but it does not contain a Flutter SDK.`;
      const remediation = {
        ...installRemediation,
        why: 'VibeForge found traces of Flutter but no usable SDK. Point VibeForge at the SDK root (the folder that contains bin/flutter).',
        commands: fvmVersions.length ? [{ text: `fvm global ${fvmVersions[0]}`, description: 'Make an FVM version the global default' }] : installRemediation.commands,
      };
      return result('flutter', 'Flutter SDK', [item('sdk', 'Flutter SDK', 'not-detected', { detail, remediation })], { details });
    }
    return result('flutter', 'Flutter SDK', [item('sdk', 'Flutter SDK', 'not-installed', {
      detail: 'No Flutter SDK was found on PATH, in FLUTTER_ROOT, FVM or common install locations.', remediation: installRemediation,
    })], { details });
  }
  const { layout, source } = chosen;
  if (!layout.file) {
    return result('flutter', 'Flutter SDK', [item('sdk', 'Flutter SDK', 'broken', {
      detail: 'This Windows Flutter SDK has not been initialized yet.', path: layout.root,
      remediation: { why: 'Flutter downloads its Dart SDK the first time it runs.', link: 'flutter-install', commands: [{ text: `"${layout.wrapper}" doctor`, description: 'Run once in a terminal to initialize the SDK' }], actions: [] },
    })], { details, path: layout.root });
  }
  const version = await attempt(context, layout.file, [...layout.prefix, '--suppress-analytics', '--version', '--machine'], {
    cwd: layout.root, timeout: 120000, env: { FLUTTER_ROOT: layout.root },
  });
  const parsed = version.ok ? parseFlutterVersion(version.stdout) : null;
  const items = [];
  if (!parsed) {
    const denied = version.error === 'EACCES' || /permission denied/i.test(version.stderr);
    items.push(item('sdk', 'Flutter SDK', denied ? 'permission-denied' : 'broken', {
      path: layout.root,
      detail: denied ? 'Your account cannot run the Flutter SDK at this location.'
        : `Flutter at ${layout.root} did not report its version${version.error === 'timeout' ? ' before the timeout' : ''}.${tail(version.stderr || version.message) ? `\n${tail(version.stderr || version.message)}` : ''}`,
      remediation: {
        why: 'A Flutter SDK that cannot report its version usually has an incomplete download or wrong file permissions.',
        link: 'flutter-install',
        commands: [{ text: `"${layout.wrapper ?? layout.file}" doctor -v`, description: 'Run in a terminal to see the full error' }],
        note: 'If the SDK is a Git checkout, `git status` inside it shows local damage. Re-installing is often fastest.',
        actions: [{ id: 'set-flutter-sdk', kind: 'set-sdk', label: 'Use a different SDK folder…' }],
      },
    }));
    return result('flutter', 'Flutter SDK', items, { details, path: layout.root });
  }
  const incompatible = compareVersions(parsed.flutter, minimumFlutter) < 0;
  items.push(item('sdk', 'Flutter SDK', incompatible ? 'incompatible' : 'ready', {
    version: parsed.flutter, path: layout.root,
    detail: incompatible ? `Flutter ${parsed.flutter} is older than ${minimumFlutter}, the minimum VibeForge supports.` : `Flutter ${parsed.flutter} (${parsed.channel || 'unknown channel'}) from ${source}.`,
    remediation: incompatible ? {
      why: `Code generated by the Flutter Builder relies on Material 3 defaults introduced in Flutter ${minimumFlutter}.`,
      link: 'flutter-update',
      commands: [{ text: 'flutter upgrade', description: 'Upgrade this SDK in a terminal (changes the SDK for every project using it)' }],
      note: 'If a project pins an older version with FVM, install a newer version beside it instead: fvm install stable.',
      actions: [{ id: 'set-flutter-sdk', kind: 'set-sdk', label: 'Use a different SDK folder…' }],
    } : null,
  }));
  const pathRoot = onPath ? path.dirname(path.dirname(context.fsx.realpath(onPath) || onPath)) : null;
  const shellPath = pathRoot && (context.fsx.realpath(pathRoot) || pathRoot) === (context.fsx.realpath(layout.root) || layout.root);
  items.push(item('path', 'Terminal PATH', shellPath ? 'ready' : 'not-detected', {
    required: false,
    detail: shellPath ? 'The flutter command on PATH is this SDK.' : onPath ? `The flutter command on PATH is a different SDK (${pathRoot}).` : 'The flutter command is not on PATH. VibeForge can still use this SDK, but terminals cannot.',
    remediation: shellPath ? null : {
      why: 'Terminal commands such as flutter run use the first flutter on PATH.',
      commands: context.windows ? [{ text: `setx PATH "%PATH%;${path.join(layout.root, 'bin')}"`, description: 'Add the SDK to your user PATH (new terminals only)' }]
        : [{ text: `export PATH="${path.join(layout.root, 'bin')}:$PATH"`, description: 'Add this line to ~/.zshrc or ~/.bashrc' }],
      note: 'VibeForge does not edit your shell profile.',
      actions: [],
    },
  }));
  return result('flutter', 'Flutter SDK', items, {
    version: parsed.flutter, path: layout.root,
    details: [{ label: 'Channel', value: parsed.channel || 'unknown' }, { label: 'Bundled Dart', value: parsed.dart || 'unknown' }, { label: 'Found via', value: source }, ...details],
  });
}

// ------------------------------------------------------------------------------------------------------------- Dart

async function probeDart(context, flutter) {
  if (!flutter || !['ready', 'incompatible'].includes(flutter.state) || !flutter.path) {
    return result('dart', 'Dart SDK', [item('dart', 'Dart SDK', 'missing-dependency', {
      detail: 'Dart comes with the Flutter SDK. Set up Flutter first.',
      remediation: { why: 'VibeForge uses the Dart SDK bundled inside Flutter so the versions always match.', link: 'flutter-install', commands: [], actions: [] },
    })]);
  }
  const dart = path.join(flutter.path, 'bin', 'cache', 'dart-sdk', 'bin', context.windows ? 'dart.exe' : 'dart');
  const items = [];
  if (!context.fsx.exists(dart)) {
    items.push(item('dart', 'Bundled Dart SDK', 'broken', {
      detail: 'The Flutter SDK has not downloaded its Dart SDK yet.',
      remediation: { why: 'Flutter downloads Dart on first use.', link: 'flutter-install', commands: [{ text: 'flutter precache', description: 'Download the Dart SDK and tools' }], note: 'Downloads roughly 300 MB.', actions: [{ id: 'flutter-doctor', kind: 'job', label: 'Run flutter doctor' }] },
    }));
    return result('dart', 'Dart SDK', items);
  }
  const output = await attempt(context, dart, ['--version'], { timeout: 20000 });
  const version = /Dart SDK version:\s*([\w.+-]+)/.exec(`${output.stdout}\n${output.stderr}`)?.[1];
  items.push(item('dart', 'Bundled Dart SDK', version ? 'ready' : 'broken', {
    version: version ?? null, path: dart,
    detail: version ? `Dart ${version} bundled with Flutter.` : `The bundled Dart SDK did not report its version.${tail(output.stderr || output.message) ? `\n${tail(output.stderr || output.message)}` : ''}`,
    remediation: version ? null : { why: 'A damaged Dart cache can be rebuilt by Flutter.', link: 'flutter-install', commands: [{ text: 'flutter precache --force', description: 'Re-download the cached tools' }], actions: [] },
  }));
  const standalone = context.which('dart');
  const standaloneReal = standalone && context.fsx.realpath(standalone);
  if (standalone && standaloneReal && !standaloneReal.startsWith(flutter.path)) {
    const other = await attempt(context, standalone, ['--version'], { timeout: 15000 });
    const otherVersion = /Dart SDK version:\s*([\w.+-]+)/.exec(`${other.stdout}\n${other.stderr}`)?.[1];
    items.push(item('standalone', 'Standalone Dart on PATH', 'ready', {
      required: false, version: otherVersion ?? null, path: standalone,
      detail: `A separate Dart${otherVersion ? ` ${otherVersion}` : ''} is first on PATH. VibeForge ignores it and uses Flutter's bundled Dart.`,
    }));
  }
  return result('dart', 'Dart SDK', items, { version: version ?? null, path: dart });
}

// ---------------------------------------------------------------------------------------------------------- Android

function flutterToolSettings(context) {
  const locations = [
    context.env.XDG_CONFIG_HOME && !context.isolated ? path.join(context.env.XDG_CONFIG_HOME, 'flutter', 'settings') : null,
    path.join(context.home, '.config', 'flutter', 'settings'),
    path.join(context.home, '.flutter_settings'),
    context.windows && context.env.APPDATA ? path.join(context.env.APPDATA, '.flutter_settings') : null,
  ].filter(Boolean);
  for (const location of locations) {
    const data = context.fsx.readJson(location);
    if (data && typeof data === 'object') return { ...data, location };
  }
  return {};
}

function newestVersioned(names, prefix) {
  return names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)).sort((a, b) => compareVersions(b, a))[0] ?? null;
}

async function javaVersion(context, home) {
  const java = path.join(home, 'bin', context.windows ? 'java.exe' : 'java');
  if (!context.fsx.exists(java)) return null;
  const output = await attempt(context, java, ['-version'], { timeout: 15000 });
  const match = /version "([^"]+)"/.exec(`${output.stderr}\n${output.stdout}`);
  if (!match) return null;
  const major = Number.parseInt(match[1].startsWith('1.') ? match[1].split('.')[1] : match[1], 10);
  return { version: match[1], major, java };
}

async function probeAndroid(context, flutter) {
  const toolSettings = flutterToolSettings(context);
  const { fsx, home } = context;
  const defaults = context.platform === 'darwin' ? [path.join(home, 'Library', 'Android', 'sdk')]
    : context.windows ? [context.env.LOCALAPPDATA && path.join(context.env.LOCALAPPDATA, 'Android', 'Sdk')] : [path.join(home, 'Android', 'Sdk')];
  const configured = [
    toolSettings['android-sdk'] && { root: toolSettings['android-sdk'], source: 'flutter config', known: true },
    context.env.ANDROID_HOME && { root: context.env.ANDROID_HOME, source: 'ANDROID_HOME', known: true },
    context.env.ANDROID_SDK_ROOT && { root: context.env.ANDROID_SDK_ROOT, source: 'ANDROID_SDK_ROOT', known: true },
    ...defaults.filter(Boolean).map((root) => ({ root, source: 'default location', known: true })),
    ...context.system(context.platform === 'darwin' && '/usr/local/share/android-commandlinetools', context.platform === 'darwin' && '/opt/homebrew/share/android-commandlinetools')
      .map((root) => ({ root, source: 'Homebrew', known: false })),
  ].filter(Boolean);
  const looksLikeSdk = (root) => fsx.isDirectory(root) && ['platform-tools', 'cmdline-tools', 'platforms', 'build-tools', 'emulator'].some((part) => fsx.isDirectory(path.join(root, part)));
  const sdk = configured.find((entry) => looksLikeSdk(entry.root));
  const studio = [
    ...context.system(context.platform === 'darwin' && '/Applications/Android Studio.app', context.windows && context.env.ProgramFiles && path.join(context.env.ProgramFiles, 'Android', 'Android Studio'), context.platform === 'linux' && '/opt/android-studio'),
    context.platform === 'darwin' ? path.join(home, 'Applications', 'Android Studio.app') : null,
  ].filter(Boolean).find((location) => fsx.exists(location));
  const details = configured.filter((entry) => fsx.exists(entry.root)).map((entry) => ({ label: entry.source, value: entry.root }));
  if (studio) details.push({ label: 'Android Studio', value: studio });
  const studioActions = [{ id: 'open-android-studio', kind: 'url', label: 'Download Android Studio', link: 'android-studio' }];
  if (!sdk) {
    const broken = configured.find((entry) => entry.known && entry.source !== 'default location' && !looksLikeSdk(entry.root));
    if (broken) {
      return result('android', 'Android toolchain', [item('sdk', 'Android SDK', 'not-detected', {
        detail: `${broken.source} points to ${broken.root}, which is not an Android SDK.`,
        remediation: { why: 'Flutter needs the Android SDK to build and run Android apps.', link: 'android-setup', commands: [{ text: 'flutter config --android-sdk "<path to your Android SDK>"', description: 'Point Flutter at the SDK folder' }], actions: studioActions },
      })], { details });
    }
    return result('android', 'Android toolchain', [item('sdk', 'Android SDK', studio ? 'missing-dependency' : 'not-installed', {
      detail: studio ? 'Android Studio is installed, but its Android SDK has not been set up yet.' : 'No Android SDK or Android Studio was found.',
      remediation: {
        why: 'Building and running Android apps needs the Android SDK, platform tools and an emulator or a USB device.',
        link: 'android-setup',
        commands: [],
        note: studio ? 'Open Android Studio, finish its setup wizard (it downloads the SDK, ~3–5 GB), then re-check.' : 'Android Studio installs the SDK, emulator and a JDK together (~1 GB download, 5–10 GB after setup).',
        actions: studioActions,
      },
    })], { details });
  }
  const root = sdk.root;
  const items = [item('sdk', 'Android SDK', sdk.known ? 'ready' : 'not-detected', {
    path: root,
    detail: sdk.known ? `Found via ${sdk.source}.` : `An Android SDK was found at ${root}, but Flutter is not configured to use it.`,
    remediation: sdk.known ? null : {
      why: 'Flutter only looks in ANDROID_HOME, its own config and the default SDK folder.',
      link: 'android-setup',
      commands: [{ text: `flutter config --android-sdk "${root}"`, description: 'Store this SDK in your Flutter configuration' }],
      note: 'This changes your global Flutter configuration (used by every terminal and editor).',
      actions: flutter?.state === 'ready' ? [{ id: 'flutter-config-android-sdk', kind: 'job', label: 'Configure Flutter to use this SDK', confirm: `Run "flutter config --android-sdk ${root}"? This updates your global Flutter settings.` }] : [],
    },
  })];
  const cmdline = fsx.list(path.join(root, 'cmdline-tools')).map((name) => path.join(root, 'cmdline-tools', name, 'bin', context.windows ? 'sdkmanager.bat' : 'sdkmanager')).find((file) => fsx.exists(file));
  items.push(item('cmdline-tools', 'Command-line tools', cmdline ? 'ready' : 'missing-dependency', {
    path: cmdline ?? null,
    detail: cmdline ? 'sdkmanager is installed.' : 'Android SDK Command-line Tools are missing; Flutter needs them to check licenses.',
    remediation: cmdline ? null : { why: 'flutter doctor and license acceptance use sdkmanager.', link: 'android-sdkmanager', commands: [], note: 'In Android Studio: Settings › Languages & Frameworks › Android SDK › SDK Tools › Android SDK Command-line Tools (latest).', actions: studioActions },
  }));
  const adb = path.join(root, 'platform-tools', context.windows ? 'adb.exe' : 'adb');
  let adbVersion = null;
  if (fsx.exists(adb)) adbVersion = /Android Debug Bridge version ([\d.]+)/.exec((await attempt(context, adb, ['version'], { timeout: 10000 })).stdout)?.[1] ?? null;
  const packages = (names) => cmdline ? [{ text: `"${cmdline}" --install ${names.map((name) => `"${name}"`).join(' ')}`, description: 'Install with sdkmanager (asks you to accept licenses)' }] : [];
  items.push(item('platform-tools', 'Platform tools (adb)', fsx.exists(adb) ? 'ready' : 'missing-dependency', {
    version: adbVersion, path: fsx.exists(adb) ? adb : null,
    detail: fsx.exists(adb) ? `adb ${adbVersion ?? '(version unknown)'}` : 'adb is missing, so devices and emulators cannot be reached.',
    remediation: fsx.exists(adb) ? null : { why: 'adb connects Flutter to Android devices and emulators.', link: 'android-sdkmanager', commands: packages(['platform-tools']), note: 'About 15 MB.', actions: cmdline ? [{ id: 'android-sdk-packages', kind: 'terminal', label: 'Install in Terminal' }] : studioActions },
  }));
  const platform = newestVersioned(fsx.list(path.join(root, 'platforms')), 'android-');
  const buildTools = fsx.list(path.join(root, 'build-tools')).sort((a, b) => compareVersions(b, a))[0] ?? null;
  items.push(item('platforms', 'SDK platform and build tools', platform && buildTools ? 'ready' : 'missing-dependency', {
    version: platform ? `android-${platform}${buildTools ? `, build-tools ${buildTools}` : ''}` : null,
    detail: platform && buildTools ? `Newest platform android-${platform}, build-tools ${buildTools}.` : 'No Android SDK platform or build-tools are installed.',
    remediation: platform && buildTools ? null : { why: 'Gradle compiles against an installed SDK platform.', link: 'android-sdkmanager', commands: [], note: 'Install the newest "Android SDK Platform" and "Build-Tools" in Android Studio › SDK Manager (~100 MB each).', actions: studioActions },
  }));
  // JDK: Flutter prefers its configured jdk-dir, then Android Studio's bundled runtime, then JAVA_HOME.
  const jdkCandidates = [
    toolSettings['jdk-dir'] && { home: toolSettings['jdk-dir'], source: 'flutter config' },
    studio && context.platform === 'darwin' && { home: path.join(studio, 'Contents', 'jbr', 'Contents', 'Home'), source: 'Android Studio' },
    studio && !context.windows && context.platform !== 'darwin' && { home: path.join(studio, 'jbr'), source: 'Android Studio' },
    studio && context.windows && { home: path.join(studio, 'jbr'), source: 'Android Studio' },
    context.env.JAVA_HOME && { home: context.env.JAVA_HOME, source: 'JAVA_HOME' },
  ].filter(Boolean);
  let jdk = null;
  for (const candidate of jdkCandidates) {
    const found = await javaVersion(context, candidate.home);
    if (found) { jdk = { ...found, ...candidate }; break; }
  }
  if (!jdk && context.platform === 'darwin' && !context.isolated && fsx.exists('/usr/libexec/java_home')) {
    // java_home never opens the "install Java" prompt that /usr/bin/java can trigger.
    const located = await attempt(context, '/usr/libexec/java_home', [], { timeout: 10000 });
    if (located.ok && located.stdout.trim()) jdk = await javaVersion(context, located.stdout.trim()).then((found) => found && { ...found, home: located.stdout.trim(), source: 'java_home' });
  }
  if (!jdk && context.platform !== 'darwin') {
    const java = context.platform !== 'darwin' && context.which('java');
    if (java) jdk = await javaVersion(context, path.dirname(path.dirname(fsx.realpath(java) || java))).then((found) => found && { ...found, home: path.dirname(path.dirname(java)), source: 'PATH' });
  }
  const jdkState = !jdk ? 'missing-dependency' : jdk.major < minimumJdk ? 'incompatible' : 'ready';
  items.push(item('jdk', 'Java (JDK)', jdkState, {
    version: jdk?.version ?? null, path: jdk?.home ?? null,
    detail: !jdk ? 'No JDK was found for Gradle.' : jdk.major < minimumJdk ? `JDK ${jdk.version} is older than JDK ${minimumJdk}, which Android Gradle Plugin 8 requires.` : `JDK ${jdk.version} via ${jdk.source}.`,
    remediation: jdkState === 'ready' ? null : {
      why: `Android builds run Gradle, which needs JDK ${minimumJdk} or newer.`, link: 'jdk',
      commands: [{ text: 'flutter config --jdk-dir "<path to JDK 17+ home>"', description: 'Point Flutter at a specific JDK' }],
      note: 'Android Studio includes a suitable JDK. A standalone Temurin JDK is about 200 MB.',
      actions: [{ id: 'open-jdk', kind: 'url', label: 'Get a JDK', link: 'jdk' }],
    },
  }));
  // Licenses: the same check flutter doctor performs, answering "no" to the review prompt.
  let licenseState = 'missing-dependency';
  let licenseDetail = 'License status needs the command-line tools and a JDK.';
  if (cmdline && jdk && jdk.major >= minimumJdk) {
    const check = await attempt(context, cmdline, ['--licenses'], { timeout: 60000, input: 'n\n', env: { JAVA_HOME: jdk.home } });
    const text = `${check.stdout}\n${check.stderr}`;
    const pending = /(\d+) of (\d+) SDK package licen[cs]es? not accepted/i.exec(text);
    if (/All SDK package licen[cs]es accepted/i.test(text)) { licenseState = 'ready'; licenseDetail = 'All SDK package licenses are accepted.'; }
    else if (pending) { licenseState = 'license'; licenseDetail = `${pending[1]} of ${pending[2]} SDK package licenses are not accepted.`; }
    else if (!fsx.exists(path.join(root, 'licenses', 'android-sdk-license'))) { licenseState = 'license'; licenseDetail = 'The Android SDK license has not been accepted.'; }
    else { licenseState = 'broken'; licenseDetail = `License status could not be read.${tail(text) ? `\n${tail(text, 3)}` : ''}`; }
  }
  items.push(item('licenses', 'SDK licenses', licenseState, {
    detail: licenseDetail,
    remediation: licenseState === 'ready' ? null : {
      why: 'Google requires you to read and accept the Android SDK licenses before Gradle may use the SDK.', link: 'android-setup',
      commands: [{ text: 'flutter doctor --android-licenses', description: 'Review each license and answer y to accept' }],
      note: 'You must read and accept the licenses yourself. VibeForge opens a terminal with the command; nothing is accepted automatically.',
      actions: licenseState === 'license' && flutter?.state === 'ready' ? [{ id: 'android-licenses', kind: 'terminal', label: 'Review licenses in Terminal' }] : [],
    },
  }));
  const emulator = path.join(root, 'emulator', context.windows ? 'emulator.exe' : 'emulator');
  let avds = [];
  if (fsx.exists(emulator)) {
    const listed = await attempt(context, emulator, ['-list-avds'], { timeout: 15000 });
    avds = listed.stdout.split('\n').map((line) => line.trim()).filter((line) => /^[\w. -]{1,128}$/.test(line) && !/^INFO|^WARNING/.test(line));
  }
  items.push(item('emulator', 'Emulator and virtual devices', !fsx.exists(emulator) ? 'missing-dependency' : avds.length ? 'ready' : 'not-installed', {
    required: false, path: fsx.exists(emulator) ? emulator : null, avds,
    detail: !fsx.exists(emulator) ? 'The Android Emulator is not installed. A USB device with debugging enabled works without it.'
      : avds.length ? `${avds.length} virtual device${avds.length === 1 ? '' : 's'}: ${avds.join(', ')}` : 'No Android virtual devices (AVDs) exist yet.',
    remediation: avds.length ? null : {
      why: 'An emulator lets you run Android apps without a phone.', link: 'android-avd',
      commands: fsx.exists(emulator) ? [] : packages(['emulator']),
      note: 'Create a virtual device in Android Studio › Device Manager. A system image is 1–2 GB.',
      actions: [{ id: 'open-avd-guide', kind: 'url', label: 'How to create a virtual device', link: 'android-avd' }],
    },
  }));
  return result('android', 'Android toolchain', items, { path: root, version: platform ? `android-${platform}` : null, details });
}

// -------------------------------------------------------------------------------------------------------------- iOS

async function probeIos(context) {
  if (context.platform !== 'darwin') {
    return result('ios', 'Xcode (iOS & macOS)', [], {
      state: 'not-required',
      summary: 'iOS and macOS apps can only be built on a Mac with Xcode. This computer can build Android, web and its own desktop platform.',
    });
  }
  const select = context.isolated ? context.which('xcode-select') : '/usr/bin/xcode-select';
  const xcodeApp = [...context.system('/Applications/Xcode.app'), path.join(context.home, 'Applications', 'Xcode.app')].find((entry) => context.fsx.exists(entry)) ?? null;
  const appStore = { id: 'open-xcode', kind: 'url', label: 'Get Xcode from the App Store', link: 'xcode' };
  const location = select ? await attempt(context, select, ['-p'], { timeout: 10000 }) : null;
  if (!location?.ok) {
    return result('ios', 'Xcode (iOS & macOS)', [item('xcode', 'Xcode', xcodeApp ? 'not-detected' : 'not-installed', {
      detail: xcodeApp ? 'Xcode is installed, but no developer directory is selected.' : 'Xcode and the Command Line Tools are not installed.',
      remediation: {
        why: 'Building for iPhone, iPad, the iOS Simulator or macOS needs Xcode.', link: 'ios-setup',
        commands: xcodeApp ? [{ text: 'sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer', description: 'Select Xcode (needs your password)' }]
          : [{ text: 'xcode-select --install', description: 'Install the Command Line Tools (macOS shows its own installer)' }],
        note: 'Xcode is about 8 GB from the App Store, plus iOS Simulator runtimes (~8 GB).',
        actions: xcodeApp ? [{ id: 'xcode-switch', kind: 'terminal', label: 'Select Xcode in Terminal' }] : [{ id: 'xcode-select-install', kind: 'job', label: 'Install Command Line Tools' }, appStore],
      },
    })]);
  }
  const developer = clean(location.stdout, 1024);
  if (/CommandLineTools/.test(developer)) {
    return result('ios', 'Xcode (iOS & macOS)', [item('xcode', 'Xcode', xcodeApp ? 'not-detected' : 'missing-dependency', {
      path: developer,
      detail: xcodeApp ? 'Xcode is installed, but the Command Line Tools are selected instead.' : 'Only the Command Line Tools are installed. iOS builds need the full Xcode app.',
      remediation: {
        why: 'Flutter needs full Xcode (not just the Command Line Tools) for iOS and macOS builds.', link: 'ios-setup',
        commands: xcodeApp ? [{ text: 'sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer', description: 'Select Xcode (needs your password)' }, { text: 'sudo xcodebuild -runFirstLaunch', description: 'Finish Xcode first-launch setup' }] : [],
        note: xcodeApp ? 'These commands need administrator rights; VibeForge opens them in Terminal for you to confirm.' : 'Xcode is about 8 GB.',
        actions: xcodeApp ? [{ id: 'xcode-switch', kind: 'terminal', label: 'Select Xcode in Terminal' }] : [appStore],
      },
    })], { path: developer });
  }
  const build = await attempt(context, context.isolated ? (context.which('xcodebuild') ?? 'xcodebuild') : '/usr/bin/xcodebuild', ['-version'], { timeout: 20000 });
  const text = `${build.stdout}\n${build.stderr}`;
  const version = /Xcode\s+([\d.]+)/.exec(build.stdout)?.[1] ?? null;
  const items = [];
  if (!build.ok || !version) {
    const license = /licen[cs]e/i.test(text);
    items.push(item('xcode', 'Xcode', license ? 'license' : 'broken', {
      path: developer,
      detail: license ? 'The Xcode license has not been accepted.' : `xcodebuild failed.${tail(text) ? `\n${tail(text, 3)}` : ''}`,
      remediation: {
        why: license ? 'Apple requires the Xcode license to be accepted before command-line builds.' : 'Xcode may need its first-launch components installed.', link: 'ios-setup',
        commands: license ? [{ text: 'sudo xcodebuild -license', description: 'Read and accept the license (needs your password)' }] : [{ text: 'sudo xcodebuild -runFirstLaunch', description: 'Install Xcode first-launch components' }],
        note: 'Needs administrator rights; VibeForge opens the command in Terminal so you confirm it yourself.',
        actions: [{ id: license ? 'xcode-license' : 'xcode-first-launch', kind: 'terminal', label: license ? 'Review license in Terminal' : 'Run first-launch setup in Terminal' }],
      },
    }));
    return result('ios', 'Xcode (iOS & macOS)', items, { path: developer });
  }
  items.push(item('xcode', 'Xcode', 'ready', { version, path: developer, detail: `Xcode ${version} at ${developer}.` }));
  const runtimes = await attempt(context, context.isolated ? (context.which('xcrun') ?? 'xcrun') : '/usr/bin/xcrun', ['simctl', 'list', 'runtimes', '--json'], { timeout: 20000 });
  let ios = [];
  try { ios = (JSON.parse(runtimes.stdout).runtimes ?? []).filter((runtime) => runtime?.platform === 'iOS' && runtime.isAvailable).map((runtime) => clean(runtime.name, 64)); } catch {}
  items.push(item('simulator', 'iOS Simulator runtime', ios.length ? 'ready' : 'missing-dependency', {
    required: false, detail: ios.length ? `Installed: ${ios.join(', ')}` : 'No iOS Simulator runtime is installed. A physical iPhone still works.',
    remediation: ios.length ? null : {
      why: 'The iOS Simulator needs a downloaded runtime.', link: 'ios-setup',
      commands: [{ text: 'xcodebuild -downloadPlatform iOS', description: 'Download the latest iOS Simulator runtime' }],
      note: 'Downloads about 8 GB and can take a long time. You can cancel it.',
      actions: [{ id: 'ios-download-platform', kind: 'job', label: 'Download iOS runtime', confirm: 'Download the iOS Simulator runtime (about 8 GB)?' }],
    },
  }));
  const pod = context.which('pod');
  const podVersion = pod ? /(\d+\.\d+(?:\.\d+)?)/.exec((await attempt(context, pod, ['--version'], { timeout: 30000, env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } })).stdout)?.[1] : null;
  const brew = context.which('brew');
  items.push(item('cocoapods', 'CocoaPods', podVersion ? 'ready' : pod ? 'broken' : 'missing-dependency', {
    required: false, version: podVersion ?? null, path: pod ?? null,
    detail: podVersion ? `CocoaPods ${podVersion}.` : pod ? 'CocoaPods is installed but did not report its version.' : 'CocoaPods is not installed. Plugins without Swift Package Manager support need it.',
    remediation: podVersion ? null : {
      why: 'Many Flutter plugins still ship their iOS code as CocoaPods.', link: 'cocoapods',
      commands: brew ? [{ text: 'brew install cocoapods', description: 'Install with Homebrew' }] : [{ text: 'sudo gem install cocoapods', description: 'Install with RubyGems (needs your password)' }],
      note: 'About 50 MB.',
      actions: brew ? [{ id: 'cocoapods-brew', kind: 'terminal', label: 'Install in Terminal' }] : [{ id: 'open-cocoapods', kind: 'url', label: 'CocoaPods guide', link: 'cocoapods' }],
    },
  }));
  return result('ios', 'Xcode (iOS & macOS)', items, { version, path: developer });
}

// ----------------------------------------------------------------------------------------------------------- Docker

/** The probe context seen through the Docker provider catalog's host interface (isolated mode skips system paths). */
function dockerHost(context) {
  return {
    platform: context.platform, env: context.env, home: context.home, isolated: context.isolated,
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    exists: (target) => context.fsx.exists(target), isSocket: (target) => Boolean(context.fsx.isSocket?.(target)),
    isExecutable: (target) => context.fsx.isExecutable(target), realpath: (target) => context.fsx.realpath(target),
    list: (target) => context.fsx.list(target), which: (name) => context.which(name),
  };
}

function dockerProviders(context) {
  const host = dockerHost(context);
  return (dockerProviderCatalog.order[context.platform] ?? []).flatMap((id) => {
    const found = dockerProviderCatalog.installation(id, host);
    return found.installed ? [{ id, label: dockerProviderCatalog.providerLabel(id), path: found.app ?? found.cli }] : [];
  });
}

async function probeDocker(context) {
  const providers = dockerProviders(context);
  const host = dockerHost(context);
  const cli = context.which('docker') ?? dockerProviderCatalog.dockerCliCandidates(host).find((entry) => context.fsx.isExecutable(entry)) ?? null;
  const details = providers.map((provider) => ({ label: provider.label, value: provider.path }));
  const installLinks = context.platform === 'darwin' ? ['orbstack', 'docker-desktop', 'colima', 'rancher', 'podman'] : context.windows ? ['docker-desktop', 'rancher', 'podman'] : ['docker-engine', 'podman', 'rancher'];
  const linkActions = installLinks.map((link) => ({ id: `open-${link}`, kind: 'url', label: officialLinks[link].label, link }));
  const memory = (context.platform === 'darwin' ? ['orbstack', 'docker-desktop', 'colima', 'podman'] : context.windows ? ['docker-desktop', 'rancher-desktop', 'podman'] : ['docker-engine', 'podman'])
    .map((id) => `${dockerProviderCatalog.providerLabel(id)}: ${dockerProviderCatalog.catalog[id].memory}`).join('\n');
  if (!cli) {
    const provider = providers[0];
    return result('docker', 'Docker', [item('cli', 'Docker CLI', provider ? 'not-detected' : 'not-installed', {
      detail: provider ? `${provider.label} is installed, but the docker command was not found.` : 'No Docker-compatible engine or docker command was found.',
      remediation: {
        why: 'The Docker Workbench, Compose stacks and local test databases use a Docker-compatible engine you already run. VibeForge never bundles a VM or daemon.',
        link: installLinks[0],
        commands: provider && ['colima', 'podman', 'docker-engine'].includes(provider.id) ? dockerProviderCatalog.cliGuidance(context.platform).commands : [],
        note: provider
          ? (['colima', 'podman', 'docker-engine'].includes(provider.id) ? `${provider.label} is installed; the Docker Workbench also needs the docker CLI. Then re-check.` : `Open ${provider.label} once; it installs its docker command. Then re-check.`)
          : `Docker engines need several GB of disk for images and volumes. Memory by option:\n${memory}`,
        // Colima, Podman and Docker Engine need the docker CLI to be useful here, so only app-based providers get Start.
        actions: provider && !['colima', 'podman', 'docker-engine'].includes(provider.id) && dockerProviderCatalog.startPlan(provider.id, host).kind === 'run' ? [{ id: 'docker-start', kind: 'job', label: `Start ${provider.label}`, provider: provider.id }, ...linkActions] : linkActions,
      },
    })], { details });
  }
  const version = await attempt(context, cli, ['version', '--format', '{{json .}}'], { timeout: 15000 });
  let payload = null;
  try { payload = JSON.parse(version.stdout.trim().split('\n')[0]); } catch {}
  const clientVersion = clean(payload?.Client?.Version, 32) || null;
  const serverVersion = clean(payload?.Server?.Version, 32) || null;
  const contexts = await attempt(context, cli, ['context', 'ls', '--format', '{{json .}}'], { timeout: 10000 });
  const rows = contexts.stdout.split('\n').map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  const current = rows.find((row) => row.Current === true) ?? null;
  const contextName = clean(current?.Name || payload?.Client?.Context, 128) || 'default';
  const endpoint = clean(current?.DockerEndpoint, 512);
  const remote = /^(ssh|tcp|https?):\/\//.test(endpoint);
  details.unshift({ label: 'Current context', value: `${contextName}${endpoint ? ` (${endpoint})` : ''}` }, { label: 'CLI', value: cli });
  const items = [item('cli', 'Docker CLI', clientVersion ? 'ready' : 'broken', { version: clientVersion, path: cli, detail: clientVersion ? `docker ${clientVersion}` : `The docker command did not report its version.${tail(version.stderr || version.message) ? `\n${tail(version.stderr || version.message, 3)}` : ''}` })];
  const error = `${version.stderr}`;
  const local = /^(unix|npipe):\/\//.test(endpoint);
  const detectedKind = local ? dockerProviderCatalog.detectProvider(endpoint, (target) => (context.isolated && !target.startsWith(context.home) ? target : context.fsx.realpath(target) ?? target), context.platform, providers.map((entry) => entry.id)) : null;
  const provider = providers.find((entry) => entry.id === detectedKind)
    ?? (local && detectedKind !== 'unknown' ? { id: detectedKind, label: dockerProviderCatalog.providerLabel(detectedKind), path: null } : null)
    ?? (local ? providers[0] : null);
  const target = provider && local ? dockerProviderCatalog.endpointTraits(provider.id, endpoint) : {};
  const plan = provider ? dockerProviderCatalog.startPlan(provider.id, host, target) : null;
  let engineState = 'ready';
  let engineDetail = `Engine ${serverVersion} on context ${contextName}.`;
  if (!serverVersion) {
    if (/permission denied|access is denied/i.test(error)) { engineState = 'permission-denied'; engineDetail = `Your account cannot access the Docker engine for context ${contextName}.`; }
    else if (remote) { engineState = 'offline'; engineDetail = `The remote Docker context ${contextName} (${endpoint}) is unreachable.`; }
    else if (/cannot connect|is the docker daemon running|connection refused|no such file|error during connect|daemon/i.test(error) || version.error === 'timeout' || clientVersion) { engineState = 'not-running'; engineDetail = `The Docker engine for context ${contextName} is not running.`; }
    else { engineState = 'broken'; engineDetail = `Docker could not reach its engine.${tail(error) ? `\n${tail(error, 3)}` : ''}`; }
  }
  const startable = plan?.kind === 'run';
  const manualCommands = plan?.kind === 'manual' ? plan.commands : [];
  items.push(item('engine', 'Docker engine', engineState, {
    version: serverVersion, detail: engineDetail,
    remediation: engineState === 'ready' ? null : engineState === 'permission-denied' ? {
      why: 'The engine socket only accepts members of the docker group (Linux) or the account that started it.', link: 'docker-linux-postinstall',
      commands: context.platform === 'linux' ? [{ text: 'sudo usermod -aG docker "$USER"', description: 'Add yourself to the docker group, then sign out and in' }] : [],
      note: 'Granting docker group membership is equivalent to root access on Linux. Decide deliberately.', actions: [],
    } : engineState === 'offline' ? {
      why: 'The selected context points at another machine.', link: 'docker-engine',
      commands: [{ text: 'docker context use default', description: 'Switch your terminal to the local engine (VibeForge never changes it silently)' }], actions: [],
    } : {
      why: 'Docker commands need a running engine.', link: provider?.id === 'orbstack' ? 'orbstack' : provider?.id === 'colima' ? 'colima' : provider?.id === 'podman' ? 'podman' : provider?.id === 'rancher-desktop' ? 'rancher' : context.platform === 'linux' ? 'docker-engine' : 'docker-desktop',
      commands: startable ? [{ text: plan.label, description: `Start ${provider.label}` }] : manualCommands.map(({ text, description }) => ({ text, description })),
      note: startable ? `Starting ${provider.label} uses memory while it runs; stop it from its own menu when finished.` : plan?.reason,
      actions: startable ? [{ id: 'docker-start', kind: 'job', label: `Start ${provider.label}`, provider: provider.id }]
        : provider?.id === 'docker-engine' && target.mode !== 'rootless' ? [{ id: 'docker-linux-start', kind: 'terminal', label: 'Start in Terminal' }] : linkActions,
    },
  }));
  if (serverVersion) {
    const compose = await attempt(context, cli, ['compose', 'version', '--short'], { timeout: 10000 });
    const composeVersion = compose.ok ? clean(compose.stdout, 32) : null;
    items.push(item('compose', 'Docker Compose', composeVersion ? 'ready' : 'missing-dependency', {
      required: false, version: composeVersion, detail: composeVersion ? `Compose ${composeVersion}` : 'The docker compose plugin is not available.',
      remediation: composeVersion ? null : { why: 'Compose stacks need the compose plugin.', link: 'docker-engine', commands: [], actions: linkActions },
    }));
  }
  return result('docker', 'Docker', items, { version: serverVersion ?? clientVersion, path: cli, details, provider: provider?.id ?? null, meta: { target } });
}

// ------------------------------------------------------------------------------------------- Git, Node, Chrome

async function probeGit(context) {
  const git = context.which('git');
  const link = { id: 'open-git', kind: 'url', label: 'Git downloads', link: 'git' };
  if (!git) {
    return result('git', 'Git', [item('git', 'Git', 'not-installed', {
      detail: 'Git was not found on PATH.',
      remediation: { why: 'Source control, diffs and the safe discard flow use Git.', link: 'git', commands: context.platform === 'darwin' ? [{ text: 'xcode-select --install', description: 'Apple Command Line Tools include Git' }] : [], actions: context.platform === 'darwin' ? [{ id: 'xcode-select-install', kind: 'job', label: 'Install Command Line Tools' }, link] : [link] },
    })]);
  }
  // On macOS /usr/bin/git is a shim that pops up an installer when the Command Line Tools are missing.
  if (context.platform === 'darwin' && git === '/usr/bin/git' && !context.isolated) {
    const tools = await attempt(context, '/usr/bin/xcode-select', ['-p'], { timeout: 10000 });
    if (!tools.ok) {
      return result('git', 'Git', [item('git', 'Git', 'missing-dependency', {
        path: git, detail: 'macOS provides git through the Command Line Tools, which are not installed.',
        remediation: { why: 'Source control, diffs and the safe discard flow use Git.', link: 'git', commands: [{ text: 'xcode-select --install', description: 'macOS shows its own installer (~1 GB)' }], actions: [{ id: 'xcode-select-install', kind: 'job', label: 'Install Command Line Tools' }] },
      })]);
    }
  }
  const output = await attempt(context, git, ['--version'], { timeout: 10000 });
  const version = /git version ([\w.]+)/.exec(output.stdout)?.[1] ?? null;
  return result('git', 'Git', [item('git', 'Git', version ? 'ready' : 'broken', {
    version, path: git, detail: version ? `git ${version}` : `git did not report its version.${tail(output.stderr) ? `\n${tail(output.stderr, 3)}` : ''}`,
    remediation: version ? null : { why: 'Source control uses Git.', link: 'git', commands: [], actions: [link] },
  })], { version, path: git });
}

async function probeNode(context) {
  const node = context.which('node');
  const pnpm = context.which('pnpm');
  const nodeVersion = node ? clean((await attempt(context, node, ['--version'], { timeout: 10000 })).stdout, 32).replace(/^v/, '') || null : null;
  const pnpmVersion = pnpm ? clean((await attempt(context, pnpm, ['--version'], { timeout: 15000 })).stdout, 32) || null : null;
  const items = [
    item('node', 'Node.js', nodeVersion ? 'ready' : node ? 'broken' : 'not-installed', {
      version: nodeVersion, path: node, detail: nodeVersion ? `Node.js ${nodeVersion}` : 'Node.js is not on the PATH available to VibeForge. Flutter projects do not need it.',
      remediation: nodeVersion ? null : { why: 'Only JavaScript and TypeScript projects need Node.js.', link: 'node', commands: [], note: 'If you installed Node with nvm, it is only on PATH inside your shell, not for desktop apps.', actions: [{ id: 'open-node', kind: 'url', label: 'Node.js downloads', link: 'node' }] },
    }),
    item('pnpm', 'pnpm', pnpmVersion ? 'ready' : 'not-installed', {
      required: false, version: pnpmVersion, path: pnpm, detail: pnpmVersion ? `pnpm ${pnpmVersion}` : 'pnpm is not on PATH.',
      remediation: pnpmVersion ? null : { why: 'pnpm installs packages for pnpm-based JavaScript projects.', link: 'pnpm', commands: [{ text: 'corepack enable pnpm', description: 'Enable pnpm through Node.js corepack' }], actions: [] },
    }),
  ];
  return result('node', 'Node.js', items, { version: nodeVersion, path: node });
}

async function probeChrome(context) {
  const candidates = [
    context.env.CHROME_EXECUTABLE,
    ...context.system(context.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      context.windows && context.env.ProgramFiles && path.join(context.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    context.platform === 'darwin' && path.join(context.home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    context.platform === 'linux' && (context.which('google-chrome') || context.which('chromium') || context.which('chromium-browser')),
  ].filter(Boolean);
  const chrome = candidates.find((entry) => context.fsx.exists(entry)) ?? null;
  let version = null;
  if (chrome && context.platform === 'darwin') {
    const plist = context.fsx.readText(path.join(chrome, '..', '..', 'Info.plist'));
    version = plist && /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
  }
  return result('chrome', 'Chrome (web debugging)', [item('chrome', 'Google Chrome', chrome ? 'ready' : 'not-installed', {
    version: version ?? null, path: chrome,
    detail: chrome ? `Chrome${version ? ` ${version}` : ''} for flutter run -d chrome.` : 'Chrome was not found. VibeForge’s built-in web preview works without it; only flutter run -d chrome needs it.',
    remediation: chrome ? null : { why: 'flutter run -d chrome debugs web apps in Chrome.', link: 'flutter-web', commands: [{ text: 'export CHROME_EXECUTABLE="/path/to/chromium"', description: 'Use another Chromium-based browser' }], actions: [{ id: 'open-chrome', kind: 'url', label: 'Get Chrome', link: 'chrome' }] },
  })], { version: version ?? null, path: chrome });
}

// -------------------------------------------------------------------------------------------------- flutter doctor

const doctorCapability = [
  [/^Flutter\b/i, 'flutter'], [/Android toolchain/i, 'android'], [/Android Studio/i, 'android'], [/^Xcode/i, 'ios'],
  [/^Chrome/i, 'chrome'], [/Visual Studio/i, 'desktop'], [/Linux toolchain/i, 'desktop'], [/Network resources/i, 'network'],
  [/Connected device/i, 'devices'], [/VS Code|IntelliJ/i, 'editor'],
];

/** Parse `flutter doctor -v` into categories with actionable issues. */
function parseDoctor(output) {
  const sections = [];
  let current = null;
  let last = null;
  for (const line of clean(output, maxOutput).split('\n')) {
    // Global verbose mode prefixes every line with a timing column such as "[ +12 ms] ".
    const raw = line.replace(/^\[\s*(?:\+\s*\d+\s*ms)?\s*\] /, '');
    const header = /^\[(✓|√|!|✗|X|☠|-)\]\s+(.+?)(?:\s+\[[\d.,]+\s*m?s\])?\s*$/.exec(raw);
    if (header) {
      const status = header[1] === '✓' || header[1] === '√' ? 'ok' : header[1] === '!' || header[1] === '-' ? 'partial' : 'missing';
      const title = header[2].trim();
      const capability = doctorCapability.find(([pattern]) => pattern.test(title))?.[1] ?? 'other';
      current = { title, status, capability, info: [], issues: [] };
      sections.push(current);
      last = null;
      continue;
    }
    if (!current) continue;
    const issue = /^\s+(✗|X|!)\s+(.+)$/.exec(raw);
    if (issue) {
      last = { severity: issue[1] === '!' ? 'warning' : 'error', text: issue[2].trim() };
      current.issues.push(last);
      continue;
    }
    const bullet = /^\s+•\s+(.+)$/.exec(raw);
    if (bullet) { current.info.push(bullet[1].trim()); last = null; continue; }
    if (/^\s{4,}\S/.test(raw) && last) last.text += `\n${raw.trim()}`;
    if (/^\S/.test(raw)) current = null;
  }
  for (const section of sections) {
    for (const issue of section.issues) Object.assign(issue, classifyIssue(section, issue.text));
    section.state = section.status === 'ok' ? 'ready'
      : section.capability === 'network' ? 'offline'
        : section.issues.find((issue) => issue.severity === 'error')?.state ?? section.issues[0]?.state ?? (section.status === 'missing' ? 'not-installed' : 'missing-dependency');
  }
  const summary = /Doctor found issues in (\d+) categor/i.exec(output);
  return { sections, issueCount: summary ? Number(summary[1]) : sections.filter((section) => section.status !== 'ok').length, noIssues: /No issues found!/i.test(output) };
}

function classifyIssue(section, text) {
  if (/licen[cs]es? not accepted|license status unknown|android-licenses/i.test(text)) return { state: 'license', action: 'android-licenses' };
  if (/Unable to locate Android SDK/i.test(text)) return { state: 'not-installed', link: 'android-studio' };
  if (/cmdline-tools component is missing/i.test(text)) return { state: 'missing-dependency', link: 'android-sdkmanager' };
  if (/CocoaPods not installed|CocoaPods installed but not working/i.test(text)) return { state: 'missing-dependency', action: 'cocoapods-brew', link: 'cocoapods' };
  if (/Xcode installation is incomplete|Xcode not installed/i.test(text)) return { state: 'not-installed', link: 'xcode' };
  if (/Xcode license/i.test(text)) return { state: 'license', action: 'xcode-license' };
  if (/requires Xcode|Flutter requires|version .* (is )?(too old|not supported)|out of date/i.test(text)) return { state: 'incompatible' };
  if (/Cannot find Chrome/i.test(text)) return { state: 'not-installed', link: 'chrome' };
  if (/HTTP host .* is not reachable|network|connection/i.test(text) && section.capability === 'network') return { state: 'offline' };
  if (/permission/i.test(text)) return { state: 'permission-denied' };
  if (/not installed|not found|Unable to find/i.test(text)) return { state: 'not-installed' };
  return { state: section.capability === 'flutter' && section.status === 'partial' ? 'ready' : 'missing-dependency' };
}

const probes = { flutter: probeFlutter, dart: probeDart, android: probeAndroid, ios: probeIos, docker: probeDocker, git: probeGit, node: probeNode, chrome: probeChrome };
const capabilities = Object.keys(probes);

module.exports = {
  capabilities, states, officialLinks, minimumFlutter, minimumJdk, execute, makeContext, probes, parseDoctor,
  parseFlutterVersion, compareVersions, sdkLayout, flutterToolSettings, clean, tail, dockerHost,
};
