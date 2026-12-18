// Docker inventory (read-only container listing for the workspace and agent tools) and the Docker provider catalog.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { isIP } = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const execute = promisify(execFile);
const contextName = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,127}$/;
// Engines the Docker Workbench detected without a Docker context are addressed as `@name` (never a valid context name).
const detectedTarget = /^@[a-z0-9][a-z0-9._-]{0,127}$/;
const containerId = /^[0-9a-f]{12,64}$/i;
const composeProjectName = /^[a-z0-9][a-z0-9_-]{0,254}$/;
const composeServiceName = /^[A-Za-z0-9_.-]{1,255}$/;
const containerListFormat = [
  ['ID', '{{json .ID}}'],
  ['Names', '{{json .Names}}'],
  ['Image', '{{json .Image}}'],
  ['State', '{{json .State}}'],
  ['Status', '{{json .Status}}'],
  ['Ports', '{{json .Ports}}'],
  ['ComposeProject', '{{json (.Label "com.docker.compose.project")}}'],
  ['ComposeService', '{{json (.Label "com.docker.compose.service")}}'],
].map(([key, value]) => `"${key}":${value}`).join(',');

// ------------------------------------------------------------------------------------------- Provider catalog
// Docker provider catalog: detection, endpoints (sockets and named pipes), start plans and install guidance for
// every supported Docker-compatible engine on macOS, Windows and Linux.
// Detection only reads the file system and, for Podman machines and WSL, runs read-only list/inspect commands. Nothing here
// installs software, changes the user's global Docker context or runs anything with elevated privileges: a start that needs
// root is returned as a command for the user to run.
const ids = ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop', 'podman', 'docker-engine', 'wsl'];
const order = {
  darwin: ['orbstack', 'docker-desktop', 'colima', 'rancher-desktop', 'podman'],
  win32: ['docker-desktop', 'rancher-desktop', 'podman', 'wsl'],
  linux: ['docker-engine', 'podman', 'docker-desktop', 'rancher-desktop', 'colima'],
};

// Memory notes describe each provider's documented default footprint so a user can choose; they are not measurements.
const catalog = {
  orbstack: {
    label: 'OrbStack', platforms: ['darwin'],
    memory: 'Lightweight VM: memory grows with your containers and is returned to macOS when idle.',
    links: { darwin: 'https://docs.orbstack.dev/install' },
  },
  'docker-desktop': {
    label: 'Docker Desktop', platforms: ['darwin', 'win32', 'linux'],
    memory: 'Runs a Linux VM (WSL 2 on Windows); its memory limit is set in Settings › Resources. Plan for several GB while it runs.',
    links: {
      darwin: 'https://docs.docker.com/desktop/setup/install/mac-install/',
      win32: 'https://docs.docker.com/desktop/setup/install/windows-install/',
      linux: 'https://docs.docker.com/desktop/setup/install/linux/',
    },
  },
  colima: {
    label: 'Colima', platforms: ['darwin', 'linux'],
    memory: 'Lima VM with 2 CPUs and 2 GiB memory by default (colima start --memory changes it). Uses the docker CLI.',
    links: { darwin: 'https://github.com/abiosoft/colima#installation', linux: 'https://github.com/abiosoft/colima#installation' },
  },
  'rancher-desktop': {
    label: 'Rancher Desktop', platforms: ['darwin', 'win32', 'linux'],
    memory: 'Runs a VM (WSL 2 on Windows). Choose the dockerd (moby) engine for the docker CLI and turn off Kubernetes to save memory.',
    links: { darwin: 'https://docs.rancherdesktop.io/getting-started/installation', win32: 'https://docs.rancherdesktop.io/getting-started/installation', linux: 'https://docs.rancherdesktop.io/getting-started/installation' },
  },
  podman: {
    label: 'Podman', platforms: ['darwin', 'win32', 'linux'],
    memory: 'Linux: runs natively without a VM. macOS and Windows: a Podman machine VM with 2 GiB memory by default. This workbench talks to its Docker-compatible API through the docker CLI.',
    links: { darwin: 'https://podman.io/docs/installation', win32: 'https://podman.io/docs/installation', linux: 'https://podman.io/docs/installation' },
  },
  'docker-engine': {
    label: 'Docker Engine', platforms: ['linux'],
    memory: 'Runs natively on Linux without a VM; only the daemon and your containers use memory.',
    links: { linux: 'https://docs.docker.com/engine/install/' },
  },
  wsl: {
    label: 'Docker Engine in WSL 2', platforms: ['win32'],
    memory: 'Uses the WSL 2 VM, which may take up to half of Windows memory by default (.wslconfig sets a limit).',
    links: { win32: 'https://learn.microsoft.com/windows/wsl/install' },
  },
  unknown: { label: 'Unknown provider', platforms: [], memory: '', links: {} },
};

const providerLabel = (id) => (catalog[id] ?? catalog.unknown).label;

