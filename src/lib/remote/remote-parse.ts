// Pure parsing and validation for the SSH/VPS workbench: remote metrics, process lists, signals and SFTP paths.
// No imports, so unit tests load it directly.

export const processSignals = ['TERM', 'INT', 'HUP', 'KILL', 'STOP', 'CONT', 'USR1', 'USR2'] as const;
export type ProcessSignal = typeof processSignals[number];

export interface RemoteProcess { pid: number; ppid: number; user: string; cpu: number; memory: number; elapsed: string; command: string }
export interface RemoteMetrics {
  hostname?: string; kernel?: string; os?: string; cores: number; cpuModel?: string; uptime: number;
  cpuTotal: number; cpuIdle: number; cpuPercent?: number; load: string[];
  memory: { total: number; available: number }; swap: { total: number; available: number }; disk: { total: number; available: number };
  processes: { pid: string; cpu: string; memory: string; name: string }[];
}

const sections = ['HOST', 'KERNEL', 'OS', 'CPU', 'STATS', 'MEMORY', 'DARWIN', 'DISK', 'PROCESSES'] as const;

/**
 * One script for Linux (procfs) and macOS/BSD (sysctl, vm_stat). Sections are printed with a marker line so a missing
 * tool only empties its own section. Process rows use portable `ps -A -o` columns, sorted by CPU.
 */
export const metricsCommand = [
  'export LC_ALL=C',
  "printf 'HOST\\n'; hostname",
  "printf 'KERNEL\\n'; uname -srm",
  'if [ -r /proc/stat ]; then',
  "  printf 'OS\\n'; awk -F= '$1 == \"PRETTY_NAME\" {gsub(/\"/,\"\",$2); print $2; exit}' /etc/os-release 2>/dev/null",
  "  printf 'CPU\\n'; getconf _NPROCESSORS_ONLN; awk -F ': *' '/^(model name|Hardware)/ {print $2; exit}' /proc/cpuinfo",
  "  printf 'STATS\\n'; head -n 1 /proc/stat; cat /proc/loadavg; cat /proc/uptime",
  "  printf 'MEMORY\\n'; awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/ {print $1, $2}' /proc/meminfo",
  'elif command -v getconf >/dev/null 2>&1; then',
  "  printf 'OS\\n'; uname -srm",
  "  printf 'CPU\\n'; getconf _NPROCESSORS_ONLN; uname -m",
  'elif command -v nproc >/dev/null 2>&1; then',
  "  printf 'OS\\n'; uname -srm",
  "  printf 'CPU\\n'; nproc; uname -m",
  'else',
  "  printf 'OS\\n'; if command -v sw_vers >/dev/null 2>&1; then echo \"$(sw_vers -productName) $(sw_vers -productVersion)\"; else uname -s; fi",
  "  printf 'CPU\\n'; sysctl -n hw.ncpu; sysctl -n machdep.cpu.brand_string 2>/dev/null || sysctl -n hw.model",
  "  printf 'DARWIN\\n'; echo \"load $(sysctl -n vm.loadavg)\"; echo \"boot $(sysctl -n kern.boottime)\"; echo \"now $(date +%s)\"",
  '  echo "memsize $(sysctl -n hw.memsize 2>/dev/null || sysctl -n hw.physmem)"; echo "swap $(sysctl -n vm.swapusage 2>/dev/null)"',
  "  echo \"cpu $(ps -A -o pcpu= | awk '{s+=$1} END {print s+0}')\"; vm_stat 2>/dev/null",
  'fi',
  "printf 'DISK\\n'; df -kP / | tail -n 1",
  "printf 'PROCESSES\\n'; if ps --help 2>&1 | grep -q 'Report process status'; then ps -ef | awk 'NR > 1 {print $2, \"0.0\", \"0.0\", $6}' | head -n 12; else ps -e -o pid=,pcpu=,pmem=,comm= | sort -k2 -rn | head -n 12; fi",
].join('\n');

function swapMegabytes(text: string, field: string) {
  const match = new RegExp(`${field} = ([\\d.]+)([KMGT])`).exec(text);
  if (!match) return 0;
  const scale = { K: 1, M: 1024, G: 1024 ** 2, T: 1024 ** 3 }[match[2] as 'K' | 'M' | 'G' | 'T'];
  return Math.round(Number(match[1]) * scale);
}

