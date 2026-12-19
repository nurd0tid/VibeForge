const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');
const { environmentDefines } = require('./flutter-environments.cjs');

const partition = 'vibeforge-flutter-preview';
const maximumLogLines = 180;
const maximumLine = 16_384;
// VibeForge's own settings stay out of programs started in a project, as src/lib/child-env.ts does on the server.
const ownVariable = /^(VIBEFORGE_|NOCODB_|NEXT_|__NEXT|TURBOPACK|ELECTRON_|NODE_PATH$|NODE_ENV$|PORT$|HOSTNAME$)/i;
const projectEnvironment = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !ownVariable.test(name))), ...extra });
const runtimeArgs = ['--suppress-analytics', 'run', '--machine', '-d', 'web-server', '--web-hostname=127.0.0.1', '--web-port=0', '--no-pub', '--no-web-resources-cdn'];

function localRuntimeUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && !url.username && !url.password
      ? url : null;
  } catch {
    return null;
  }
}

async function verifyProject(input) {
  if (typeof input !== 'string' || input.length > 4096 || !path.isAbsolute(input)) throw new Error('Open a local Flutter project folder first.');
  const canonical = await fs.realpath(input).catch(() => null);
  if (!canonical) throw new Error('The project folder is unavailable.');
  const isFile = async (relative) => {
    const target = await fs.realpath(path.join(canonical, relative)).catch(() => null);
    if (!target || !target.startsWith(canonical + path.sep)) return false;
    return (await fs.stat(target).catch(() => null))?.isFile() === true;
  };
  if (!await isFile('pubspec.yaml')) throw new Error('The project folder has no Flutter pubspec.yaml.');
  if (!await isFile(path.join('web', 'index.html'))) throw new Error('The project has no web/index.html. Add Flutter web platform support before running the preview.');
  if (!await isFile(path.join('.dart_tool', 'package_config.json'))) throw new Error('Run flutter pub get in this project before starting the preview.');
  return canonical;
}

/** A .dart file of the project to run instead of lib/main.dart, as a path relative to the project. */
async function verifyEntry(root, entry) {
  if (entry === undefined) return undefined;
  if (typeof entry !== 'string' || entry.length > 1024 || !entry.endsWith('.dart') || path.isAbsolute(entry)) throw new Error('A preview starts from a .dart file of the project.');
  const target = await fs.realpath(path.join(root, entry)).catch(() => null);
  if (!target || !target.startsWith(root + path.sep) || !target.endsWith('.dart') || !(await fs.stat(target)).isFile()) throw new Error('The preview file is not in the project.');
  return path.relative(root, target);
}

/** Plugins of the project that run on phones or computers but have no web implementation. */
async function pluginsWithoutWeb(root) {
  try {
    const { plugins = {}, dependencyGraph = [] } = JSON.parse(await fs.readFile(path.join(root, '.flutter-plugins-dependencies'), 'utf8'));
    const names = (platform) => (Array.isArray(plugins[platform]) ? plugins[platform] : []).map((plugin) => String(plugin?.name));
    const web = new Set(names('web'));
    const native = new Set(['android', 'ios', 'macos', 'windows', 'linux'].flatMap(names));
    const missing = new Set();
    for (const name of native) {
      if (web.has(name)) continue;
      // A platform package such as video_player_android belongs to video_player, which can have a web package too.
      const owners = dependencyGraph.filter((entry) => entry?.name !== name && entry?.dependencies?.includes(name));
      if (!owners.length) { missing.add(name); continue; }
      for (const owner of owners) if (!web.has(owner.name) && !owner.dependencies.some((dependency) => web.has(dependency))) missing.add(String(owner.name));
    }
    return [...missing].sort().slice(0, 50);
  } catch { return []; }
}

function stopProcessTree(child, force) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const killer = spawn(path.join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true, stdio: 'ignore',
    });
    killer.on('error', () => child.kill());
    killer.unref();
    return;
  }
  try { process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM'); }
  catch (error) { if (error.code !== 'ESRCH') child.kill(force ? 'SIGKILL' : 'SIGTERM'); }
}

