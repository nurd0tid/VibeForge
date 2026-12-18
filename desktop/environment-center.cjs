// Track F — Setup / Environment Center request handler.
// Probes run only when the renderer asks (never at app start), are cached until an explicit re-check, and can be
// cancelled. Remediation actions come from a fixed catalog: the renderer sends an action id, never a command line.
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: spawnProcess } = require('node:child_process');
const dockerProviders = require('./docker-inventory.cjs');
const { capabilities, execute, makeContext, officialLinks, parseDoctor, parseFlutterVersion, probes, sdkLayout, clean, dockerHost } = require('./environment-probes.cjs');

const requestId = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const probeTimeout = 180000;
const maxLines = 4000;
const maxSettings = 128 * 1024;

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/**
 * Test mode: VF_SETUP_PATH_OVERRIDE (and optionally VF_SETUP_HOME_OVERRIDE) replace PATH and HOME for every probe,
 * and well-known system locations are skipped. This simulates a machine without a tool without touching the real
 * installation. Only this module reads these variables.
 */
function isolationFrom(env) {
  if (!env.VF_SETUP_PATH_OVERRIDE) return null;
  const home = env.VF_SETUP_HOME_OVERRIDE && path.isAbsolute(env.VF_SETUP_HOME_OVERRIDE) ? env.VF_SETUP_HOME_OVERRIDE : fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-setup-home-'));
  return {
    home,
    env: { PATH: env.VF_SETUP_PATH_OVERRIDE, HOME: home, TMPDIR: env.TMPDIR || os.tmpdir(), LANG: 'en_US.UTF-8', USER: env.USER || '', SystemRoot: env.SystemRoot },
  };
}

