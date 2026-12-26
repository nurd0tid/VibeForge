// Docker Workbench (Track D): container, image, volume, network, Compose and system operations.
// Every command is scoped to one Docker context by its verified local endpoint (`--host` or a per-process DOCKER_HOST);
// the user's global Docker context is never read for targeting and never changed.
const { execFile, spawn: spawnProcess } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isIP } = require('node:net');
const providers = require('./docker-inventory.cjs');
const { makeDockerFiles } = require('./docker-files.cjs');
const { databaseCandidate } = require('./docker-database.cjs');
const sshSocket = require('./docker-ssh-socket.cjs');
const { makeLogShare } = require('./docker-log-share.cjs');
const projectLinks = require('./docker-project-link.cjs');

const { dockerExecutable, detectProvider, providerLabel, realHost } = providers;
const contextName = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,127}$/;
const containerRef = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
// An optional registry host may carry a port (localhost:5000/team/app:1.0).
const imageRef = /^(?:sha256:[0-9a-f]{12,64}|(?:[a-z0-9][a-z0-9.-]{0,252}(?::\d{1,5})?\/)?[a-z0-9][a-z0-9._/-]{0,254}(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[0-9a-f]{64})?)$/;
const resourceName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const envKey = /^[A-Za-z_][A-Za-z0-9_.]{0,254}$/;
const labelKey = /^[A-Za-z0-9][A-Za-z0-9_.\-/]{0,254}$/;
const composeProject = /^[a-z0-9][a-z0-9_-]{0,254}$/;
const composeService = /^[A-Za-z0-9_.-]{1,255}$/;
const composeFiles = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const composeOverrides = ['compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yaml', 'docker-compose.override.yml'];
const restartPolicies = new Set(['no', 'always', 'unless-stopped', 'on-failure']);
const containerOps = new Set(['start', 'stop', 'restart', 'pause', 'unpause', 'remove']);
const createdBy = 'vibeforge.created-by=docker-workbench';
const secretKey = /pass|secret|token|key|credential|auth|private|cert|salt|session|cookie|dsn|signature|api_?key/i;
const outputLimit = 512 * 1024;
const maxStreams = 16;

/** Mask values whose keys look secret, and passwords embedded in URLs. */
function maskEnvironment(entries) {
  return (Array.isArray(entries) ? entries : []).slice(0, 500).flatMap((entry) => {
    if (typeof entry !== 'string') return [];
    const at = entry.indexOf('=');
    const key = at < 0 ? entry : entry.slice(0, at);
    const value = at < 0 ? '' : entry.slice(at + 1);
    if (secretKey.test(key)) return [{ key, value: value ? '••••••' : '', masked: Boolean(value) }];
    const url = value.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:/@\s]+:)[^@/\s]+@/i, '$1••••••@');
    return [{ key, value: url, masked: url !== value }];
  });
}

/** Split a command line into arguments, honouring single and double quotes. */
function splitCommand(text) {
  if (typeof text !== 'string') return [];
  const args = [];
  let current = '';
  let quote = null;
  let started = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && index + 1 < text.length) current += text[++index];
      else current += char;
    } else if (char === '"' || char === "'") { quote = char; started = true; }
    else if (/\s/.test(char)) { if (started) { args.push(current); current = ''; started = false; } }
    else if (char === '\\' && index + 1 < text.length) { current += text[++index]; started = true; }
    else { current += char; started = true; }
  }
  if (quote) throw new Error('Close the quote in the command.');
  if (started) args.push(current);
  if (args.length > 200) throw new Error('The command has too many arguments.');
  return args;
}

function parseJsonLines(output) {
  const text = String(output ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try { return JSON.parse(text); } catch { throw new Error('Docker returned an unreadable response.'); }
  }
  return text.split('\n').filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { throw new Error('Docker returned an unreadable response.'); }
  });
}

function parseLabels(value) {
  if (value && typeof value === 'object') return value;
  const labels = {};
  for (const pair of String(value ?? '').split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) labels[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return labels;
}

/** Show paths under the user's home folder as ~ so messages and screenshots do not carry the account name. */
function homeRelative(text) {
  const home = os.homedir();
  return home && home.length > 1 ? String(text).split(home).join('~') : String(text);
}

/** Classify a failed CLI run into a readiness state and a readable message. */
function classifyFailure(error) {
  if (error?.code === 'ENOENT') return { state: 'cli-missing', message: 'The Docker CLI is not installed or not on the expected path.' };
  if (error?.killed || error?.signal === 'SIGTERM') return { state: 'timeout', message: 'The Docker command timed out.' };
  const text = String(error?.stderr || error?.message || '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trim();
  if (/permission denied|access is denied/i.test(text)) return { state: 'permission-denied', message: 'Your account cannot access the selected Docker engine socket.' };
  if (/Cannot connect to the Docker daemon|daemon is running|failed to connect to the docker API|connection refused|no such file or directory|error during connect|The system cannot find the file specified/i.test(text)) {
    return { state: 'engine-stopped', message: 'The selected Docker engine is not running.' };
  }
  const detail = homeRelative(text).split('\n').filter(Boolean).slice(-4).join('\n').slice(0, 800);
  return { state: 'failed', message: detail || 'Docker could not complete the command.' };
}

function dockerError(error) {
  const { state, message } = classifyFailure(error);
  const failure = new Error(message);
  failure.state = state;
  return failure;
}

function requireMatch(value, pattern, message) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(message);
  return value;
}

function port(value, message) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error(message);
  return number;
}

function absolutePath(value, message) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0') || value.includes(',') || value.length > 4096) throw new Error(message);
  return path.normalize(value);
}

function hostPath(value, message) {
  if (typeof value !== 'string' || value.includes('\0') || value.includes(',') || value.length > 4096) throw new Error(message);
  if (process.platform === 'win32' && value.startsWith('/')) return value;
  return absolutePath(value, message);
}

function containerPath(value, message) {
  return absolutePath(value, message).replaceAll('\\', '/');
}