/** The real machine, seen through the small interface every detector uses (fixtures implement the same one). */
function realHost({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const stat = (target) => { try { return fs.statSync(target); } catch { return null; } };
  const p = platform === 'win32' ? path.win32 : path.posix;
  const extra = platform === 'darwin' ? ['/usr/local/bin', '/opt/homebrew/bin'] : platform === 'linux' ? ['/usr/local/bin', '/usr/bin', '/home/linuxbrew/.linuxbrew/bin'] : [];
  const searchPath = [...new Set([...String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':'), ...extra])].filter((entry) => entry && p.isAbsolute(entry));
  const host = {
    platform, env, home, isolated: false, uid: typeof process.getuid === 'function' ? process.getuid() : null,
    exists: (target) => Boolean(target && stat(target)),
    isSocket: (target) => Boolean(target && stat(target)?.isSocket()),
    isExecutable(target) {
      if (!target || !stat(target)?.isFile()) return false;
      if (platform === 'win32') return true;
      try { fs.accessSync(target, fs.constants.X_OK); return true; } catch { return false; }
    },
    // A stopped engine leaves its socket symlink dangling (/var/run/docker.sock -> ~/.orbstack/run/docker.sock), so
    // follow links by hand when the full path cannot be resolved; the link target still names the provider.
    realpath(target) {
      try { return fs.realpathSync(target); } catch { /* dangling or missing */ }
      let current = target;
      for (let depth = 0; depth < 8; depth++) {
        let next;
        try { next = fs.readlinkSync(current); } catch { return depth ? current : null; }
        current = path.resolve(path.dirname(current), next);
      }
      return current;
    },
    list: (target) => { try { return fs.readdirSync(target, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch { return []; } },
    which(name) {
      for (const directory of searchPath) {
        for (const extension of platform === 'win32' ? ['.exe', '.cmd', ''] : ['']) {
          const candidate = p.join(directory, name + extension);
          if (host.isExecutable(candidate)) return candidate;
        }
      }
      return null;
    },
  };
  return host;
}

function pathApi(host) {
  return host.platform === 'win32' ? path.win32 : path.posix;
}

/** System locations are skipped on an isolated (test) host so a simulated machine never sees the real one. */
function system(host, ...candidates) {
  return host.isolated ? [] : candidates.filter(Boolean);
}

function firstExecutable(host, candidates) {
  return candidates.filter(Boolean).find((entry) => host.isExecutable(entry)) ?? null;
}

function firstExisting(host, candidates) {
  return candidates.filter(Boolean).find((entry) => host.exists(entry)) ?? null;
}

function pipePath(endpoint) {
  return `\\\\.\\pipe\\${endpoint.replace(/^npipe:\/\/\/\/\.\/pipe\//, '')}`;
}

/** Whether something listens at the endpoint: a Unix socket file or a Windows named pipe. */
function endpointPresent(host, endpoint) {
  if (endpoint.startsWith('unix://')) return host.isSocket(endpoint.slice('unix://'.length));
  if (endpoint.startsWith('npipe://')) return host.exists(pipePath(endpoint));
  return false;
}

function runtimeDir(host) {
  return host.env.XDG_RUNTIME_DIR || (host.uid !== null && host.uid !== undefined ? `/run/user/${host.uid}` : null);
}

/** Docker CLI locations per platform, including the ones provider apps install outside PATH. */
function dockerCliCandidates(host = realHost()) {
  const p = pathApi(host);
  const { home, env } = host;
  if (host.platform === 'darwin') {
    return [
      ...system(host, '/usr/local/bin/docker', '/opt/homebrew/bin/docker', '/Applications/Docker.app/Contents/Resources/bin/docker',
        '/Applications/OrbStack.app/Contents/MacOS/xbin/docker', '/Applications/Rancher Desktop.app/Contents/Resources/resources/darwin/bin/docker'),
      p.join(home, '.orbstack', 'bin', 'docker'), p.join(home, '.docker', 'bin', 'docker'), p.join(home, '.rd', 'bin', 'docker'),
    ];
  }
  if (host.platform === 'win32') {
    return [
      env.ProgramFiles && p.join(env.ProgramFiles, 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'),
      env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Programs', 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin', 'docker.exe'),
      env.ProgramFiles && p.join(env.ProgramFiles, 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin', 'docker.exe'),
      p.join(home, '.rd', 'bin', 'docker.exe'),
    ].filter(Boolean);
  }
  return [...system(host, '/usr/bin/docker', '/usr/local/bin/docker'), p.join(home, '.rd', 'bin', 'docker'), p.join(home, 'bin', 'docker')];
}

/** The docker CLI to run: PATH first, then the known install locations. */
function findDockerCli(host = realHost()) {
  return host.which('docker') ?? firstExecutable(host, dockerCliCandidates(host));
}

function colimaHomes(host) {
  const p = pathApi(host);
  if (host.env.COLIMA_HOME) return [host.env.COLIMA_HOME];
  return [p.join(host.home, '.colima'), p.join(host.env.XDG_CONFIG_HOME || p.join(host.home, '.config'), 'colima')];
}

/** What is installed for a provider: an app bundle/executable, its CLI and (Linux) its service. */
function installation(id, host) {
  const p = pathApi(host);
  const { home, env, platform } = host;
  const none = { installed: false, app: null, cli: null };
  const found = (app, cli, extra = {}) => ({ installed: Boolean(app || cli), app: app ?? null, cli: cli ?? null, ...extra });
  if (!(catalog[id]?.platforms ?? []).includes(platform)) return none;
  switch (id) {
    case 'orbstack': {
      const app = firstExisting(host, [...system(host, '/Applications/OrbStack.app'), p.join(home, 'Applications', 'OrbStack.app')]);
      const cli = host.which('orb') ?? firstExecutable(host, [...system(host, '/usr/local/bin/orb', '/opt/homebrew/bin/orb'), p.join(home, '.orbstack', 'bin', 'orb'), app && p.join(app, 'Contents', 'MacOS', 'bin', 'orb')]);
      return found(app, cli);
    }
    case 'docker-desktop': {
      if (platform === 'darwin') return found(firstExisting(host, [...system(host, '/Applications/Docker.app'), p.join(home, 'Applications', 'Docker.app')]), null);
      if (platform === 'win32') return found(firstExisting(host, [env.ProgramFiles && p.join(env.ProgramFiles, 'Docker', 'Docker', 'Docker Desktop.exe')]), null);
      const app = firstExisting(host, system(host, '/opt/docker-desktop/bin/com.docker.backend', '/usr/lib/systemd/user/docker-desktop.service'));
      return found(app, null);
    }
    case 'colima':
      return found(null, host.which('colima') ?? firstExecutable(host, [...system(host, '/usr/local/bin/colima', '/opt/homebrew/bin/colima', '/home/linuxbrew/.linuxbrew/bin/colima'), p.join(home, '.local', 'bin', 'colima')]));
    case 'rancher-desktop': {
      if (platform === 'darwin') {
        const app = firstExisting(host, [...system(host, '/Applications/Rancher Desktop.app'), p.join(home, 'Applications', 'Rancher Desktop.app')]);
        return found(app, firstExecutable(host, [p.join(home, '.rd', 'bin', 'rdctl'), app && p.join(app, 'Contents', 'Resources', 'resources', 'darwin', 'bin', 'rdctl')]));
      }
      if (platform === 'win32') {
        const roots = [env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Programs', 'Rancher Desktop'), env.ProgramFiles && p.join(env.ProgramFiles, 'Rancher Desktop')].filter(Boolean);
        const app = firstExisting(host, roots.map((root) => p.join(root, 'Rancher Desktop.exe')));
        return found(app, firstExecutable(host, [p.join(home, '.rd', 'bin', 'rdctl.exe'), ...roots.map((root) => p.join(root, 'resources', 'resources', 'win32', 'bin', 'rdctl.exe'))]));
      }
      const app = firstExisting(host, system(host, '/opt/rancher-desktop/rancher-desktop'));
      return found(app, firstExecutable(host, [p.join(home, '.rd', 'bin', 'rdctl'), ...system(host, '/opt/rancher-desktop/resources/resources/linux/bin/rdctl')]));
    }
    case 'podman': {
      if (platform === 'win32') return found(null, host.which('podman') ?? firstExecutable(host, [env.ProgramFiles && p.join(env.ProgramFiles, 'RedHat', 'Podman', 'podman.exe')]));
      return found(null, host.which('podman') ?? firstExecutable(host, system(host, '/opt/podman/bin/podman', '/usr/local/bin/podman', '/opt/homebrew/bin/podman', '/usr/bin/podman')));
    }
    case 'docker-engine': {
      const dockerd = host.which('dockerd') ?? firstExecutable(host, system(host, '/usr/bin/dockerd', '/usr/local/bin/dockerd'));
      const rootless = host.which('dockerd-rootless.sh') ?? firstExecutable(host, [p.join(home, 'bin', 'dockerd-rootless.sh')]);
      return found(dockerd ?? rootless, null, { rootless });
    }
    case 'wsl':
      return found(firstExisting(host, [p.join(env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe')]), null);
    default:
      return none;
  }
}

/**
 * Candidate endpoints for a provider. Entries sharing a `group` are alternatives for the same engine (the first present
 * one is used); different groups are different engines (Colima profiles, Podman machines, rootful and rootless daemons).
 */
function endpoints(id, host, { machines = null } = {}) {
  const p = pathApi(host);
  const { home, platform } = host;
  const unix = (file) => `unix://${file}`;
  switch (id) {
    case 'orbstack':
      return platform === 'darwin' ? [{ endpoint: unix(p.join(home, '.orbstack', 'run', 'docker.sock')), group: 'default' }] : [];
    case 'docker-desktop':
      if (platform === 'darwin') return [{ endpoint: unix(p.join(home, '.docker', 'run', 'docker.sock')), group: 'default' }];
      if (platform === 'linux') return [{ endpoint: unix(p.join(home, '.docker', 'desktop', 'docker.sock')), group: 'default' }];
      return [{ endpoint: 'npipe:////./pipe/dockerDesktopLinuxEngine', group: 'default' }, { endpoint: 'npipe:////./pipe/docker_engine', group: 'default' }];
    case 'colima': {
      if (platform === 'win32') return [];
      const profiles = new Map([['default', colimaHomes(host)[0]]]);
      for (const root of colimaHomes(host)) {
        for (const name of host.list(root)) {
          if (!name.startsWith('_') && !name.startsWith('.') && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name) && !profiles.has(name)) profiles.set(name, root);
        }
        if (host.list(root).includes('default')) profiles.set('default', root);
      }
      return [...profiles].map(([profile, root]) => ({ endpoint: unix(p.join(root, profile, 'docker.sock')), group: profile, profile }));
    }
    case 'rancher-desktop':
      return platform === 'win32' ? [{ endpoint: 'npipe:////./pipe/docker_engine', group: 'default' }] : [{ endpoint: unix(p.join(home, '.rd', 'docker.sock')), group: 'default' }];
    case 'podman': {
      if (platform === 'linux') {
        const runtime = runtimeDir(host);
        return [
          ...(runtime ? [{ endpoint: unix(`${runtime}/podman/podman.sock`), group: 'rootless', mode: 'rootless' }] : []),
          { endpoint: unix('/run/podman/podman.sock'), group: 'rootful', mode: 'rootful' },
        ];
      }
      if (machines?.length) {
        return machines.flatMap((machine) => {
          const target = platform === 'win32' ? machine.pipe : machine.socket;
          if (!target) return [];
          const endpoint = platform === 'win32' ? `npipe:////./pipe/${target.replace(/^\\\\\.\\pipe\\/, '')}` : unix(target);
          return [{ endpoint, group: machine.name, machine: machine.name }];
        });
      }
      if (platform === 'win32') return [{ endpoint: 'npipe:////./pipe/podman-machine-default', group: 'podman-machine-default', machine: null }];
      const share = p.join(home, '.local', 'share', 'containers', 'podman', 'machine');
      return [
        { endpoint: unix(p.join(share, 'podman.sock')), group: 'podman-machine-default', machine: null },
        { endpoint: unix(p.join(share, 'qemu', 'podman.sock')), group: 'podman-machine-default', machine: null },
        ...(host.env.TMPDIR ? [{ endpoint: unix(p.join(host.env.TMPDIR, 'podman', 'podman-machine-default-api.sock')), group: 'podman-machine-default', machine: null }] : []),
      ];
    }
    case 'docker-engine': {
      if (platform !== 'linux') return [];
      const runtime = runtimeDir(host);
      return [
        { endpoint: unix('/var/run/docker.sock'), group: 'rootful', mode: 'rootful' },
        ...(runtime ? [{ endpoint: unix(`${runtime}/docker.sock`), group: 'rootless', mode: 'rootless' }] : []),
      ];
    }
    default:
      return [];
  }
}

/** Recognise the provider behind a local socket or named pipe. `installed` disambiguates the shared Windows pipe. */
function detectProvider(endpoint, resolve = (target) => fs.realpathSync(target), platform = process.platform, installed = null) {
  const host = String(endpoint ?? '');
  let target = host.replace(/^unix:\/\//, '');
  if (host.startsWith('unix://')) {
    try { target = resolve(target) ?? target; } catch { /* a missing socket keeps its configured path */ }
  }
  const text = `${host} ${target}`;
  if (/\.orbstack/i.test(text)) return 'orbstack';
  if (/colima/i.test(text)) return 'colima';
  if (/\.rd[/\\]|rancher/i.test(text)) return 'rancher-desktop';
  if (/podman/i.test(text)) return 'podman';
  if (/\.docker[/\\]run[/\\]docker\.sock|dockerDesktop|docker-desktop|\.docker[/\\]desktop/i.test(text)) return 'docker-desktop';
  if (/pipe\/docker_engine$/i.test(host)) {
    const list = installed ? [...installed] : null;
    return list && list.includes('rancher-desktop') && !list.includes('docker-desktop') ? 'rancher-desktop' : 'docker-desktop';
  }
  if (platform === 'linux' && host.startsWith('unix://')) return 'docker-engine';
  return 'unknown';
}

/** Read details an endpoint implies: Colima profile, rootless or rootful daemon. */
function endpointTraits(provider, endpoint) {
  const traits = {};
  if (provider === 'colima') traits.profile = /colima[/\\]([^/\\]+)[/\\]docker\.sock$/.exec(endpoint)?.[1] ?? 'default';
  if (provider === 'docker-engine' || provider === 'podman') traits.mode = /\/run\/user\/\d+\//.test(endpoint) ? 'rootless' : 'rootful';
  return traits;
}

/** Parse `podman machine inspect` JSON into machines with their API socket or pipe. */
function parsePodmanMachines(text) {
  let rows;
  try { rows = JSON.parse(String(text ?? '').trim() || '[]'); } catch { return []; }
  return (Array.isArray(rows) ? rows : []).flatMap((row) => {
    const name = typeof row?.Name === 'string' ? row.Name : null;
    if (!name || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name)) return [];
    return [{
      name, state: typeof row.State === 'string' ? row.State.toLowerCase() : null,
      socket: row.ConnectionInfo?.PodmanSocket?.Path ?? null, pipe: row.ConnectionInfo?.PodmanPipe?.Path ?? null,
    }];
  });
}

/** Parse `wsl.exe --list --verbose`, which prints UTF-16 text (seen as NUL-separated characters through a UTF-8 decoder). */
function parseWslList(text) {
  const lines = String(text ?? '').replace(/\u0000/g, '').replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  return lines.slice(1).flatMap((line) => {
    const trimmed = line.trim();
    const match = /^(.+?)\s+(\S+)\s+(\d+)$/.exec(trimmed.replace(/^\*\s*/, ''));
    if (!match) return [];
    return [{ name: match[1], default: trimmed.startsWith('*'), state: match[2].toLowerCase(), version: Number(match[3]) }];
  });
}

const shellQuote = (value) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `"${value.replace(/(["\\$`])/g, '\\$1')}"`);
const run = (file, args, label, extra = {}) => ({ kind: 'run', file, args, label: label ?? [file, ...args].map(shellQuote).join(' '), ...extra });
const manual = (reason, commands) => ({ kind: 'manual', reason, commands });
const notInstalled = (id, host) => ({ ...manual(`${providerLabel(id)} is not installed on this computer.`, []), link: catalog[id]?.links?.[host.platform] ?? null });

/**
 * How to start a provider's engine. `run` plans are launched by VibeForge without a shell and without elevation;
 * `manual` plans list commands the user runs (for example when root is needed).
 */
function startPlan(id, host, target = {}) {
  const { platform } = host;
  const inst = installation(id, host);
  const p = pathApi(host);
  const systemctl = host.which('systemctl') ?? firstExecutable(host, system(host, '/usr/bin/systemctl', '/bin/systemctl')) ?? 'systemctl';
  const open = '/usr/bin/open';
  switch (id) {
    case 'orbstack':
      if (inst.cli) return run(inst.cli, ['start'], 'orb start', { timeoutMs: 180000 });
      if (inst.app) return run(open, ['-a', inst.app], 'open -a OrbStack', { timeoutMs: 180000, launchesApp: true });
      return notInstalled(id, host);
    case 'docker-desktop':
      if (!inst.app) return notInstalled(id, host);
      if (platform === 'darwin') return run(open, ['-a', inst.app], 'open -a Docker', { timeoutMs: 240000, launchesApp: true });
      if (platform === 'win32') return run(inst.app, [], '"Docker Desktop.exe"', { timeoutMs: 300000, detached: true, launchesApp: true });
      return run(systemctl, ['--user', 'start', 'docker-desktop'], 'systemctl --user start docker-desktop', { timeoutMs: 240000 });
    case 'colima': {
      if (!inst.cli) return notInstalled(id, host);
      const profile = target.profile && target.profile !== 'default' ? target.profile : null;
      return run(inst.cli, ['start', ...(profile ? ['--profile', profile] : [])], `colima start${profile ? ` --profile ${profile}` : ''}`, {
        // The first start downloads a VM image; colima needs limactl and docker from the same install on PATH.
        timeoutMs: 900000, pathDirs: [p.dirname(inst.cli)],
      });
    }
    case 'rancher-desktop':
      if (!inst.app && !inst.cli) return notInstalled(id, host);
      if (platform === 'darwin' && inst.app) return run(open, ['-a', inst.app], 'open -a "Rancher Desktop"', { timeoutMs: 300000, launchesApp: true, note: 'Rancher Desktop must use the dockerd (moby) container engine for the docker CLI.' });
      if (platform === 'win32' && inst.app) return run(inst.app, [], '"Rancher Desktop.exe"', { timeoutMs: 300000, detached: true, launchesApp: true, note: 'Rancher Desktop must use the dockerd (moby) container engine for the docker CLI.' });
      if (inst.cli) return run(inst.cli, ['start'], 'rdctl start', { timeoutMs: 300000, detached: true, launchesApp: true, note: 'Rancher Desktop must use the dockerd (moby) container engine for the docker CLI.' });
      return run(inst.app, [], 'rancher-desktop', { timeoutMs: 300000, detached: true, launchesApp: true });
    case 'podman': {
      if (!inst.cli) return notInstalled(id, host);
      if (platform === 'linux') {
        if (target.mode === 'rootful') {
          return manual('The rootful Podman socket is a system service; starting it needs administrator rights, so VibeForge shows the command instead of running it.', [
            { text: 'sudo systemctl enable --now podman.socket', description: 'Start the rootful Podman API socket', privileged: true },
          ]);
        }
        return run(systemctl, ['--user', 'start', 'podman.socket'], 'systemctl --user start podman.socket', { timeoutMs: 60000 });
      }
      if (target.noMachine) {
        return manual('No Podman machine exists yet. Creating one downloads a VM image of about 1 GB, so VibeForge leaves it to you.', [
          { text: 'podman machine init', description: 'Create the default Podman machine (downloads a VM image)', privileged: false },
          { text: 'podman machine start', description: 'Start it', privileged: false },
        ]);
      }
      const machine = target.machine && target.machine !== 'podman-machine-default' ? target.machine : null;
      return run(inst.cli, ['machine', 'start', ...(machine ? [machine] : [])], `podman machine start${machine ? ` ${machine}` : ''}`, { timeoutMs: 600000, pathDirs: [p.dirname(inst.cli)] });
    }
    case 'docker-engine':
      if (target.mode === 'rootless') {
        return run(systemctl, ['--user', 'start', 'docker'], 'systemctl --user start docker', { timeoutMs: 120000 });
      }
      return manual('Docker Engine runs as a system service; starting it needs administrator rights, so VibeForge shows the command instead of running it.', [
        { text: 'sudo systemctl start docker', description: 'Start the Docker service (systemd)', privileged: true },
        { text: 'sudo service docker start', description: 'Without systemd (for example inside WSL or a container)', privileged: true },
      ]);
    case 'wsl': {
      const distro = target.distro || '<distribution>';
      return manual('Docker Engine inside a WSL 2 distribution runs as root in that distribution and is not reachable from Windows apps through a named pipe by default.', [
        { text: `wsl.exe -d ${shellQuote(distro)} -u root -- service docker start`, description: 'Start Docker Engine inside the distribution', privileged: true },
      ]);
    }
    default:
      return manual('VibeForge does not recognise which engine serves this endpoint, so it cannot start it. Start your Docker engine from its own app or service manager, or choose another engine below.', []);
  }
}

/** A renderer-safe summary of a start plan (no executable paths). */
function planSummary(plan) {
  if (!plan) return null;
  if (plan.kind !== 'manual') return { kind: 'run', label: plan.label, launchesApp: Boolean(plan.launchesApp), note: plan.note ?? null };
  return { kind: 'manual', reason: plan.reason, commands: plan.commands, link: plan.link ?? null };
}

/** How to get the docker CLI when an engine is present without it (Colima and Podman rely on it). */
function cliGuidance(platform) {
  if (platform === 'darwin') {
    return { link: 'https://docs.docker.com/engine/install/binaries/', commands: [{ text: 'brew install docker docker-compose', description: 'Homebrew: the docker CLI and Compose plugin, without Docker Desktop', privileged: false }] };
  }
  if (platform === 'win32') {
    return { link: 'https://docs.docker.com/engine/install/binaries/#install-server-and-client-binaries-on-windows', commands: [{ text: 'winget install Docker.DockerCLI', description: 'The docker CLI from the Windows Package Manager', privileged: false }] };
  }
  return {
    link: 'https://docs.docker.com/engine/install/',
    commands: [
      { text: 'sudo apt-get install docker-ce-cli docker-compose-plugin', description: 'Debian/Ubuntu with Docker’s apt repository', privileged: true },
      { text: 'sudo dnf install docker-ce-cli docker-compose-plugin', description: 'Fedora/RHEL with Docker’s dnf repository', privileged: true },
    ],
  };
}

/** Install options in recommended order for this platform: official links and memory notes, never an automatic install. */
function installOptions(platform) {
  return (order[platform] ?? []).filter((id) => id !== 'wsl' || platform === 'win32').map((id) => ({
    id, label: catalog[id].label, link: catalog[id].links[platform] ?? null, memory: catalog[id].memory,
  }));
}

async function podmanMachines(host, cli, tool) {
  if (!cli || host.platform === 'linux' || !tool) return null;
  try {
    const listed = JSON.parse(String(await tool(cli, ['machine', 'list', '--format', 'json'], { timeout: 8000 })).trim() || '[]');
    const names = (Array.isArray(listed) ? listed : []).map((row) => row?.Name).filter((name) => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.*-]{0,127}$/.test(name)).map((name) => name.replace(/\*$/, ''));
    if (!names.length) return [];
    return parsePodmanMachines(await tool(cli, ['machine', 'inspect', ...names.slice(0, 16)], { timeout: 8000 }));
  } catch {
    return null;
  }
}

async function wslDistributions(host, wsl, tool) {
  if (!wsl || host.platform !== 'win32' || !tool) return null;
  try { return parseWslList(await tool(wsl, ['--list', '--verbose'], { timeout: 8000, encoding: 'utf16le' })); } catch { return null; }
}

/**
 * Inspect every provider for this platform. `tool(file, args, options)` runs read-only list/inspect commands (Podman
 * machines, WSL distributions) and resolves stdout.
 */
async function discover(host = realHost(), tool = null) {
  const providers = [];
  let wsl = null;
  for (const id of order[host.platform] ?? []) {
    const inst = installation(id, host);
    let machines = null;
    if (id === 'podman') machines = await podmanMachines(host, inst.cli, tool);
    if (id === 'wsl') wsl = await wslDistributions(host, inst.app, tool);
    const candidates = endpoints(id, host, { machines }).map((entry) => ({ ...entry, present: endpointPresent(host, entry.endpoint) }))
      // Offer a rootless Docker daemon only when rootless Docker is set up, and the rootful Podman socket only when it exists.
      .filter((entry) => entry.present || !((id === 'docker-engine' && entry.mode === 'rootless' && !inst.rootless) || (id === 'podman' && entry.mode === 'rootful')));
    providers.push({ id, label: catalog[id].label, ...inst, machines, endpoints: candidates });
  }
  return { platform: host.platform, providers, wsl };
}

/** One endpoint per engine group: the first present candidate, otherwise the first candidate. */
function groupEndpoints(provider) {
  const groups = new Map();
  for (const entry of provider.endpoints) {
    const current = groups.get(entry.group);
    if (!current || (!current.present && entry.present)) groups.set(entry.group, entry);
  }
  return [...groups.values()];
}

/** VibeForge-only target name for a detected engine without a Docker context. `@` can never start a Docker context name. */
function detectedName(provider, entry) {
  const base = `@${provider}`;
  const suffix = provider === 'colima' ? (entry.profile && entry.profile !== 'default' ? entry.profile : '')
    : provider === 'podman' ? (entry.mode === 'rootful' ? 'rootful' : entry.machine && entry.machine !== 'podman-machine-default' ? entry.machine : '')
      : provider === 'docker-engine' ? (entry.mode === 'rootless' ? 'rootless' : '') : '';
  return `${base}${suffix ? `-${suffix.toLowerCase().replace(/[^a-z0-9._-]/g, '-')}` : ''}`.slice(0, 120);
}

/** Resolve a detected `@engine` name straight from the machine (used where no workbench detection is cached). */
async function resolveDetected(name, host = realHost(), tool = runTool) {
  const discovery = await discover(host, tool);
  for (const entry of discovery.providers) {
    for (const candidate of groupEndpoints(entry)) {
      if (detectedName(entry.id, candidate) === name && (entry.installed || candidate.present)) {
        return { endpoint: candidate.endpoint, provider: entry.id, profile: candidate.profile, mode: candidate.mode, machine: candidate.machine };
      }
    }
  }
  return null;
}

/** Run a read-only helper tool (Podman machine list, WSL list) without a shell and resolve its stdout. */
function runTool(file, args, { timeout = 8000, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 1024 * 1024, windowsHide: true, encoding }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}

// ---------------------------------------------------------------------------------------------- Inventory

/** The docker CLI: PATH first, then the locations provider apps install it to (OrbStack, Docker Desktop, Rancher Desktop…). */
function dockerExecutable() {
  return findDockerCli() || 'docker';
}

async function execDocker(args) {
  try {
    const env = { ...process.env };
    for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'DOCKER_TLS']) {
      delete env[key];
    }
    const { stdout } = await execute(dockerExecutable(), args, {
      env, timeout: 8000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
    });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('The Docker CLI is unavailable. Install a Docker-compatible engine with its CLI.');
    if (error.killed) throw new Error('The Docker command timed out. Check your selected engine.');
    const text = String(error.stderr || '');
    if (/permission denied|access is denied/i.test(text)) throw new Error('Your account cannot access the selected Docker engine.');
    if (/Cannot connect|Is the docker daemon running|could not connect|connection refused|no such file or directory/i.test(text)) {
      throw new Error('The selected Docker engine is offline. Start it and refresh.');
    }
    throw new Error('Docker could not complete the requested inspection. Refresh the context and try again.');
  }
}