/** Parse the output of `metricsCommand`. Sizes are KiB. */
export function parseMetrics(raw: string): RemoteMetrics {
  const groups: Record<string, string[]> = {};
  let section: string | undefined;
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    if ((sections as readonly string[]).includes(line)) {
      section = line;
      groups[section] = [];
    } else if (section && line.trim()) {
      groups[section].push(line.trim());
    }
  }
  const disk = groups.DISK?.[0]?.split(/\s+/);
  const metrics: RemoteMetrics = {
    hostname: groups.HOST?.[0], kernel: groups.KERNEL?.[0], os: groups.OS?.[0], cores: Number(groups.CPU?.[0]) || 0,
    cpuModel: groups.CPU?.[1], uptime: 0, cpuTotal: 0, cpuIdle: 0, load: [],
    memory: { total: 0, available: 0 }, swap: { total: 0, available: 0 },
    disk: { total: Number(disk?.[1]) || 0, available: Number(disk?.[3]) || 0 },
    processes: (groups.PROCESSES ?? []).map((line) => {
      const [pid, cpu, memory, ...name] = line.trim().split(/\s+/);
      return { pid, cpu, memory, name: name.join(' ') };
    }).filter((entry) => /^\d+$/.test(entry.pid)),
  };
  if (groups.STATS) {
    const [cpu, load, uptime] = groups.STATS;
    const counters = cpu?.split(/\s+/).slice(1, 9).map(Number) || [];
    const memory = Object.fromEntries((groups.MEMORY ?? []).map((line) => line.replace(':', '').split(/\s+/)));
    metrics.cpuTotal = counters.reduce((sum, value) => sum + (value || 0), 0);
    metrics.cpuIdle = (counters[3] || 0) + (counters[4] || 0);
    metrics.load = load?.split(/\s+/).slice(0, 3) || [];
    metrics.uptime = Number(uptime?.split(' ')[0]) || 0;
    metrics.memory = { total: Number(memory.MemTotal) || 0, available: Number(memory.MemAvailable) || 0 };
    metrics.swap = { total: Number(memory.SwapTotal) || 0, available: Number(memory.SwapFree) || 0 };
  } else if (groups.DARWIN) {
    const lines = groups.DARWIN;
    const value = (key: string) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1) ?? '';
    metrics.load = value('load').replace(/[{}]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
    const boot = Number(/sec = (\d+)/.exec(value('boot'))?.[1]);
    const now = Number(value('now'));
    metrics.uptime = boot && now ? Math.max(0, now - boot) : 0;
    const pageSize = Number(/page size of (\d+) bytes/.exec(lines.join('\n'))?.[1]) || 4096;
    const pages = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(lines.join('\n'))?.[1]) || 0;
    const total = Math.round((Number(value('memsize')) || 0) / 1024);
    const available = Math.round(((pages('Pages free') + pages('Pages inactive') + pages('Pages speculative') + pages('Pages purgeable')) * pageSize) / 1024);
    metrics.memory = { total, available: Math.min(total, available) };
    const swap = value('swap');
    metrics.swap = { total: swapMegabytes(swap, 'total'), available: swapMegabytes(swap, 'free') };
    const busy = Number(value('cpu'));
    if (metrics.cores > 0 && Number.isFinite(busy)) metrics.cpuPercent = Math.max(0, Math.min(100, busy / metrics.cores));
  }
  return metrics;
}

/** Bounded process list with the full command line. */
export const processListCommand = 'ps -ef';

export function parseProcesses(raw: string): RemoteProcess[] {
  const processes: RemoteProcess[] = [];
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const sampled = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s+(.*)$/.exec(line);
    if (sampled) {
      processes.push({ pid: Number(sampled[1]), ppid: Number(sampled[2]), user: sampled[3], cpu: Number(sampled[4]), memory: Number(sampled[5]), elapsed: sampled[6], command: sampled[7].trim() });
      continue;
    }
    const fields = line.trim().split(/\s+/);
    if (fields.length < 6 || !/^\d+$/.test(fields[1]) || !/^\d+$/.test(fields[2])) continue;
    // Linux `ps -ef`: UID PID PPID C STIME TTY TIME CMD. Git for Windows: UID PID PPID TTY STIME COMMAND.
    const linux = /^\d+$/.test(fields[3]);
    const command = fields.slice(linux ? 7 : 5).join(' ');
    if (!command) continue;
    processes.push({
      pid: Number(fields[1]), ppid: Number(fields[2]), user: fields[0], cpu: 0, memory: 0,
      elapsed: linux ? `${fields[5]} ${fields[6]}` : fields[4], command,
    });
  }
  return processes;
}

/** `kill` command for one validated process. PID 0, 1 and negative (process group) targets are refused. */
export function signalCommand(pid: unknown, signal: unknown) {
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 2 || pid > 4194304) throw new Error('Select a valid process ID.');
  if (typeof signal !== 'string' || !(processSignals as readonly string[]).includes(signal)) throw new Error('Select a supported signal.');
  return `kill -s ${signal} ${pid}`;
}

/** Remote SFTP paths use POSIX separators; Windows OpenSSH also accepts a drive-qualified absolute path. */
export function normalizeRemotePath(input: unknown) {
  if (typeof input !== 'string' || !input || input.length > 4096 || /[\0-\x1f\x7f]/.test(input)) throw new Error('Enter a valid remote path.');
  const value = input.replace(/\\/g, '/').replace(/^\/([A-Za-z]:\/)/, '$1');
  const drive = /^([A-Za-z]):(?:\/|$)/.exec(value)?.[1];
  const absolute = value.startsWith('/') || Boolean(drive);
  const parts: string[] = [];
  for (const part of value.slice(drive ? 2 : 0).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
    } else parts.push(part);
  }
  const joined = parts.join('/');
  if (drive) return `${drive}:/${joined}`.replace(/\/$/, ':/');
  return absolute ? `/${joined}` : joined || '.';
}

export function remoteJoin(directory: string, name: string) {
  if (!name || name === '.' || name === '..' || name.includes('/') || /[\0-\x1f\x7f]/.test(name) || name.length > 255) {
    throw new Error('Enter a valid file name.');
  }
  return normalizeRemotePath(`${directory.replace(/\/+$/, '')}/${name}`);
}

export function remoteParent(directory: string) {
  const normalized = normalizeRemotePath(directory);
  if (normalized === '/') return '/';
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? '/' : normalized.slice(0, index);
}