/** Build `docker container create` arguments and the process environment carrying env values (kept out of argv). */
function createArgs(spec) {
  const image = requireMatch(spec?.image?.trim(), imageRef, 'Enter a valid image reference, for example nginx:alpine.');
  const args = ['container', 'create', '--label', createdBy];
  const env = {};
  if (spec.name) args.push('--name', requireMatch(spec.name.trim(), containerRef, 'Container names use letters, digits, dot, dash and underscore.'));
  for (const entry of (spec.ports ?? []).slice(0, 64)) {
    const containerPort = port(entry.container, 'Container ports are between 1 and 65535.');
    const protocol = entry.protocol === 'udp' ? 'udp' : 'tcp';
    const address = entry.address?.trim() || '127.0.0.1';
    if (!isIP(address)) throw new Error('Host addresses must be IP addresses.');
    const host = entry.host === '' || entry.host === undefined || entry.host === null ? '' : String(port(entry.host, 'Host ports are between 1 and 65535.'));
    const hostAddress = address.includes(':') ? `[${address}]` : address;
    args.push('--publish', `${hostAddress}:${host}:${containerPort}/${protocol}`);
  }
  for (const entry of (spec.env ?? []).slice(0, 200)) {
    const key = requireMatch(entry.key?.trim(), envKey, 'Environment names use letters, digits and underscore.');
    if (typeof entry.value !== 'string' || entry.value.includes('\0')) throw new Error(`Enter a value for ${key}.`);
    env[key] = entry.value;
    args.push('--env', key);
  }
  for (const entry of (spec.volumes ?? []).slice(0, 64)) {
    const target = containerPath(entry.target, 'Mount targets are absolute container paths.');
    const bind = typeof entry.source === 'string' && (path.isAbsolute(entry.source) || (process.platform === 'win32' && entry.source.startsWith('/')));
    const source = bind ? hostPath(entry.source, 'Bind sources are absolute host paths without commas.')
      : requireMatch(entry.source?.trim(), resourceName, 'Volume names use letters, digits, dot, dash and underscore.');
    args.push('--mount', `type=${bind ? 'bind' : 'volume'},source=${source},target=${target}${entry.readOnly ? ',readonly' : ''}`);
  }
  for (const entry of (spec.labels ?? []).slice(0, 64)) {
    const key = requireMatch(entry.key?.trim(), labelKey, 'Label keys use letters, digits, dot, dash and slash.');
    args.push('--label', `${key}=${String(entry.value ?? '').replace(/[\r\n]/g, ' ')}`);
  }
  if (spec.network) args.push('--network', requireMatch(spec.network, resourceName, 'Select a valid network.'));
  if (spec.restart) {
    if (!restartPolicies.has(spec.restart)) throw new Error('Select a valid restart policy.');
    args.push('--restart', spec.restart);
  }
  args.push('--', image, ...splitCommand(spec.command ?? ''));
  return { args, env };
}

function composeFile(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.ya?ml$/i.test(file) || file.includes('\0')) throw new Error('Select a Compose YAML file.');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error('That Compose file no longer exists.');
  if (stat.size > 2 * 1024 * 1024) throw new Error('The Compose file is larger than 2 MB.');
  return path.normalize(file);
}

/** Find Compose files in a folder and its direct subfolders, ordered by Compose's own precedence. */
function discoverCompose(folder) {
  const expanded = typeof folder === 'string' && (folder === '~' || folder.startsWith('~/')) ? path.join(os.homedir(), folder.slice(1)) : folder;
  if (typeof expanded !== 'string' || !path.isAbsolute(expanded)) throw new Error('Choose a folder.');
  const root = path.normalize(expanded);
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error('That folder does not exist.');
  const found = [];
  const scan = (directory) => {
    let names;
    try { names = new Set(fs.readdirSync(directory)); } catch { return; }
    const primary = composeFiles.find((name) => names.has(name));
    if (!primary) return;
    found.push({
      directory, file: path.join(directory, primary), name: primary,
      displayFile: homeRelative(path.join(directory, primary)),
      ignored: composeFiles.filter((name) => name !== primary && names.has(name)),
      overrides: composeOverrides.filter((name) => names.has(name)).map((name) => path.join(directory, name)),
    });
  };
  scan(root);
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { /* unreadable folder */ }
  for (const entry of entries.filter((item) => item.isDirectory() && !item.name.startsWith('.') && item.name !== 'node_modules').slice(0, 200)) {
    scan(path.join(root, entry.name));
  }
  return found;
}

function summariseConfig(config) {
  const services = Object.entries(config?.services ?? {}).map(([name, service]) => ({
    name, image: service.image ?? null, build: Boolean(service.build),
    profiles: Array.isArray(service.profiles) ? service.profiles : [],
    ports: (service.ports ?? []).map((entry) => `${entry.host_ip ? `${entry.host_ip}:` : ''}${entry.published ?? ''}${entry.published ? ':' : ''}${entry.target}/${entry.protocol ?? 'tcp'}`),
    dependsOn: Object.keys(service.depends_on ?? {}),
    environmentKeys: Object.keys(service.environment ?? {}),
  }));
  return {
    name: config?.name ?? null, services,
    volumes: Object.keys(config?.volumes ?? {}), networks: Object.keys(config?.networks ?? {}),
    profiles: [...new Set(services.flatMap((service) => service.profiles))].sort(),
  };
}

const detectedTarget = /^@[a-z0-9][a-z0-9._-]{0,127}$/;
const startLines = 400;

