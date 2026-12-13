import { connectSsh } from './ssh';
import type { VpsProfile } from './profiles';

const metricsCommand = [
  'export LC_ALL=C',
  "printf 'HOST\\n'; hostname",
  "printf 'KERNEL\\n'; uname -srmo",
  "printf 'OS\\n'; awk -F= '$1 == \"PRETTY_NAME\" {gsub(/\"/,\"\",$2); print $2; exit}' /etc/os-release",
  "printf 'CPU\\n'; getconf _NPROCESSORS_ONLN; awk -F ': *' '/^(model name|Hardware)/ {print $2; exit}' /proc/cpuinfo",
  "printf 'STATS\\n'; head -n 1 /proc/stat; cat /proc/loadavg; cat /proc/uptime",
  "printf 'MEMORY\\n'; awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/ {print $1, $2}' /proc/meminfo",
  "printf 'DISK\\n'; df -kP / | tail -n 1",
  "printf 'PROCESSES\\n'; ps -eo pid,pcpu,pmem,comm --sort=-pcpu | head -n 13",
].join('\n');

export async function getVpsMetrics(profile: VpsProfile, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(12000)]);
  const connection = await connectSsh(profile, signal);
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      connection.exec(metricsCommand, (error, stream) => {
        if (error) return reject(error);
        let text = '';
        stream.setEncoding('utf8').on('data', (value: string) => { text = (text + value).slice(0, 16384); });
        stream.on('error', reject);
        stream.once('close', (code: number) => code ? reject(new Error('The server could not read system metrics.')) : resolve(text));
      });
    });
    const groups = Object.fromEntries(raw.trim().split(/(?:^|\n)(HOST|KERNEL|OS|CPU|STATS|MEMORY|DISK|PROCESSES)\n/)
      .slice(1).flatMap((value, index, parts) => index % 2 === 0 ? [[value, parts[index + 1].trim().split('\n')]] : []));
    const [cpu, load, uptime] = groups.STATS ?? [];
    const counters = cpu?.split(/\s+/).slice(1, 9).map(Number) || [];
    const memory = Object.fromEntries((groups.MEMORY ?? []).map((line) => line.replace(':', '').split(/\s+/)));
    const disk = groups.DISK?.[0]?.split(/\s+/);
    return {
      hostname: groups.HOST?.[0], kernel: groups.KERNEL?.[0], os: groups.OS?.[0], cores: Number(groups.CPU?.[0]) || 0,
      cpuModel: groups.CPU?.[1], uptime: Number(uptime?.split(' ')[0]) || 0,
      cpuTotal: counters.reduce((sum, value) => sum + value, 0), cpuIdle: (counters[3] || 0) + (counters[4] || 0),
      load: load?.split(/\s+/).slice(0, 3) || [],
      memory: { total: Number(memory.MemTotal) || 0, available: Number(memory.MemAvailable) || 0 },
      swap: { total: Number(memory.SwapTotal) || 0, available: Number(memory.SwapFree) || 0 },
      disk: { total: Number(disk?.[1]) || 0, available: Number(disk?.[3]) || 0 },
      processes: (groups.PROCESSES ?? []).slice(1).map((line) => {
        const [pid, cpu, memory, ...name] = line.trim().split(/\s+/);
        return { pid, cpu, memory, name: name.join(' ') };
      }),
    };
  } finally {
    connection.end();
  }
}