function parseJson(output) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error('Docker returned an unreadable response.');
  }
}

function parseLines(output) {
  return output.trim().split('\n').filter(Boolean).map(parseJson);
}

function connectionType(host) {
  if (typeof host === 'string' && (host.startsWith('unix://') || host.startsWith('npipe://'))) return 'local';
  if (typeof host === 'string' && host.startsWith('ssh://')) return 'ssh';
  return 'other';
}

function composeIdentity(project, service) {
  if (typeof project !== 'string' || !composeProjectName.test(project)) return null;
  return {
    project,
    service: typeof service === 'string' && composeServiceName.test(service) ? service : null,
  };
}

function portBindings(value, allowAutomatic = false) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((binding) => {
    const { HostIp, HostPort } = binding ?? {};
    if (HostIp !== '' && !isIP(HostIp ?? '')) return [];
    if (allowAutomatic && HostPort === '') return [{ address: HostIp, port: null }];
    const port = Number(HostPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
    return [{ address: HostIp, port }];
  });
}

function inspectPorts(container) {
  const published = container.NetworkSettings?.Ports ?? {};
  const declared = container.Config?.ExposedPorts ?? {};
  const configured = container.HostConfig?.PortBindings ?? {};
  const exposed = new Set([...Object.keys(declared), ...Object.keys(published), ...Object.keys(configured)]);

  return [...exposed].flatMap((key) => {
    const match = /^(\d{1,5})\/(tcp|udp|sctp)$/.exec(key);
    if (!match) return [];
    const containerPort = Number(match[1]);
    if (containerPort < 1 || containerPort > 65535) return [];
    const hosts = portBindings(published[key]);
    const configuredHosts = portBindings(configured[key], true);
    if (!configuredHosts.length && container.HostConfig?.PublishAllPorts && Object.hasOwn(declared, key)) {
      configuredHosts.push({ address: '', port: null });
    }
    return [{ containerPort, protocol: match[2], hosts, configuredHosts }];
  }).sort((a, b) => a.containerPort - b.containerPort || a.protocol.localeCompare(b.protocol));
}