function makeDockerWorkbench({
  exec, spawn = spawnProcess, executable = dockerExecutable, provider = detectProvider, starter, sleep, host: hostFactory = () => realHost(), tool = providers.runTool, startTimeoutMs, registryConfig, safeStorage, getUserData,
} = {}) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const plan = starter ?? ((kind, target) => providers.startPlan(kind, hostFactory(), target));
  const baseEnv = () => {
    const env = { ...process.env };
    for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'DOCKER_TLS']) delete env[key];
    return env;
  };
  const run = exec ?? ((args, { env = {}, timeout = 30000 } = {}) => new Promise((resolve, reject) => {
    execFile(executable(), args, { env: { ...baseEnv(), ...env }, timeout, maxBuffer: outputLimit * 4, windowsHide: true }, (error, stdout, stderr) => {
      if (error) { error.stdout = stdout; error.stderr = stderr; reject(error); } else resolve(String(stdout));
    });
  }));
  const docker = async (args, options) => {
    try { return await run(args, options); } catch (error) { throw dockerError(error); }
  };

  // Engines found without a Docker context (for example a Podman machine or a never-started Colima). The renderer only
  // ever sends their `@name`; the endpoint is resolved here from the last detection.
  const detected = new Map();
  let lastDiscovery = null;

  /** Docker contexts plus detected engines, every provider's install state, and install guidance. */
  async function targets() {
    const host = hostFactory();
    let cli = { path: executable() };
    let rows = [];
    try {
      rows = parseJsonLines(await run(['context', 'ls', '--format', '{{json .}}'], { timeout: 8000 }));
    } catch (error) {
      if (error?.code === 'ENOENT') cli = null;
    }
    const discovery = await providers.discover(host, tool);
    lastDiscovery = discovery;
    const installed = discovery.providers.filter((entry) => entry.installed).map((entry) => entry.id);
    const resolve = (target) => host.realpath(target) ?? target;
    const contexts = rows.filter((row) => typeof row?.Name === 'string' && contextName.test(row.Name)).map((row) => {
      const endpoint = typeof row.DockerEndpoint === 'string' ? row.DockerEndpoint : '';
      const transport = endpoint.startsWith('unix://') || endpoint.startsWith('npipe://') ? 'local' : endpoint.startsWith('ssh://') ? 'ssh' : 'other';
      const kind = transport === 'local' ? provider(endpoint, resolve, host.platform, installed) : null;
      return {
        name: row.Name, current: row.Current === true || row.Current === '*', transport, source: 'context',
        provider: kind, providerLabel: kind ? providerLabel(kind) : null, endpoint: homeRelative(endpoint),
      };
    });
    const covered = new Set(rows.map((row) => String(row?.DockerEndpoint ?? '')).filter((endpoint) => endpoint.startsWith('unix://') || endpoint.startsWith('npipe://'))
      .flatMap((endpoint) => (endpoint.startsWith('unix://') ? [endpoint, `unix://${resolve(endpoint.slice(7))}`] : [endpoint.toLowerCase()])));
    detected.clear();
    const engines = [];
    for (const entry of discovery.providers) {
      for (const candidate of providers.groupEndpoints(entry)) {
        const key = candidate.endpoint.startsWith('unix://') ? `unix://${resolve(candidate.endpoint.slice(7))}` : candidate.endpoint.toLowerCase();
        const alternatives = entry.endpoints.filter((other) => other.group === candidate.group).map((other) => other.endpoint);
        if (alternatives.some((endpoint) => covered.has(endpoint) || covered.has(endpoint.toLowerCase())) || covered.has(key)) continue;
        if (!entry.installed && !candidate.present) continue;
        // On Windows Docker Desktop and Rancher Desktop share the docker_engine pipe; list it once, for the installed one.
        if (candidate.endpoint === 'npipe:////./pipe/docker_engine' && engines.some((engine) => engine.endpointRaw === candidate.endpoint)) continue;
        const name = providers.detectedName(entry.id, candidate);
        if (detected.has(name)) continue;
        const target = { endpoint: candidate.endpoint, provider: entry.id, profile: candidate.profile, mode: candidate.mode, machine: candidate.machine, noMachine: entry.id === 'podman' && Array.isArray(entry.machines) && entry.machines.length === 0 };
        detected.set(name, target);
        engines.push({
          name, current: false, transport: 'local', source: 'detected', provider: entry.id, providerLabel: entry.label,
          endpoint: homeRelative(candidate.endpoint), present: candidate.present, endpointRaw: candidate.endpoint,
        });
      }
    }
    const remote = sshSocket.listVpsTargets(host.platform).map((entry) => ({
      name: entry.context, current: false, transport: 'vps', source: 'vps', provider: null, providerLabel: 'Remote over SSH', endpoint: homeRelative(entry.endpoint), vpsId: entry.vpsId,
    }));
    return {
      platform: host.platform, cli, contexts, remote, detected: engines.map((engine) => { const copy = { ...engine }; delete copy.endpointRaw; return copy; }),
      providers: discovery.providers.map((entry) => ({
        id: entry.id, label: entry.label, installed: entry.installed, running: entry.endpoints.some((candidate) => candidate.present),
        start: entry.installed ? providers.planSummary(plan(entry.id, { ...entry.endpoints[0], noMachine: entry.id === 'podman' && Array.isArray(entry.machines) && entry.machines.length === 0 })) : null,
        link: providers.catalog[entry.id].links[host.platform] ?? null, memory: providers.catalog[entry.id].memory,
      })),
      wsl: discovery.wsl,
      install: providers.installOptions(host.platform),
      cliInstall: providers.cliGuidance(host.platform),
    };
  }

  /** Resolve a Docker context or a detected `@engine` to its local endpoint, provider and engine traits. */
  async function resolveTarget(context) {
    // A saved VPS reached through VibeForge's own SSH tunnel (opened by the Next server; see docker-ssh-socket.cjs).
    if (typeof context === 'string' && sshSocket.vpsContext.test(context)) {
      const remote = sshSocket.vpsEndpoint(context);
      return { endpoint: remote.endpoint, provider: 'unknown', vpsId: remote.vpsId };
    }
    if (typeof context === 'string' && detectedTarget.test(context)) {
      if (!detected.has(context)) await targets();
      const target = detected.get(context);
      if (!target) throw new Error('That engine is no longer detected on this computer. Refresh the Docker Workbench.');
      return target;
    }
    if (typeof context !== 'string' || !contextName.test(context)) throw new Error('Select a valid Docker context.');
    let target;
    try { target = JSON.parse(await docker(['context', 'inspect', context, '--format', '{{json .Endpoints.docker}}'])); } catch (error) {
      if (error.state === 'cli-missing') throw error;
      throw new Error('That Docker context is no longer available.');
    }
    const host = target?.Host;
    if (typeof host !== 'string' || !(host.startsWith('unix://') || host.startsWith('npipe://'))) {
      throw new Error('VibeForge manages local engines (Unix socket or Windows named pipe). Remote SSH contexts are not yet supported here.');
    }
    const machine = hostFactory();
    const installed = lastDiscovery?.providers.filter((entry) => entry.installed).map((entry) => entry.id) ?? null;
    const kind = provider(host, (file) => machine.realpath(file) ?? file, machine.platform, installed);
    return { endpoint: host, provider: kind, ...providers.endpointTraits(kind, host) };
  }

  async function endpoint(context) {
    return (await resolveTarget(context)).endpoint;
  }
  const scoped = async (context, args, options) => docker(['--host', await endpoint(context), ...args], options);
  const json = async (context, args, options) => parseJsonLines(await scoped(context, args, options));
  const composeEnv = async (context) => ({ DOCKER_HOST: await endpoint(context) });
  const logExcerpt = makeLogShare({ spawn, executable, baseEnv, endpoint, json });
  const files = makeDockerFiles({ run, spawn, executable, baseEnv, endpoint, json, scoped, createdBy, registryConfig, safeStorage, getUserData });

  /** What the user can do next when there is no usable engine: installed providers, other engines, install links. */
  async function guidance(exclude) {
    let found;
    try { found = await targets(); } catch { return null; }
    const alternatives = [...found.contexts.filter((entry) => entry.transport === 'local'), ...found.detected]
      .filter((entry) => entry.name !== exclude)
      .map((entry) => ({ name: entry.name, providerLabel: entry.providerLabel, source: entry.source, endpoint: entry.endpoint }));
    return {
      platform: found.platform, alternatives, wsl: found.wsl,
      installed: found.providers.filter((entry) => entry.installed).map(({ id, label, start, link }) => ({ id, label, start, link })),
      install: found.install, cliInstall: found.cliInstall,
    };
  }

  async function readiness(context, { quick = false } = {}) {
    const cli = executable();
    let client;
    try {
      client = JSON.parse(await run(['version', '--format', '{{json .Client}}'], { timeout: 8000 }).catch((error) => {
        // `docker version` exits non-zero when the engine is down but still prints the client block.
        if (error.code === 'ENOENT') throw error;
        return error.stdout || 'null';
      }));
    } catch (error) {
      const failure = classifyFailure(error);
      return { state: failure.state === 'cli-missing' ? 'cli-missing' : 'failed', message: failure.message, cli: null, guidance: quick ? null : await guidance(null) };
    }
    const base = { cli: { path: homeRelative(cli), version: client?.Version ?? null } };
    if (context === '' || context === undefined || context === null) {
      return { ...base, state: 'no-engine', message: 'No Docker engine or local Docker context was found on this computer.', guidance: quick ? null : await guidance(null) };
    }
    let target;
    try { target = await resolveTarget(context); } catch (error) {
      return { ...base, context, state: 'context-unavailable', message: error.message, guidance: quick ? null : await guidance(context) };
    }
    const kind = target.provider;
    const start = plan(kind, target);
    const summary = providers.planSummary(start);
    const info = {
      ...base, context, endpoint: homeRelative(target.endpoint), provider: kind, providerLabel: target.vpsId ? 'Remote over SSH' : providerLabel(kind), source: target.vpsId ? 'vps' : context.startsWith('@') ? 'detected' : 'context',
      start: target.vpsId ? null : summary, startSupported: !target.vpsId && (start?.kind === 'run' || (Boolean(start) && !start.kind)), startLabel: target.vpsId ? null : start?.label ?? null,
      ...(target.vpsId ? { vpsId: target.vpsId } : {}),
    };
    try {
      const server = JSON.parse(await run(['--host', target.endpoint, 'version', '--format', '{{json .Server}}'], { timeout: 8000 }));
      return {
        ...info, state: 'ready', message: 'Engine is running.',
        server: { version: server?.Version ?? null, apiVersion: server?.ApiVersion ?? null, os: server?.Os ?? null, arch: server?.Arch ?? null, platform: server?.Platform?.Name ?? null },
      };
    } catch (error) {
      const failure = classifyFailure(error);
      const state = failure.state === 'failed' ? 'engine-error' : failure.state;
      return { ...info, state, message: failure.message, guidance: quick ? null : await guidance(context) };
    }
  }

  // Engine starts run as jobs: the renderer polls their progress and can cancel. Cancelling stops VibeForge's own start
  // command; an app that already launched keeps running and is stopped from its own menu.
  const starts = new Map();
  let nextStart = 1;

  function startView(job, cursor = 0) {
    const from = Math.max(0, cursor - job.dropped);
    return {
      id: job.id, context: job.context, provider: job.provider, providerLabel: providerLabel(job.provider), command: job.command,
      state: job.state, phase: job.phase, message: job.message, readiness: job.readiness,
      lines: job.lines.slice(from), cursor: job.dropped + job.lines.length,
      elapsedMs: (job.finishedAt ?? Date.now()) - job.startedAt, timeoutMs: job.timeoutMs,
    };
  }

  async function startEngine(context, { timeoutMs } = {}) {
    for (const job of starts.values()) if (job.context === context && job.state === 'running') return startView(job);
    const target = await resolveTarget(context);
    const command = plan(target.provider, target);
    if (!command || command.kind === 'manual') {
      const failure = new Error(command?.reason ?? 'VibeForge cannot start this provider automatically. Start it from its own app or service manager, then refresh.');
      failure.state = 'manual-start';
      throw failure;
    }
    const limit = timeoutMs ?? startTimeoutMs ?? command.timeoutMs ?? 180000;
    const job = {
      id: nextStart++, context, provider: target.provider, command: command.label, state: 'running', phase: 'launching', message: `Running ${command.label}…`,
      readiness: null, lines: [], dropped: 0, startedAt: Date.now(), finishedAt: null, timeoutMs: limit, child: null, cancelled: false,
    };
    const log = (text) => {
      for (const line of String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n|\r/)) if (line.trim()) job.lines.push(homeRelative(line).slice(0, 2000));
      if (job.lines.length > startLines) { job.dropped += job.lines.length - startLines; job.lines.splice(0, job.lines.length - startLines); }
    };
    const finish = (state, message, readinessResult = null) => {
      if (job.state !== 'running') return;
      Object.assign(job, { state, message, readiness: readinessResult, finishedAt: Date.now(), child: null });
      log(message);
    };
    job.finish = finish;
    job.detached = Boolean(command.detached);
    job.cancelMessage = command.launchesApp || command.detached
      ? `Stopped waiting. ${providerLabel(target.provider)} may still be starting; quit it from its own menu if you do not want it running.`
      : `Cancelled ${command.label}.`;
    starts.set(job.id, job);
    for (const [id, old] of starts) if (starts.size > 8 && old.state !== 'running') starts.delete(id);
    log(`$ ${command.label}`);
    const deadline = job.startedAt + limit;
    (async () => {
      const env = baseEnv();
      const separator = process.platform === 'win32' ? ';' : ':';
      const extra = [...(command.pathDirs ?? []), ...(process.platform === 'darwin' ? ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'] : [])];
      env.PATH = [...new Set([...String(env.PATH ?? '').split(separator), ...extra])].filter(Boolean).join(separator);
      await new Promise((resolve, reject) => {
        let child;
        try {
          child = spawn(command.file, command.args, { env, stdio: command.detached ? 'ignore' : ['ignore', 'pipe', 'pipe'], detached: Boolean(command.detached), windowsHide: true });
        } catch (error) { reject(error); return; }
        job.child = child;
        child.on('error', (error) => reject(new Error(error.code === 'ENOENT' ? `${command.label} is not available on this computer.` : `Could not run ${command.label}: ${error.message}`)));
        if (command.detached) { child.unref?.(); resolve(); return; }
        child.stdout?.on('data', log);
        child.stderr?.on('data', log);
        const timer = setTimeout(() => { child.kill?.(); }, Math.max(0, deadline - Date.now()));
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          if (job.cancelled) reject(Object.assign(new Error('cancelled'), { cancelled: true }));
          else if (code === 0) resolve();
          else if (Date.now() >= deadline) reject(Object.assign(new Error('timeout'), { timedOut: true }));
          else reject(new Error(`${command.label} exited with ${code === null ? `signal ${signal}` : `code ${code}`}. See the output above.`));
        });
      });
      job.child = null;
      if (job.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
      job.phase = 'waiting';
      job.message = `Waiting for ${providerLabel(target.provider)} to answer…`;
      let last = null;
      while (!job.cancelled && Date.now() < deadline) {
        last = await readiness(context, { quick: true });
        if (last.state === 'ready') { finish('ready', `${providerLabel(target.provider)} is running.`, last); return; }
        await wait(1500);
      }
      if (job.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
      throw Object.assign(new Error('timeout'), { timedOut: true, last });
    })().catch((error) => {
      if (error.cancelled || job.cancelled) {
        finish('cancelled', job.cancelMessage);
      } else if (error.timedOut) {
        finish('timeout', `The engine did not become ready within ${Math.round(limit / 1000)} seconds. It may still be starting; check again shortly.`, error.last ?? null);
      } else {
        finish('failed', error.message || 'The engine could not be started.');
      }
    });
    return startView(job);
  }

  function startStatus(id, cursor) {
    const job = starts.get(Number(id));
    if (!job) throw new Error('That engine start is no longer tracked.');
    return startView(job, Number(cursor) || 0);
  }

  function cancelStart(id) {
    const job = starts.get(Number(id));
    if (!job) throw new Error('That engine start is no longer tracked.');
    if (job.state !== 'running') return startView(job);
    job.cancelled = true;
    // A running start command is killed and reports through its close handler; otherwise stop waiting now.
    if (job.child && !job.detached) job.child.kill?.();
    else job.finish('cancelled', job.cancelMessage);
    return startView(job);
  }

  async function containerAction(context, id, op, { force = false } = {}) {
    requireMatch(id, containerRef, 'Select a valid container.');
    if (!containerOps.has(op)) throw new Error('Unknown container action.');
    const args = op === 'remove' ? ['container', 'rm', ...(force ? ['--force'] : []), id] : ['container', op, id];
    await scoped(context, args, { timeout: 60000 });
    return { done: op, id };
  }

  async function environment(context, id) {
    requireMatch(id, containerRef, 'Select a valid container.');
    const [container] = await json(context, ['container', 'inspect', id]);
    return {
      env: maskEnvironment(container?.Config?.Env),
      command: [...(container?.Config?.Entrypoint ?? []), ...(container?.Config?.Cmd ?? [])].join(' '),
      restartPolicy: container?.HostConfig?.RestartPolicy?.Name || 'no',
    };
  }

  async function execCommand(context, id, command) {
    requireMatch(id, containerRef, 'Select a valid container.');
    const args = splitCommand(command);
    if (!args.length) throw new Error('Enter a command to run in the container.');
    try {
      const stdout = await run(['--host', await endpoint(context), 'container', 'exec', id, ...args], { timeout: 30000 });
      return { exitCode: 0, output: stdout.slice(-outputLimit) };
    } catch (error) {
      if (typeof error.code === 'number' && !/Error response from daemon|No such container|is not running/i.test(String(error.stderr))) {
        return { exitCode: error.code, output: `${error.stdout ?? ''}${error.stderr ?? ''}`.slice(-outputLimit) };
      }
      throw dockerError(error);
    }
  }

  async function createContainer(context, spec) {
    const { args, env } = createArgs(spec);
    const id = (await scoped(context, args, { env, timeout: 300000 })).trim();
    if (spec.start !== false) {
      try { await scoped(context, ['container', 'start', id], { timeout: 60000 }); } catch (error) {
        throw new Error(`The container was created but did not start: ${error.message}`);
      }
    }
    return { id };
  }

  async function images(context) {
    return (await json(context, ['image', 'ls', '--format', 'json'])).map((item) => ({
      id: item.ID, repository: item.Repository, tag: item.Tag,
      ref: item.Repository && item.Repository !== '<none>' ? `${item.Repository}:${item.Tag}` : item.ID,
      size: item.Size, created: item.CreatedSince, containers: item.Containers,
    }));
  }

  async function imageHistory(context, ref) {
    requireMatch(ref, imageRef, 'Select a valid image.');
    return (await json(context, ['image', 'history', '--format', 'json', ref])).slice(0, 200).map((layer) => ({
      id: layer.ID, created: layer.CreatedSince, createdBy: String(layer.CreatedBy ?? '').slice(0, 400), size: layer.Size, comment: layer.Comment,
    }));
  }

  async function volumes(context) {
    return (await json(context, ['volume', 'ls', '--format', 'json'])).map((item) => ({
      name: item.Name, driver: item.Driver, scope: item.Scope, labels: parseLabels(item.Labels),
    }));
  }

  async function volumeInspect(context, name) {
    requireMatch(name, resourceName, 'Select a valid volume.');
    const [volume] = await json(context, ['volume', 'inspect', name]);
    const users = await json(context, ['container', 'ls', '--all', '--filter', `volume=${name}`, '--format', 'json']);
    return {
      name: volume?.Name, driver: volume?.Driver, scope: volume?.Scope, created: volume?.CreatedAt,
      mountpoint: volume?.Mountpoint, labels: volume?.Labels ?? {}, options: volume?.Options ?? {},
      containers: users.map((item) => ({ id: item.ID, name: item.Names, state: item.State })),
    };
  }

  async function networks(context) {
    return (await json(context, ['network', 'ls', '--format', 'json'])).map((item) => ({
      id: item.ID, name: item.Name, driver: item.Driver, scope: item.Scope, internal: item.Internal === 'true' || item.Internal === true,
      labels: parseLabels(item.Labels),
    }));
  }

  async function networkInspect(context, name) {
    requireMatch(name, resourceName, 'Select a valid network.');
    const [network] = await json(context, ['network', 'inspect', name]);
    return {
      id: network?.Id, name: network?.Name, driver: network?.Driver, scope: network?.Scope, internal: Boolean(network?.Internal),
      created: network?.Created, labels: network?.Labels ?? {},
      subnets: (network?.IPAM?.Config ?? []).map((entry) => ({ subnet: entry.Subnet ?? null, gateway: entry.Gateway ?? null })),
      containers: Object.entries(network?.Containers ?? {}).map(([id, entry]) => ({ id, name: entry.Name })),
    };
  }

  async function diskUsage(context) {
    return (await json(context, ['system', 'df', '--format', 'json'])).map((row) => ({
      type: row.Type, total: Number(row.TotalCount), active: Number(row.Active), size: row.Size, reclaimable: row.Reclaimable,
    }));
  }

  async function cleanupCandidates(context, label) {
    const filter = label ? ['--filter', `label=${requireMatch(label, /^[A-Za-z0-9][A-Za-z0-9_.\-/]*(=[^,\s]{0,255})?$/, 'Enter a label filter like key or key=value.')}`] : [];
    const [containers, danglingImages, danglingVolumes, unusedNetworks] = await Promise.all([
      json(context, ['container', 'ls', '--all', '--filter', 'status=exited', '--filter', 'status=created', ...filter, '--format', 'json']),
      json(context, ['image', 'ls', '--filter', 'dangling=true', ...filter, '--format', 'json']),
      json(context, ['volume', 'ls', '--filter', 'dangling=true', ...filter, '--format', 'json']),
      json(context, ['network', 'ls', '--filter', 'dangling=true', ...filter, '--format', 'json']),
    ]);
    return {
      containers: containers.map((item) => ({ id: item.ID, name: item.Names, detail: `${item.Image} · ${item.Status}` })),
      images: danglingImages.map((item) => ({ id: item.ID, name: item.ID, detail: item.Size })),
      volumes: danglingVolumes.map((item) => ({ id: item.Name, name: item.Name, detail: item.Driver })),
      networks: unusedNetworks.filter((item) => !['bridge', 'host', 'none'].includes(item.Name)).map((item) => ({ id: item.Name, name: item.Name, detail: item.Driver })),
    };
  }

  const removeCommand = {
    container: (id) => ['container', 'rm', requireMatch(id, containerRef, 'Select a valid container.')],
    image: (id) => ['image', 'rm', requireMatch(id, imageRef, 'Select a valid image.')],
    volume: (id) => ['volume', 'rm', requireMatch(id, resourceName, 'Select a valid volume.')],
    network: (id) => {
      if (['bridge', 'host', 'none'].includes(id)) throw new Error('Built-in networks cannot be removed.');
      return ['network', 'rm', requireMatch(id, resourceName, 'Select a valid network.')];
    },
  };

  async function remove(context, kind, ids, { force = false } = {}) {
    const command = removeCommand[kind];
    if (!command) throw new Error('Unknown resource type.');
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw new Error('Select resources to remove.');
    const results = [];
    for (const id of ids) {
      const args = command(id);
      if (force && (kind === 'image' || kind === 'volume' || kind === 'container')) args.splice(2, 0, '--force');
      const run = () => scoped(context, args, { timeout: 60000 });
      try { await (kind === 'volume' ? files.removeVolume(context, id, run) : run()); results.push({ id, removed: true }); } catch (error) {
        results.push({ id, removed: false, error: error.message });
      }
    }
    return results;
  }

  async function createVolume(context, name, labels = []) {
    requireMatch(name, resourceName, 'Volume names use letters, digits, dot, dash and underscore.');
    const args = ['volume', 'create', '--label', createdBy];
    for (const entry of labels.slice(0, 32)) args.push('--label', `${requireMatch(entry.key, labelKey, 'Invalid label key.')}=${String(entry.value ?? '')}`);
    return { name: (await scoped(context, [...args, name])).trim() };
  }

  async function createNetwork(context, name, { driver = 'bridge', internal = false, labels = [] } = {}) {
    requireMatch(name, resourceName, 'Network names use letters, digits, dot, dash and underscore.');
    if (!['bridge', 'overlay', 'macvlan', 'ipvlan'].includes(driver)) throw new Error('Select a supported network driver.');
    const args = ['network', 'create', '--driver', driver, '--label', createdBy, ...(internal ? ['--internal'] : [])];
    for (const entry of labels.slice(0, 32)) args.push('--label', `${requireMatch(entry.key, labelKey, 'Invalid label key.')}=${String(entry.value ?? '')}`);
    return { id: (await scoped(context, [...args, name])).trim() };
  }

  async function networkMembership(context, op, network, container) {
    requireMatch(network, resourceName, 'Select a valid network.');
    requireMatch(container, containerRef, 'Select a valid container.');
    if (op !== 'connect' && op !== 'disconnect') throw new Error('Unknown network action.');
    await scoped(context, ['network', op, network, container]);
    return { done: op };
  }

  async function tagImage(context, source, target) {
    requireMatch(source, imageRef, 'Select a valid source image.');
    requireMatch(target, imageRef, 'Enter a valid target tag, for example my-app:1.0.');
    await scoped(context, ['image', 'tag', source, target]);
    return { target };
  }

  const composeBase = (file, project, profiles = []) => {
    const args = ['compose', '-f', composeFile(file), '--project-directory', path.dirname(file)];
    if (project) args.push('-p', requireMatch(project, composeProject, 'Invalid Compose project name.'));
    for (const profile of profiles.slice(0, 32)) args.push('--profile', requireMatch(profile, composeService, 'Invalid profile name.'));
    return args;
  };

  async function composeConfig(context, file) {
    const args = composeBase(file);
    const env = await composeEnv(context);
    try {
      const config = JSON.parse(await run([...args, 'config', '--format', 'json'], { env, timeout: 30000 }));
      const all = JSON.parse(await run([...args, '--profile', '*', 'config', '--format', 'json'], { env, timeout: 30000 }).catch(() => 'null'));
      const summary = summariseConfig(all ?? config);
      return { valid: true, ...summary, defaultServices: Object.keys(config?.services ?? {}) };
    } catch (error) {
      if (error.code === 'ENOENT' || error.state) throw dockerError(error);
      if (error instanceof SyntaxError) throw new Error('Compose returned an unreadable configuration.');
      return { valid: false, error: classifyFailure(error).message };
    }
  }

  async function composePs(context, file, project) {
    // Every profile is included so containers started with an optional profile stay visible.
    const rows = parseJsonLines(await run([...composeBase(file, project), '--profile', '*', 'ps', '--all', '--format', 'json'], { env: await composeEnv(context), timeout: 30000 }).catch((error) => { throw dockerError(error); }));
    return rows.map((row) => ({ id: row.ID, name: row.Name, service: row.Service, state: row.State, health: row.Health, status: row.Status, ports: row.Ports ?? '' }));
  }

  async function composeCommand(context, file, project, op, { profiles = [], service, volumes = false } = {}) {
    // Down covers the whole project, including services from profiles that are not selected now.
    const args = op === 'down' ? [...composeBase(file, project), '--profile', '*'] : composeBase(file, project, profiles);
    if (op === 'down') args.push('down', '--remove-orphans', ...(volumes ? ['--volumes'] : []));
    else if (op === 'restart') args.push('restart', ...(service ? [requireMatch(service, composeService, 'Invalid service.')] : []));
    else if (op === 'stop') args.push('stop');
    else throw new Error('Unknown Compose action.');
    try {
      const output = await run(args, { env: await composeEnv(context), timeout: 180000 });
      return { done: op, output: output.slice(-8000) };
    } catch (error) { throw dockerError(error); }
  }

  // Streams: long-running commands whose output is pushed to the renderer in batches.
  const streams = new Map();
  let nextStream = 1;

  async function streamArgs(request) {
    const { context } = request;
    switch (request.kind) {
      case 'logs': {
        requireMatch(request.id, containerRef, 'Select a valid container.');
        const tail = request.tail === 'all' ? 'all' : String(Math.max(Number(request.tail) || 500, 1));
        return { args: ['--host', await endpoint(context), 'container', 'logs', '--timestamps', '--tail', tail, ...(request.follow === false ? [] : ['--follow']), request.id] };
      }
      case 'stats':
        requireMatch(request.id, containerRef, 'Select a valid container.');
        return { args: ['--host', await endpoint(context), 'container', 'stats', '--format', 'json', request.id] };
      case 'events':
        return { args: ['--host', await endpoint(context), 'system', 'events', '--format', 'json', '--since', '10m'] };
      case 'pull':
        return files.pullArgs(request);
      case 'build':
        return files.buildArgs(request);
      case 'push':
        return files.pushArgs(request);
      case 'compose-build': {
        const args = composeBase(request.file, request.project, request.profiles ?? []);
        args.push('build', ...(request.services ?? []).map((name) => requireMatch(name, composeService, 'Invalid service.')));
        return { args, env: await composeEnv(context) };
      }
      case 'compose-up': {
        const args = composeBase(request.file, request.project, request.profiles ?? []);
        args.push('up', '--detach', '--wait', '--wait-timeout', '180', ...(request.services ?? []).map((name) => requireMatch(name, composeService, 'Invalid service.')));
        return { args, env: await composeEnv(context) };
      }
      case 'compose-logs': {
        const args = composeBase(request.file, request.project, request.profiles ?? []);
        args.push('logs', '--timestamps', '--tail', '300', ...(request.follow === false ? [] : ['--follow']), ...(request.service ? [requireMatch(request.service, composeService, 'Invalid service.')] : []));
        return { args, env: await composeEnv(context) };
      }
      default:
        throw new Error('Unknown stream.');
    }
  }

  /** Start a stream. `emit(event)` receives { id, type: 'data' | 'exit', ... }. */
  async function startStream(request, emit) {
    if (streams.size >= maxStreams) throw new Error('Too many Docker streams are open. Close a log, stats or event view first.');
    const { args, env = {}, redact = [], command, cleanup } = await streamArgs(request);
    // A private registry config (push/pull) is removed as soon as the command ends.
    let cleaned = false;
    const release = () => { if (!cleaned) { cleaned = true; void cleanup?.(); } };
    const id = nextStream++;
    const child = spawn(command ?? executable(), args, { env: { ...baseEnv(), ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buffer = '';
    let errors = '';
    let timer = null;
    const flush = () => {
      timer = null;
      if (!buffer) return;
      const text = buffer.slice(-outputLimit);
      buffer = '';
      emit({ id, type: 'data', text });
    };
    const push = (chunk) => {
      let text = String(chunk).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
      // Build-argument values never reach the page, even if a build step prints them.
      for (const secret of redact) text = text.split(secret).join('****');
      buffer += text;
      if (!timer) timer = setTimeout(flush, 120);
    };
    child.stdout.on('data', push);
    child.stderr.on('data', (chunk) => {
      errors = `${errors}${chunk}`.slice(-4000);
      // Pull and Compose report progress on stderr.
      if (request.kind !== 'stats' && request.kind !== 'events') push(chunk);
    });
    child.on('error', (error) => {
      release();
      streams.delete(id);
      emit({ id, type: 'exit', code: null, error: classifyFailure(error).message });
    });
    child.on('close', (code, signal) => {
      release();
      if (timer) clearTimeout(timer);
      flush();
      const stopped = streams.get(id)?.stopped;
      streams.delete(id);
      emit({ id, type: 'exit', code, stopped: Boolean(stopped || signal), error: code && !stopped ? classifyFailure({ stderr: errors }).message : null });
    });
    streams.set(id, { child, stopped: false });
    return { id };
  }

  function stopStream(id) {
    const entry = streams.get(id);
    if (!entry) return { stopped: false };
    entry.stopped = true;
    entry.child.kill();
    return { stopped: true };
  }

  function stopAll() {
    for (const id of [...streams.keys()]) stopStream(id);
  }

  async function handle(request) {
    const { action, context } = request ?? {};
    switch (action) {
      case 'readiness': return readiness(context);
      case 'targets': return targets();
      case 'start-engine': return startEngine(context);
      case 'start-status': return startStatus(request.id, request.cursor);
      case 'start-cancel': return cancelStart(request.id);
      case 'container': return containerAction(context, request.id, request.op, { force: request.force === true });
      case 'environment': return environment(context, request.id);
      case 'log-excerpt':
        requireMatch(request.id, containerRef, 'Select a valid container.');
        return logExcerpt(context, request.id, { tail: request.tail, filter: request.filter ?? '', since: request.since || undefined });
      case 'database-candidate': {
        requireMatch(request.id, containerRef, 'Select a valid container.');
        const [container] = await json(context, ['container', 'inspect', request.id]);
        const target = await resolveTarget(context);
        return databaseCandidate(container, target.endpoint, { vpsId: target.vpsId });
      }
      case 'exec': return execCommand(context, request.id, request.command);
      case 'create-container': return createContainer(context, request.spec);
      case 'images': return images(context);
      case 'image-history': return imageHistory(context, request.ref);
      case 'image-tag': return tagImage(context, request.source, request.target);
      case 'volumes': return volumes(context);
      case 'volume-inspect': return volumeInspect(context, request.name);
      case 'volume-create': return createVolume(context, request.name, request.labels ?? []);
      case 'networks': return networks(context);
      case 'network-inspect': return networkInspect(context, request.name);
      case 'network-create': return createNetwork(context, request.name, request.options ?? {});
      case 'network-membership': return networkMembership(context, request.op, request.network, request.container);
      case 'remove': return remove(context, request.kind, request.ids, { force: request.force === true });
      case 'disk-usage': return diskUsage(context);
      case 'cleanup-candidates': return cleanupCandidates(context, request.label);
      case 'compose-discover': return discoverCompose(request.folder);
      case 'project-links': return projectLinks.listLinks(request.folder);
      case 'project-link': return projectLinks.linkStack(request.folder, { file: request.file, composeProject: request.project, context, projectId: request.projectId });
      case 'project-unlink': return projectLinks.unlinkStack(request.folder, request.id);
      case 'compose-config': return composeConfig(context, request.file);
      case 'compose-ps': return composePs(context, request.file, request.project);
      case 'compose': return composeCommand(context, request.file, request.project, request.op, request);
      case 'exec-target': return files.execTarget(context, request.id);
      case 'container-files': return files.listContainerFiles(context, request.id, request.path);
      case 'container-copy': return files.copyFromContainer(context, request.id, request.source, request.folder);
      case 'volume-browse': return files.volumeBrowse(context, request.name, request.path, request.helperImage);
      case 'volume-backup': return files.volumeBackup(context, request.name, request.folder, request.fileName, request.helperImage);
      case 'volume-restore': return files.volumeRestore(context, request.name, request.archive, { overwrite: request.overwrite === true, image: request.helperImage });
      case 'job-status': return files.jobStatus(request.id);
      case 'job-cancel': return files.jobCancel(request.id);
      case 'image-inspect': return files.imageInspect(context, request.ref);
      case 'registries': return files.registries();
      case 'registry-login': return files.registryLogin(context, request.server, request.username, request.password);
      case 'registry-logout': return files.registryLogout(request.server);
      case 'registry-mode': return files.setRegistryMode(request.mode);
      default: throw new Error('Unknown Docker Workbench action.');
    }
  }

  return { handle, startStream, stopStream, stopAll, readiness, targets };
}

module.exports = {
  makeDockerWorkbench, maskEnvironment, splitCommand, createArgs, classifyFailure, detectProvider, startPlan: providers.startPlan,
  discoverCompose, summariseConfig, parseJsonLines, parseLabels, homeRelative,
};
