const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const maxOutput = 1024 * 1024;
const maxSettings = 128 * 1024;
const maxTargets = 250;
// How long to wait for the started Android device to be listed.
const defaultEmulatorWaitMs = 240000;
const operationId = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const emulatorId = /^[\w. -]{1,128}$/;
const windows = process.platform === 'win32';
// `flutter create` rules: a Dart package name that is not a reserved word, and a reverse-domain organization.
const packageName = /^[a-z][a-z0-9_]{0,63}$/;
const reservedNames = new Set(['abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'function', 'get', 'hide', 'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'on', 'operator', 'part', 'required', 'rethrow', 'return', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef', 'var', 'void', 'while', 'with', 'yield', 'flutter', 'flutter_test', 'test']);
const organization = /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/;
const createPlatforms = ['android', 'ios', 'web', 'macos', 'windows', 'linux'];

function directory(value) {
  if (typeof value !== 'string' || value.length > 4096 || !path.isAbsolute(value) || value.includes('\0')) return null;
  try {
    const canonical = fs.realpathSync(value);
    return fs.statSync(canonical).isDirectory() ? canonical : null;
  } catch {
    return null;
  }
}

function file(value, executable = false) {
  try {
    const canonical = fs.realpathSync(value);
    fs.accessSync(canonical, executable && !windows ? fs.constants.X_OK : fs.constants.R_OK);
    return fs.statSync(canonical).isFile() ? canonical : null;
  } catch {
    return null;
  }
}

function within(root, target) {
  const relative = path.relative(root, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function inspectSdk(candidate, source) {
  const root = directory(candidate);
  if (!root) return null;
  const wrapper = file(path.join(root, 'bin', windows ? 'flutter.bat' : 'flutter'), true);
  if (!wrapper || !within(root, wrapper) || !fs.existsSync(path.join(root, 'packages', 'flutter_tools', 'pubspec.yaml'))) return null;
  if (!windows) return { root, source, executable: wrapper, prefix: [] };
  // An initialized Windows SDK can be invoked via Dart without passing paths to cmd.exe.
  const dart = file(path.join(root, 'bin', 'cache', 'dart-sdk', 'bin', 'dart.exe'), true);
  const snapshot = file(path.join(root, 'bin', 'cache', 'flutter_tools.snapshot'));
  const packages = path.join(root, 'packages', 'flutter_tools', '.dart_tool', 'package_config.json');
  return dart && snapshot && within(root, dart) && within(root, snapshot)
    ? { root, source, executable: dart, prefix: [`--packages=${packages}`, snapshot] }
    : null;
}

function fvmSdk(projectRoot) {
  const fvmLink = path.join(projectRoot, '.fvm', 'flutter_sdk');
  const markers = [fvmLink, path.join(projectRoot, '.fvmrc'), path.join(projectRoot, '.fvm', 'fvm_config.json')];
  if (!markers.some((marker) => {
    try { return Boolean(fs.lstatSync(marker)); } catch { return false; }
  })) return undefined;
  const resolved = directory(fvmLink);
  const configuredCache = directory(process.env.FVM_CACHE_PATH);
  const trustedRoots = [
    configuredCache,
    configuredCache && directory(path.join(configuredCache, 'versions')),
    directory(path.join(os.homedir(), 'fvm', 'versions')),
    directory(path.join(os.homedir(), '.fvm', 'versions')),
  ].filter(Boolean);
  // A repository may contain a symlink or an executable. Only use installed cache entries from outside it.
  if (!resolved || within(projectRoot, resolved) || !trustedRoots.some((root) => resolved !== root && within(root, resolved))) return null;
  return inspectSdk(resolved, 'fvm');
}

function detectSdk(projectRoot, settings) {
  const projectSdk = projectRoot && settings.projects[projectRoot];
  if (projectSdk) return { sdk: inspectSdk(projectSdk, 'project'), unavailable: 'project' };
  const managed = projectRoot ? fvmSdk(projectRoot) : undefined;
  if (managed !== undefined) return { sdk: managed, unavailable: 'fvm' };
  if (settings.defaultSdk) return { sdk: inspectSdk(settings.defaultSdk, 'selected'), unavailable: 'selected' };

  const installed = process.env.FLUTTER_ROOT ? [process.env.FLUTTER_ROOT] : [];
  const shellPaths = (process.env.PATH || '').split(path.delimiter);
  if (process.platform === 'darwin') shellPaths.push('/opt/homebrew/bin', '/usr/local/bin');
  for (const current of shellPaths) {
    if (!path.isAbsolute(current)) continue;
    const resolved = file(path.join(current, windows ? 'flutter.bat' : 'flutter'), true);
    if (resolved) installed.push(path.dirname(path.dirname(resolved)));
  }
  if (process.platform === 'darwin') installed.push('/opt/homebrew/share/flutter', '/usr/local/share/flutter');
  if (process.platform === 'linux') installed.push('/opt/flutter', '/usr/local/share/flutter');
  installed.push(path.join(os.homedir(), 'development', 'flutter'), path.join(os.homedir(), 'flutter'));
  for (const current of installed) {
    const sdk = inspectSdk(current, 'automatic');
    if (sdk && (!projectRoot || !within(projectRoot, sdk.root))) return { sdk };
  }
  return { sdk: null, unavailable: 'automatic' };
}

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function execute(executable, args, { cwd, env, signal, timeout, rpc }) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let lineBuffer = '';
    let answer;
    let stopped = false;
    let reported = false;
    let force;

    function terminate(signalName) {
      if (!child.pid) return;
      try {
        if (windows || rpc?.method === 'emulator.launch') child.kill(signalName);
        else process.kill(-child.pid, signalName);
      } catch (error) {
        if (error.code !== 'ESRCH') child.kill(signalName);
      }
    }

    function abort(error) {
      if (stopped) return;
      stopped = true;
      terminate('SIGTERM');
      force = setTimeout(() => {
        terminate('SIGKILL');
        child.stdout.destroy();
        child.stderr.destroy();
        finish(error);
      }, 400);
      child.once('close', () => finish(error));
    }

    function finish(error, result) {
      if (reported) return;
      reported = true;
      clearTimeout(timer);
      clearTimeout(force);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(result);
    }

    const onAbort = () => abort(signal.reason ?? failure('Flutter operation cancelled.', 'cancelled'));
    const timer = setTimeout(() => abort(failure('The tool did not respond before the timeout.', 'timeout')), timeout);
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (stopped) return;
      stdout += chunk;
      if (stdout.length > maxOutput) return abort(failure('Flutter returned too much output.', 'output-limit'));
      if (!rpc || answer) return;
      const rows = (lineBuffer + chunk).split('\n');
      lineBuffer = rows.pop();
      for (const row of rows) {
        let entries;
        try { entries = JSON.parse(row); } catch { continue; }
        answer = Array.isArray(entries) ? entries.find((item) => item?.id === 'workbench') : undefined;
        if (answer) {
          child.stdin.end('[{"id":"close","method":"daemon.shutdown"}]\n');
          break;
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      if (stopped) return;
      stderr += chunk;
      if (stderr.length > maxOutput) abort(failure('Flutter returned too much output.', 'output-limit'));
    });
    child.once('error', (error) => finish(error));
    child.once('close', (code) => {
      if (stopped) return;
      if (rpc && !answer) return finish(failure('The Flutter daemon did not return a response.', 'daemon'));
      if (answer?.error) return finish(failure('Flutter could not complete the emulator operation.', 'daemon'));
      finish(null, { stdout, stderr, code, result: answer?.result });
    });
    if (rpc) child.stdin.write(JSON.stringify([{ id: 'workbench', ...rpc }]) + '\n');
    else child.stdin.end();
  });
}

/**
 * Starts a program that must outlive this app and the Flutter daemon: its own process group, no pipes, not waited for.
 * `failure()` gives the reason once it has ended, so an early exit is reported instead of waited out.
 */
function startDetached(executable, args, env) {
  let reason = null;
  const child = spawn(executable, args, { env, detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  child.once('error', (error) => { reason = `The Android emulator could not be started (${error.code || 'error'}).`; });
  child.once('exit', (code, signalName) => {
    reason = `The Android emulator ended right after starting (${signalName ? `signal ${signalName}` : `exit code ${code}`}). Check the virtual device in Android Studio.`;
  });
  child.unref();
  return { failure: () => reason };
}

function text(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 256) : '';
}

function readPayload(value) {
  try { return JSON.parse(value); } catch { throw failure('Flutter returned unreadable machine output.', 'output'); }
}

function readVersion(value) {
  const payload = readPayload(value);
  const flutter = text(payload?.frameworkVersion || payload?.flutterVersion);
  if (!flutter) throw failure('Flutter did not report an SDK version.', 'version');
  return { flutter, dart: text(payload.dartSdkVersion), channel: text(payload.channel) };
}

function deviceRows(payload) {
  if (!Array.isArray(payload)) throw failure('Flutter returned an invalid device list.', 'output');
  if (payload.length > maxTargets) throw failure('Flutter reported too many connected targets to display.', 'output-limit');
  return payload.flatMap((device) => {
    if (!device || !text(device.id) || !text(device.name)) return [];
    const capabilities = device.capabilities ?? {};
    return [{
      id: text(device.id), name: text(device.name), platform: text(device.targetPlatform), sdk: text(device.sdk),
      emulator: device.emulator === true, supported: device.isSupported === true,
      hotReload: capabilities.hotReload === true, hotRestart: capabilities.hotRestart === true,
    }];
  });
}

function androidRows(payload) {
  if (!Array.isArray(payload)) throw failure('Flutter returned an invalid emulator list.', 'output');
  if (payload.length > maxTargets) throw failure('Flutter reported too many virtual devices to display.', 'output-limit');
  return payload.flatMap((target) => (
    target?.platformType === 'android' && typeof target.id === 'string' && emulatorId.test(target.id) && text(target.name)
      ? [{ id: target.id, name: text(target.name), platform: 'android', runtime: '', state: '' }] : []
  ));
}

function iosRows(payload) {
  if (!payload?.devices || typeof payload.devices !== 'object') throw failure('Xcode returned an invalid simulator list.', 'output');
  const targets = Object.entries(payload.devices).filter(([runtime]) => runtime.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-'))
    .flatMap(([runtime, targets]) => (Array.isArray(targets) ? targets : []).flatMap((target) => (
      target?.isAvailable === true && typeof target.udid === 'string' && operationId.test(target.udid) && text(target.name)
        ? [{ id: target.udid, name: text(target.name), platform: 'ios', runtime: runtime.split('.').at(-1).replaceAll('-', ' '), state: text(target.state) }]
        : []
    )));
  if (targets.length > maxTargets) throw failure('Xcode reported too many virtual devices to display.', 'output-limit');
  return targets;
}

function makeFlutterDevices({ getUserData, chooseDirectory, invoke = execute, platform = process.platform, emulatorWaitMs = defaultEmulatorWaitMs, environment = process.env, startProgram = startDetached }) {
  let pending;

  function settingsPath() {
    return path.join(getUserData(), 'flutter-devices.json');
  }

  function readSettings() {
    const filePath = settingsPath();
    const metadata = fs.lstatSync(filePath, { throwIfNoEntry: false });
    if (!metadata) return { version: 1, projects: {} };
    if (!metadata.isFile() || metadata.size > maxSettings) throw new Error('Flutter settings are unreadable.');
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (data?.version !== 1 || !data.projects || Array.isArray(data.projects) || typeof data.projects !== 'object') {
      throw new Error('Flutter settings use an unsupported format.');
    }
    return data;
  }

  function saveSettings(settings) {
    const filePath = settingsPath();
    const staging = filePath + '.' + randomUUID() + '.tmp';
    const data = JSON.stringify(settings) + '\n';
    if (Buffer.byteLength(data) > maxSettings) throw new Error('Too many Flutter SDK selections are saved.');
    try {
      fs.writeFileSync(staging, data, { flag: 'wx', mode: 0o600 });
      fs.renameSync(staging, filePath);
    } finally {
      fs.rmSync(staging, { force: true });
    }
  }

  function command(sdk, args, signal, timeout = 18000, rpc) {
    const env = { ...process.env, FLUTTER_ROOT: sdk.root };
    delete env.FLUTTER_ALREADY_LOCKED;
    delete env.FLUTTER_TOOL_ARGS;
    delete env.DART_VM_OPTIONS;
    const additions = platform === 'darwin' ? ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin'] : [];
    env.PATH = [...(process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute), ...additions].join(path.delimiter);
    return invoke(sdk.executable, [...sdk.prefix, '--suppress-analytics', ...args], {
      cwd: sdk.root, env, signal, timeout, rpc,
    });
  }

  async function successful(result) {
    const { stdout, code } = await result;
    if (code !== 0) throw failure('The tool command failed. Open Flutter Doctor for diagnostic details.', 'command');
    return stdout;
  }

  function devices(sdk, signal) {
    return successful(command(sdk, ['devices', '--machine', '--device-timeout=3'], signal)).then(readPayload).then(deviceRows);
  }

  function emulators(sdk, signal) {
    return command(sdk, ['daemon'], signal, 15000, { method: 'emulator.getEmulators' })
      .then(({ result }) => androidRows(result));
  }

  async function runningAvd(sdk, id, signal) {
    const { result } = await command(sdk, ['daemon'], signal, 12000, {
      method: 'device.discoverDevices', params: { timeoutInMilliseconds: 4000 },
    });
    if (!Array.isArray(result)) throw failure('Flutter returned an invalid connected-device list.', 'output');
    return result.some((device) => device?.emulatorId === id && device.emulator === true);
  }

  // The SDK's emulator program, found the way Flutter finds the Android SDK: environment, Flutter's own setting, usual folders.
  async function androidEmulator(sdk, signal) {
    const roots = [environment.ANDROID_HOME, environment.ANDROID_SDK_ROOT];
    try {
      const configured = readPayload(await successful(command(sdk, ['config', '--machine'], signal, 8000)))['android-sdk'];
      roots.push(configured);
    } catch (error) {
      signal.throwIfAborted();
    }
    const home = os.homedir();
    if (platform === 'darwin') roots.push(path.join(home, 'Library', 'Android', 'sdk'));
    else if (platform === 'win32') roots.push(path.join(environment.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Android', 'Sdk'));
    else roots.push(path.join(home, 'Android', 'Sdk'));
    const name = platform === 'win32' ? 'emulator.exe' : 'emulator';
    for (const root of roots) {
      if (typeof root !== 'string' || !path.isAbsolute(root) || root.includes('\0')) continue;
      const program = path.join(root, 'emulator', name);
      try {
        if (fs.statSync(program).isFile()) return { program, root };
      } catch { /* try the next folder */ }
    }
    throw new Error('The Android emulator program was not found. Install the Android SDK emulator or set ANDROID_HOME.');
  }

  function simulators(signal) {
    if (platform !== 'darwin') return Promise.resolve([]);
    return successful(invoke('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '--json'], { signal, timeout: 9000 }))
      .then(readPayload).then(iosRows);
  }

  async function optional(read, signal, label) {
    try {
      return { rows: await read() };
    } catch (error) {
      signal.throwIfAborted();
      const warning = error.code === 'output-limit' ? error.message
        : error.code === 'timeout' ? `${label} timed out.` : `${label} could not be read.`;
      return { rows: [], warning };
    }
  }

  async function run(request, signal) {
    const projectRoot = directory(request.projectRoot);
    const isProject = Boolean(projectRoot && file(path.join(projectRoot, 'pubspec.yaml')));
    const current = readSettings();
    if (request.action === 'choose-sdk' || request.action === 'reset-sdk') {
      if (request.scope !== 'project' && request.scope !== 'default') throw new Error('Choose an SDK scope.');
      if (request.scope === 'project' && !isProject) throw new Error('Open a project with a pubspec.yaml first.');
      if (request.action === 'choose-sdk') {
        const selected = await chooseDirectory();
        signal.throwIfAborted();
        if (!selected) return { changed: false };
        const sdk = inspectSdk(selected, 'selected');
        if (!sdk) throw new Error('Choose the root of an installed Flutter SDK. On Windows, initialize it with flutter doctor first.');
        await successful(command(sdk, ['--version', '--machine'], signal)).then(readVersion);
        if (request.scope === 'project') current.projects[projectRoot] = sdk.root;
        else current.defaultSdk = sdk.root;
      } else if (request.scope === 'project') delete current.projects[projectRoot];
      else delete current.defaultSdk;
      saveSettings(current);
      return { changed: true };
    }

    const { sdk, unavailable } = detectSdk(projectRoot, current);
    if (request.action === 'create-project') {
      const name = String(request.name ?? '');
      const org = String(request.org ?? '');
      const targets = Array.isArray(request.platforms) ? [...new Set(request.platforms)] : [];
      if (!packageName.test(name) || reservedNames.has(name)) throw new Error('Use a project name of lowercase letters, digits and underscores that starts with a letter and is not a Dart keyword.');
      if (!organization.test(org) || org.length > 128) throw new Error('Use a reverse-domain organization such as com.example.');
      if (!targets.length || targets.some((target) => !createPlatforms.includes(target))) throw new Error('Choose at least one platform.');
      if (!sdk) throw new Error('Choose an installed Flutter SDK before creating a project.');
      const parent = await chooseDirectory();
      signal.throwIfAborted();
      if (!parent) return { path: null };
      const parentRoot = directory(parent);
      if (!parentRoot) throw new Error('The chosen folder is unavailable.');
      const target = path.join(parentRoot, name);
      if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error(`${name} already exists in the chosen folder. Choose another name or folder.`);
      const { stdout, stderr, code } = await command(sdk, ['create', '--org', org, '--platforms', targets.join(','), '--project-name', name, target], signal, 120000);
      if (code !== 0 || !file(path.join(target, 'pubspec.yaml'))) {
        const detail = [stdout, stderr].filter(Boolean).join('\n').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim().split('\n').slice(-4).join('\n');
        throw new Error(`flutter create failed.${detail ? `\n${detail}` : ''}`);
      }
      // Marks the project as made by VibeForge, so generating may add its text font to pubspec.yaml; a developer's own project is not edited that way.
      fs.mkdirSync(path.join(target, '.vibeforge'), { recursive: true });
      fs.writeFileSync(path.join(target, '.vibeforge', 'created-by-builder'), 'The Builder created this project.\n');
      return { path: target };
    }
    if (request.action === 'discover') {
      const project = isProject ? path.basename(projectRoot) : '';
      const ios = await optional(() => simulators(signal), signal, 'iOS Simulator inventory');
      if (!sdk) return {
        sdk: null, unavailable, project, host: platform, devices: [], emulators: ios.rows,
        warnings: ios.warning ? [ios.warning] : [],
      };
      const version = await successful(command(sdk, ['--version', '--machine'], signal)).then(readVersion);
      const attached = await optional(() => devices(sdk, signal), signal, 'Flutter device discovery');
      const android = await optional(() => emulators(sdk, signal), signal, 'Android emulator inventory');
      return {
        sdk: { ...version, root: sdk.root, source: sdk.source }, project, host: platform, devices: attached.rows,
        emulators: [...android.rows, ...ios.rows], warnings: [attached.warning, android.warning, ios.warning].filter(Boolean),
      };
    }

    if (request.action === 'doctor') {
      if (!sdk) throw new Error('Choose an installed Flutter SDK before running diagnostics.');
      const { stdout, stderr, code } = await command(sdk, ['doctor', '-v'], signal, 30000);
      const output = [stdout, stderr].filter(Boolean).join('\n').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim();
      if (!output) throw new Error('Flutter Doctor returned no diagnostic output.');
      return { output, code };
    }

    if (request.platform === 'ios') {
      if (platform !== 'darwin' || !operationId.test(request.target)) throw new Error('Select an available iOS Simulator.');
      const target = (await simulators(signal)).find(({ id }) => id === request.target);
      if (!target) throw new Error('This simulator is no longer available.');
      if (target.state === 'Booted') return { name: target.name };
      if (target.state === 'Shutdown') {
        await successful(invoke('/usr/bin/xcrun', ['simctl', 'boot', target.id], { signal, timeout: 20000 }));
      }
      await successful(invoke('/usr/bin/xcrun', ['simctl', 'bootstatus', target.id], { signal, timeout: 105000 }));
      await successful(invoke('/usr/bin/open', ['-a', 'Simulator'], { signal, timeout: 10000 }));
      return { name: target.name };
    }

    if (!sdk || request.platform !== 'android' || !emulatorId.test(request.target) || request.target.startsWith('-')) {
      throw new Error('Select an available Android AVD and Flutter SDK.');
    }
    const target = (await emulators(sdk, signal)).find(({ id }) => id === request.target);
    if (!target) throw new Error('This Android AVD is no longer available.');
    // A first start takes minutes on a busy computer and can outlast Flutter's own answer. Only the wait for an answer ends
    // then, never the device, so a timeout is not a failure: the device is looked for until the wait is over.
    const patient = async (work, otherwise) => {
      try { return await work; } catch (error) {
        if (signal.aborted || error.code !== 'timeout') throw error;
        return otherwise;
      }
    };
    if (await patient(runningAvd(sdk, target.id, signal), false)) return { name: target.name };
    // The emulator is started here, detached, and not through the Flutter daemon: the daemon ends with this request, and a
    // device that is a child of it with piped output ended with it.
    const { program, root } = await androidEmulator(sdk, signal);
    const started = startProgram(program, ['-avd', target.id], { ...environment, ANDROID_HOME: root, ANDROID_SDK_ROOT: root });
    for (const end = Date.now() + emulatorWaitMs; Date.now() < end;) {
      // Daemon device rows include the originating AVD ID, unlike the CLI's connected-device table.
      if (await patient(runningAvd(sdk, target.id, signal), false)) return { name: target.name };
      const reason = started.failure();
      if (reason) throw new Error(reason);
      await wait(1500, undefined, { signal });
    }
    return { name: target.name, starting: true };
  }

  async function handle(request) {
    if (!request || typeof request.id !== 'string' || !operationId.test(request.id)) return { error: 'Invalid Flutter workbench request.' };
    if (request.action === 'cancel') {
      if (pending?.id === request.id) pending.controller.abort(failure('Flutter operation cancelled.', 'cancelled'));
      return { data: null };
    }
    if (!['discover', 'doctor', 'choose-sdk', 'reset-sdk', 'start-emulator', 'create-project'].includes(request.action)) {
      return { error: 'Unknown Flutter workbench operation.' };
    }
    if (request.action === 'start-emulator' && typeof request.target !== 'string') return { error: 'Select an emulator.' };
    if (pending?.controller.signal.aborted) await pending.done;
    if (pending) return { error: 'Flutter is running another operation. Wait for it to finish or cancel it.' };
    const controller = new AbortController();
    let complete;
    const done = new Promise((resolve) => { complete = resolve; });
    pending = { id: request.id, controller, done };
    const deadline = setTimeout(() => controller.abort(failure('The Flutter operation timed out.', 'timeout')), request.action === 'start-emulator' ? emulatorWaitMs + 90000 : 140000);
    try {
      return { data: await run(request, controller.signal) };
    } catch (error) {
      if (controller.signal.aborted) return { error: controller.signal.reason.message };
      if (error.code === 'ENOENT') return { error: 'A required Flutter or platform tool is missing. Check Flutter Doctor.' };
      const message = error instanceof Error && !error.syscall && !(error instanceof SyntaxError)
        ? error.message
        : 'The Flutter workbench could not complete this operation.';
      return { error: message };
    } finally {
      clearTimeout(deadline);
      pending = undefined;
      complete();
    }
  }

  function resolveSdk(projectPath) {
    const projectRoot = directory(projectPath);
    if (!projectRoot || !file(path.join(projectRoot, 'pubspec.yaml'))) {
      throw new Error('Open a Flutter project with a pubspec.yaml.');
    }
    const { sdk } = detectSdk(projectRoot, readSettings());
    if (!sdk) throw new Error('Choose an installed SDK in Flutter Devices for this project.');
    return sdk;
  }

  return { handle, resolveSdk };
}

module.exports = { makeFlutterDevices };