function makeInventory(docker = execDocker, detected = (name) => resolveDetected(name)) {
  async function contexts() {
    return parseLines(await docker(['context', 'ls', '--format', '{{json .}}']))
      .filter((item) => contextName.test(item.Name ?? ''))
      .map((item) => ({ name: item.Name, current: item.Current === true || item.Current === '*', transport: connectionType(item.DockerEndpoint) }));
  }

  async function localEndpoint(name) {
    // A VPS engine behind VibeForge's own SSH tunnel (docker-ssh-socket.cjs); the socket is local and private.
    if (typeof name === 'string' && require('./docker-ssh-socket.cjs').vpsContext.test(name)) return require('./docker-ssh-socket.cjs').vpsEndpoint(name).endpoint;
    if (typeof name === 'string' && detectedTarget.test(name)) {
      const target = await detected(name);
      if (!target || connectionType(target.endpoint) !== 'local') throw new Error('That engine is no longer detected on this computer.');
      return target.endpoint;
    }
    if (typeof name !== 'string' || !contextName.test(name)) throw new Error('Select a valid Docker context.');
    const target = parseJson(await docker(['context', 'inspect', name, '--format', '{{json .Endpoints.docker}}']));
    if (connectionType(target?.Host) !== 'local') throw new Error('This inventory accepts Unix sockets and Windows named pipes.');
    return target.Host;
  }

  async function containers(context) {
    const endpoint = await localEndpoint(context);
    const rows = parseLines(await docker(['--host', endpoint, 'container', 'ls', '--all', '--no-trunc', '--format', `{${containerListFormat}}`]));
    return rows.filter((item) => typeof item?.ID === 'string' && containerId.test(item.ID)).map((item) => ({
      id: item.ID, name: item.Names, image: item.Image,
      state: item.State, status: item.Status, ports: item.Ports,
      compose: composeIdentity(item.ComposeProject, item.ComposeService),
    }));
  }

  async function inspect(context, id) {
    if (typeof id !== 'string' || !containerId.test(id)) throw new Error('Select a valid container.');
    const endpoint = await localEndpoint(context);
    const [container] = parseJson(await docker(['--host', endpoint, 'container', 'inspect', id]));
    if (!container?.Id?.startsWith(id)) throw new Error('That container is no longer in the selected context.');
    return {
      id: container.Id, name: container.Name?.replace(/^\//, ''), image: container.Config?.Image,
      state: container.State?.Status, health: container.State?.Health?.Status,
      created: container.Created, started: container.State?.StartedAt, restarts: container.RestartCount,
      compose: composeIdentity(container.Config?.Labels?.['com.docker.compose.project'], container.Config?.Labels?.['com.docker.compose.service']),
      ports: inspectPorts(container),
      usesHostNetwork: container.HostConfig?.NetworkMode === 'host',
      networks: Object.keys(container.NetworkSettings?.Networks ?? {}),
      mounts: (container.Mounts ?? []).map((mount) => ({ type: mount.Type, destination: mount.Destination, writable: mount.RW })),
    };
  }

  return { contexts, containers, inspect };
}

module.exports = {
  makeInventory, dockerExecutable,
  // Provider catalog
  runTool, resolveDetected,
  ids, order, catalog, providerLabel, realHost, dockerCliCandidates, findDockerCli, installation, endpoints, endpointPresent,
  detectProvider, endpointTraits, parsePodmanMachines, parseWslList, startPlan, planSummary, cliGuidance, installOptions, discover,
  groupEndpoints, detectedName, pipePath,
};