function makeEnvironmentCenter({ getUserData, openExternal, platform = process.platform, env = process.env, run = execute, now = Date.now }) {
  const isolation = isolationFrom(env);
  const cache = new Map();
  const inflight = new Map();
  const jobs = new Map();

  const settingsPath = () => path.join(getUserData(), 'flutter-devices.json');
  function readSettings() {
    const file = settingsPath();
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) return { version: 1, projects: {} };
    if (!info.isFile() || info.size > maxSettings) throw new Error('Flutter settings are unreadable.');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data?.version !== 1 || !data.projects || typeof data.projects !== 'object' || Array.isArray(data.projects)) throw new Error('Flutter settings use an unsupported format.');
    return data;
  }
  function saveSettings(data) {
    // Same file and format as the Flutter Devices workbench, so the Builder, preview and devices use the same SDK.
    const file = settingsPath();
    const staging = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(staging, JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(staging, file);
    } finally {
      fs.rmSync(staging, { force: true });
    }
  }

  function context(signal) {
    let flutterSdk;
    try { flutterSdk = readSettings().defaultSdk; } catch {}
    return makeContext({
      platform, run, signal, isolated: Boolean(isolation),
      env: isolation ? isolation.env : env, home: isolation ? isolation.home : undefined,
      settings: { flutterSdk },
    });
  }

  function invalidate(keys) {
    for (const key of keys) cache.delete(key);
  }

  async function probe(capability, refresh, id) {
    // A check already in flight (for example a Flutter re-check that Dart depends on) is joined, never bypassed.
    // Internal waiters (Dart waiting on Flutter) hold a token no cancel request can remove.
    const token = id ?? Symbol('internal');
    const running = inflight.get(capability);
    if (running) {
      running.requests.add(token);
      return running.promise;
    }
    if (!refresh && cache.has(capability)) return cache.get(capability);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), probeTimeout);
    const started = now();
    const promise = (async () => {
      const dependency = capability === 'dart' || capability === 'android' ? await probe('flutter', false) : undefined;
      const outcome = await probes[capability](context(controller.signal), dependency);
      return { ...outcome, checkedAt: new Date(now()).toISOString(), durationMs: now() - started, host: platform, isolated: Boolean(isolation) };
    })();
    const entry = { promise, controller, requests: new Set([token]) };
    inflight.set(capability, entry);
    try {
      const outcome = await promise;
      cache.set(capability, outcome);
      return outcome;
    } catch (error) {
      if (controller.signal.aborted) throw Object.assign(new Error('The check was cancelled.'), { code: 'cancelled' });
      throw error;
    } finally {
      clearTimeout(timer);
      if (inflight.get(capability) === entry) inflight.delete(capability);
    }
  }

  // A check is aborted only when every request waiting on it was cancelled. A view that unmounts and remounts
  // (cancelling one request and sending another) then starts a fresh check instead of joining an aborted one.
  function cancel(id) {
    for (const [capability, entry] of inflight) {
      if (!entry.requests.delete(id) || entry.requests.size) continue;
      entry.controller.abort();
      inflight.delete(capability);
    }
  }

  async function flutterLayout(ctx) {
    const flutter = await probe('flutter', false);
    if (!['ready', 'incompatible'].includes(flutter.state) || !flutter.path) throw new Error('Set up the Flutter SDK first.');
    const layout = sdkLayout(ctx, flutter.path);
    if (!layout?.file) throw new Error('The Flutter SDK is not usable yet.');
    return layout;
  }

  function cachedItem(capability, id) {
    return cache.get(capability)?.items.find((entry) => entry.id === id) ?? null;
  }

  // --------------------------------------------------------------------------------------------------- jobs
  const jobCatalog = {
    async 'flutter-doctor'(ctx, stream) {
      const layout = await flutterLayout(ctx);
      const { code, stdout, stderr } = await stream(layout.file, [...layout.prefix, 'doctor', '-v', '--suppress-analytics'], { cwd: layout.root, timeout: 240000, env: { FLUTTER_ROOT: layout.root } });
      // Global flags before `doctor` would turn -v into global verbose logging, so they follow the command.
      const output = `${stdout}\n${stderr}`;
      return { invalidates: [], code, result: { ...parseDoctor(output), exitCode: code } };
    },
    async 'flutter-config-android-sdk'(ctx, stream) {
      const layout = await flutterLayout(ctx);
      const sdk = cachedItem('android', 'sdk');
      if (!sdk?.path || sdk.state !== 'not-detected') throw new Error('Re-check Android first; Flutter is already configured or no SDK was found.');
      const { code } = await stream(layout.file, [...layout.prefix, '--suppress-analytics', 'config', '--android-sdk', sdk.path], { cwd: layout.root, timeout: 120000, env: { FLUTTER_ROOT: layout.root } });
      return { invalidates: ['android'], code };
    },
    async 'xcode-select-install'(ctx, stream) {
      if (platform !== 'darwin') throw new Error('The Command Line Tools installer is only available on macOS.');
      const tool = ctx.isolated ? ctx.which('xcode-select') : '/usr/bin/xcode-select';
      if (!tool) throw new Error('xcode-select is not available.');
      const { code, stderr } = await stream(tool, ['--install'], { timeout: 60000 });
      // macOS shows its own installer window; an "already installed" answer is not a failure.
      return { invalidates: ['ios', 'git'], code: /already installed/i.test(stderr) ? 0 : code };
    },
    async 'ios-download-platform'(ctx, stream) {
      if (platform !== 'darwin') throw new Error('iOS runtimes can only be installed on macOS.');
      const tool = ctx.isolated ? ctx.which('xcodebuild') : '/usr/bin/xcodebuild';
      if (!tool) throw new Error('xcodebuild is not available.');
      const { code } = await stream(tool, ['-downloadPlatform', 'iOS'], { timeout: 3 * 60 * 60 * 1000 });
      return { invalidates: ['ios'], code };
    },
    async 'docker-start'(ctx, stream, log, signal) {
      const docker = cache.get('docker');
      const provider = docker?.provider;
      const cli = docker?.path;
      // The same provider-specific plan the Docker Workbench uses: an app launch, `colima start`, `podman machine start`,
      // `systemctl --user …`. A plan that needs root is never run here; the probe shows it as a command instead.
      const plan = provider ? dockerProviders.startPlan(provider, dockerHost(ctx), docker?.meta?.target ?? {}) : null;
      if (!plan || plan.kind !== 'run') throw new Error(plan?.reason ?? 'Start your Docker engine from its own application, then re-check.');
      if (plan.detached) {
        if (platform === 'win32') {
          const launched = await stream(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/c', 'start', dockerProviders.providerLabel(provider), plan.file, ...plan.args], { timeout: 30000 });
          if (launched.code !== 0) return { invalidates: ['docker'], code: launched.code };
        } else {
          log(`$ ${plan.label}`);
          const child = spawnProcess(plan.file, plan.args, { env: ctx.commandEnv, detached: true, stdio: 'ignore' });
          child.on('error', (error) => log(`Could not run ${plan.label}: ${error.message}`));
          child.unref();
        }
      } else {
        const started = await stream(plan.file, plan.args, { timeout: plan.timeoutMs, env: plan.pathDirs ? { PATH: [...plan.pathDirs, ctx.commandEnv.PATH].join(path.delimiter) } : undefined });
        if (started.code !== 0) return { invalidates: ['docker'], code: started.code };
      }
      if (!cli) return { invalidates: ['docker'], code: 0 };
      const label = dockerProviders.providerLabel(provider);
      log(`Waiting for the ${label} engine to answer…`);
      const attempts = Math.ceil(Math.min(plan.timeoutMs ?? 180000, 300000) / 2000);
      for (let attempt = 0; attempt < attempts; attempt++) {
        const check = await run(cli, ['version', '--format', '{{.Server.Version}}'], { env: ctx.commandEnv, timeout: 8000, signal }).catch((error) => {
          if (error.code === 'cancelled') throw error;
          return { code: 1, stdout: '' };
        });
        if (check.code === 0 && check.stdout.trim()) {
          log(`Engine ${clean(check.stdout, 32)} is running.`);
          return { invalidates: ['docker'], code: 0 };
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        signal.throwIfAborted();
      }
      log(`The engine did not answer within ${attempts * 2} seconds. It may still be starting; re-check shortly.`);
      return { invalidates: ['docker'], code: 1 };
    },
  };

  function jobView(job, cursor = 0) {
    const start = Math.max(0, cursor - job.dropped);
    return {
      id: job.id, key: job.key, state: job.state, code: job.code, error: job.error, result: job.result, command: job.command,
      lines: job.lines.slice(start), cursor: job.dropped + job.lines.length, startedAt: job.startedAt, finishedAt: job.finishedAt,
    };
  }

  function startJob(key) {
    if (!Object.hasOwn(jobCatalog, key)) throw new Error('Unknown setup action.');
    for (const job of jobs.values()) if (job.key === key && job.state === 'running') throw new Error('This action is already running.');
    const controller = new AbortController();
    const job = { id: randomUUID(), key, state: 'running', lines: [], dropped: 0, code: null, error: null, result: null, command: '', startedAt: new Date(now()).toISOString(), finishedAt: null, controller };
    const log = (text) => {
      for (const line of String(text).slice(0, 64 * 1024).replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trimEnd().split('\n')) job.lines.push(line);
      if (job.lines.length > maxLines) { job.dropped += job.lines.length - maxLines; job.lines.splice(0, job.lines.length - maxLines); }
    };
    let partial = '';
    const ctx = context(controller.signal);
    const stream = (file, args, options = {}) => {
      job.command = [file, ...args].map((part) => (/[\s'"]/.test(part) ? shQuote(part) : part)).join(' ');
      log(`$ ${job.command}`);
      return run(file, args, {
        env: { ...ctx.commandEnv, ...options.env }, cwd: options.cwd, timeout: options.timeout, signal: controller.signal,
        onData(chunk) {
          const rows = (partial + chunk).split('\n');
          partial = rows.pop();
          for (const row of rows) log(row);
        },
      }).finally(() => { if (partial) { log(partial); partial = ''; } });
    };
    jobs.set(job.id, job);
    for (const [id, old] of jobs) if (jobs.size > 12 && old.state !== 'running') jobs.delete(id);
    jobCatalog[key](ctx, stream, log, controller.signal).then((outcome) => {
      job.code = outcome.code ?? 0;
      job.result = outcome.result ?? null;
      job.state = job.code === 0 || key === 'flutter-doctor' ? 'done' : 'failed';
      if (job.state === 'failed') job.error = `The command finished with exit status ${job.code}.`;
      invalidate(outcome.invalidates ?? []);
    }, (error) => {
      job.state = controller.signal.aborted ? 'cancelled' : 'failed';
      job.error = job.state === 'cancelled' ? 'Cancelled.' : error.code === 'ENOENT' ? 'The required tool is not installed.' : error.code === 'timeout' ? 'The action timed out.' : (error.message || 'The action failed.');
      log(job.error);
    }).finally(() => { job.finishedAt = new Date(now()).toISOString(); });
    return jobView(job);
  }

  // ------------------------------------------------------------------------------------------- terminal actions
  const terminalCatalog = {
    async 'android-licenses'(ctx) {
      const layout = await flutterLayout(ctx);
      return [layout.wrapper ?? layout.file, 'doctor', '--android-licenses'];
    },
    async 'android-sdk-packages'() {
      const tools = cachedItem('android', 'cmdline-tools');
      if (!tools?.path) throw new Error('Re-check Android first; the command-line tools are required.');
      const missing = [cachedItem('android', 'platform-tools')?.state !== 'ready' && 'platform-tools', cachedItem('android', 'emulator')?.path ? null : 'emulator'].filter(Boolean);
      if (!missing.length) throw new Error('Platform tools and the emulator are already installed.');
      return [tools.path, '--install', ...missing];
    },
    async 'xcode-license'() { return ['sudo', 'xcodebuild', '-license']; },
    async 'xcode-switch'() { return ['sudo', 'xcode-select', '--switch', '/Applications/Xcode.app/Contents/Developer']; },
    async 'xcode-first-launch'() { return ['sudo', 'xcodebuild', '-runFirstLaunch']; },
    async 'cocoapods-brew'(ctx) {
      const brew = ctx.which('brew');
      if (!brew) throw new Error('Homebrew is not installed.');
      return [brew, 'install', 'cocoapods'];
    },
    async 'docker-linux-start'() { return ['sudo', 'systemctl', 'start', 'docker']; },
  };

  function terminalScript(argv, windows) {
    if (windows) {
      if (argv.some((part) => /["%^&|<>]/.test(part))) throw new Error('This command cannot be opened safely in a terminal. Copy it instead.');
      const command = argv.map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(' ');
      return { command, text: `@echo off\r\necho VibeForge Setup will run:\r\necho   ${command}\r\necho.\r\npause\r\n${command}\r\necho.\r\necho Finished. Return to VibeForge and choose Re-check.\r\n` };
    }
    const command = argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : shQuote(part))).join(' ');
    return {
      command,
      text: `#!/bin/bash\necho "VibeForge Setup will run:"\necho ${shQuote(`  ${command}`)}\necho\nread -r -p "Press Return to run it, or close this window to cancel. " _\n${command}\nstatus=$?\necho\necho "Finished with exit status $status. Return to VibeForge and choose Re-check."\n`,
    };
  }

  async function openTerminal(key) {
    if (!Object.hasOwn(terminalCatalog, key)) throw new Error('Unknown terminal action.');
    if (isolation) throw new Error('Terminal actions are disabled in isolated setup test mode because they would run outside the isolated PATH.');
    const ctx = context(undefined);
    const argv = await terminalCatalog[key](ctx);
    const windows = platform === 'win32';
    const { command, text } = terminalScript(argv, windows);
    const directory = path.join(getUserData(), 'setup-terminal');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `vibeforge-${key}.${windows ? 'cmd' : platform === 'darwin' ? 'command' : 'sh'}`);
    fs.writeFileSync(file, text, { mode: 0o700 });
    fs.chmodSync(file, 0o700);
    let opened;
    if (platform === 'darwin') opened = await run('/usr/bin/open', ['-a', 'Terminal', file], { env: ctx.commandEnv, timeout: 15000 });
    else if (windows) opened = await run(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/c', 'start', '""', 'cmd.exe', '/k', file], { env: ctx.commandEnv, timeout: 15000 });
    else {
      const terminal = ctx.which('x-terminal-emulator') || ctx.which('gnome-terminal') || ctx.which('konsole');
      if (!terminal) throw new Error(`No terminal application was found. Run this yourself: ${command}`);
      opened = await run(terminal, [terminal.endsWith('gnome-terminal') ? '--' : '-e', 'bash', file], { env: ctx.commandEnv, timeout: 15000 });
    }
    if (opened.code !== 0) throw new Error('The terminal could not be opened.');
    return { command };
  }

  // ------------------------------------------------------------------------------------------------- SDK path
  async function setFlutterSdk(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096 || value.includes('\0')) throw new Error('Enter the absolute path of a Flutter SDK folder.');
    let root;
    try { root = fs.realpathSync(value); } catch { throw new Error('That folder does not exist.'); }
    const ctx = context(AbortSignal.timeout(130000));
    const layout = sdkLayout(ctx, root);
    if (!layout) throw new Error('That folder is not a Flutter SDK root. It must contain bin/flutter and packages/flutter_tools.');
    if (!layout.file) throw new Error('Initialize this Windows SDK by running flutter doctor in a terminal first.');
    const output = await run(layout.file, [...layout.prefix, '--suppress-analytics', '--version', '--machine'], { env: { ...ctx.commandEnv, FLUTTER_ROOT: root }, cwd: root, timeout: 120000 });
    const version = output.code === 0 ? parseFlutterVersion(output.stdout) : null;
    if (!version) throw new Error('This SDK did not report its version. Run flutter doctor in that folder to see why.');
    const settings = readSettings();
    settings.defaultSdk = root;
    saveSettings(settings);
    invalidate(['flutter', 'dart', 'android']);
    return { root, version: version.flutter };
  }

  function clearFlutterSdk() {
    const settings = readSettings();
    delete settings.defaultSdk;
    saveSettings(settings);
    invalidate(['flutter', 'dart', 'android']);
    return { cleared: true };
  }

  /** Whether a folder is a Flutter project: a readable pubspec.yaml that depends on the flutter SDK package. */
  function projectInfo(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) return { flutter: false, name: null };
    const pubspec = path.join(value, 'pubspec.yaml');
    const info = fs.statSync(pubspec, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 512 * 1024) return { flutter: false, name: null };
    const text = fs.readFileSync(pubspec, 'utf8');
    return { flutter: /^\s+flutter:\s*\n\s+sdk:\s*flutter/m.test(text), name: /^name:\s*([\w]+)/m.exec(text)?.[1] ?? null };
  }

  // ------------------------------------------------------------------------------------------------- dispatch
  async function handle(request) {
    try {
      switch (request?.action) {
        case 'host':
          return { data: { platform, arch: process.arch, release: os.release(), isolated: Boolean(isolation), isolatedPath: isolation?.env.PATH ?? null, capabilities, checked: [...cache.keys()] } };
        case 'probe': {
          if (!capabilities.includes(request.capability)) return { error: 'Unknown capability.' };
          if (request.id !== undefined && !requestId.test(request.id)) return { error: 'Invalid request.' };
          return { data: await probe(request.capability, request.refresh === true, request.id) };
        }
        case 'cancel':
          if (requestId.test(request.id ?? '')) cancel(request.id);
          return { data: null };
        case 'job-start':
          return { data: startJob(String(request.job)) };
        case 'job-status': {
          const job = jobs.get(request.jobId);
          return job ? { data: jobView(job, Number.isInteger(request.cursor) ? request.cursor : 0) } : { error: 'This action is no longer available.' };
        }
        case 'job-cancel': {
          const job = jobs.get(request.jobId);
          if (job?.state === 'running') job.controller.abort();
          return { data: null };
        }
        case 'open-terminal':
          return { data: await openTerminal(String(request.terminal)) };
        case 'open-url': {
          const link = Object.hasOwn(officialLinks, request.link) ? officialLinks[request.link] : null;
          if (!link) return { error: 'Unknown link.' };
          await openExternal(link.href);
          return { data: { href: link.href } };
        }
        case 'set-flutter-sdk':
          return { data: await setFlutterSdk(request.path) };
        case 'clear-flutter-sdk':
          return { data: clearFlutterSdk() };
        case 'project':
          return { data: projectInfo(request.path) };
        default:
          return { error: 'Unknown setup request.' };
      }
    } catch (error) {
      if (error.code === 'cancelled') return { error: 'The check was cancelled.' };
      return { error: error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'The setup request failed.' };
    }
  }

  return { handle, isolated: Boolean(isolation) };
}

module.exports = { makeEnvironmentCenter, isolationFrom };