function makeFlutterWebPreview({ resolveSdk, launch = spawn, probe = fetch, startupTimeout = 150_000 } = {}) {
  let run;
  let current = { state: 'idle', logs: [] };

  function snapshot() {
    return { ...current, logs: current.logs.slice() };
  }

  function addLog(value) {
    const clean = stripVTControlCharacters(value).trimEnd();
    for (const line of clean.split('\n')) {
      if (!line.trim()) continue;
      current.logs.push(line.slice(0, 1200));
      if (current.logs.length > maximumLogLines) current.logs.shift();
    }
  }

  function finish(session, state, message) {
    if (run !== session) return;
    session.controller.abort();
    clearTimeout(session.startTimer);
    clearTimeout(session.forceTimer);
    current = { ...current, state, url: undefined, message };
    run = undefined;
    session.resolveFinished();
  }

  function terminate(session, state, message, immediate = false) {
    if (session.stopping && !immediate) return session.finished;
    session.stopping = { state, message };
    session.controller.abort();
    clearTimeout(session.startTimer);
    current = { ...current, state: 'stopping', url: undefined, message };
    if (!session.child) {
      finish(session, state, message);
    } else if (immediate) {
      stopProcessTree(session.child, true);
      finish(session, state, message);
    } else {
      stopProcessTree(session.child, false);
      session.forceTimer = setTimeout(() => {
        stopProcessTree(session.child, true);
        finish(session, state, message);
      }, 1500);
      session.forceTimer.unref();
    }
    return session.finished;
  }

  async function checkReady(session, address) {
    if (session.checking || session.stopping || run !== session) return;
    const url = localRuntimeUrl(address);
    if (!url) {
      void terminate(session, 'failed', 'Flutter reported a preview address outside the supported local HTTP runtime.');
      return;
    }
    session.checking = true;
    try {
      const reply = await probe(url.href, { redirect: 'error', signal: AbortSignal.any([session.controller.signal, AbortSignal.timeout(10_000)]) });
      await reply.body?.cancel().catch(() => {});
      if (!reply.ok) throw new Error('Preview returned an HTTP error.');
      if (run !== session || session.stopping) return;
      clearTimeout(session.startTimer);
      current = { ...current, state: 'ready', message: undefined, url: url.href };
    } catch {
      if (run === session && !session.stopping) void terminate(session, 'failed', 'The owned Flutter server could not serve its preview page.');
    }
  }

  function handleLine(session, line, machine) {
    if (run !== session || session.stopping) return;
    if (machine) {
      let events;
      try { events = JSON.parse(line); } catch {}
      if (Array.isArray(events)) {
        for (const event of events) {
          if (event?.event === 'app.webLaunchUrl' && typeof event.params?.url === 'string') void checkReady(session, event.params.url);
          if (event?.event === 'app.log' && typeof event.params?.log === 'string') addLog(event.params.log);
        }
        return;
      }
    }
    addLog(line);
  }

  function collect(stream, callback) {
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop().slice(-maximumLine);
      for (const line of lines) callback(line.slice(0, maximumLine));
    });
    stream.once('end', () => { if (pending) callback(pending); });
  }

  async function launchRun(session, input, requestedEntry) {
    try {
      const projectPath = await verifyProject(input);
      if (run !== session) return;
      current.projectPath = projectPath;
      const entry = await verifyEntry(projectPath, requestedEntry);
      current.entry = entry;
      current.pluginsWithoutWeb = await pluginsWithoutWeb(projectPath);
      if (run !== session) return;
      const sdk = await resolveSdk(projectPath);
      if (run !== session) return;
      if (!sdk?.executable || !path.isAbsolute(sdk.executable) || !Array.isArray(sdk.prefix)) throw new Error('Choose an installed Flutter SDK in Flutter Devices.');
      // Private environment values of a Builder app; the generated Dart has the others.
      const defines = await environmentDefines(projectPath, { privateOnly: true });
      if (run !== session) return;
      const environment = projectEnvironment({ FLUTTER_ROOT: sdk.root });
      delete environment.FLUTTER_ALREADY_LOCKED;
      delete environment.FLUTTER_TOOL_ARGS;
      delete environment.DART_VM_OPTIONS;
      const child = launch(sdk.executable, [...sdk.prefix, ...runtimeArgs, ...(entry ? [`--target=${entry}`] : []), ...(defines ? [`--dart-define-from-file=${defines.file}`] : [])], {
        cwd: projectPath, env: environment, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
      session.child = child;
      collect(child.stdout, (line) => handleLine(session, line, true));
      collect(child.stderr, (line) => handleLine(session, line, false));
      child.once('error', () => finish(session, 'failed', 'Flutter could not be started. Check the installed SDK in Flutter Devices.'));
      child.once('close', (code) => {
        if (run !== session) return;
        if (session.stopping) finish(session, session.stopping.state, session.stopping.message);
        else {
          if (code !== 0) stopProcessTree(child, true);
          finish(session, code === 0 && current.state === 'ready' ? 'stopped' : 'failed',
            code === 0 && current.state === 'ready' ? 'Flutter preview stopped.' : 'Flutter exited before the preview could continue. Check the preview output.');
        }
      });
    } catch (error) {
      finish(session, 'failed', error instanceof Error ? error.message : 'The Flutter preview could not be started.');
    }
  }

  return {
    ownsUrl(candidate) {
      const actual = localRuntimeUrl(candidate);
      return Boolean(current.state === 'ready' && actual && actual.origin === new URL(current.url).origin);
    },
    dispose() {
      return run ? terminate(run, 'stopped', 'Flutter preview stopped.', true) : Promise.resolve();
    },
    async handle(request) {
      if (request?.action === 'status') return { data: snapshot() };
      if (request?.action === 'stop') {
        if (run) await terminate(run, 'stopped', 'Flutter preview stopped.');
        return { data: snapshot() };
      }
      if (request?.action !== 'start') return { error: 'This Flutter preview action is unsupported.' };
      if (run) return { error: 'Stop the current Flutter preview before starting another one.' };
      const session = { controller: new AbortController() };
      session.finished = new Promise((resolve) => { session.resolveFinished = resolve; });
      run = session;
      current = { state: 'starting', message: 'Starting the Flutter Web runtime…', logs: [] };
      session.startTimer = setTimeout(() => {
        void terminate(session, 'failed', 'Flutter did not start a local web server before the timeout. Check the preview output.');
      }, startupTimeout);
      session.startTimer.unref();
      void launchRun(session, request.projectPath, request.entry);
      return { data: snapshot() };
    },
  };
}

module.exports = { makeFlutterWebPreview, partition, projectEnvironment, stopProcessTree };
