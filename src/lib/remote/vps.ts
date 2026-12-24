import { connectSsh, execSsh } from './ssh.ts';
import type { VpsProfile } from './profiles';
import { metricsCommand, parseMetrics, parseProcesses, processListCommand, signalCommand } from './remote-parse.ts';

async function withSsh<T>(profile: VpsProfile, requestSignal: AbortSignal, timeout: number, work: (connection: Awaited<ReturnType<typeof connectSsh>>, signal: AbortSignal) => Promise<T>) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(timeout)]);
  const connection = await connectSsh(profile, signal);
  try { return await work(connection, signal); }
  finally { connection.end(); }
}

export function getVpsMetrics(profile: VpsProfile, requestSignal: AbortSignal) {
  return withSsh(profile, requestSignal, 12000, async (connection, signal) => {
    const { stdout } = await execSsh(connection, metricsCommand, signal, 65536);
    if (!stdout.includes('HOST\n')) throw new Error('The server could not read system metrics.');
    return parseMetrics(stdout);
  });
}

export function listVpsProcesses(profile: VpsProfile, requestSignal: AbortSignal) {
  return withSsh(profile, requestSignal, 12000, async (connection, signal) => {
    const { code, stdout, stderr } = await execSsh(connection, processListCommand, signal, 2 << 20);
    const processes = parseProcesses(stdout);
    if (code && !processes.length) throw new Error(stderr.trim() || 'The server could not list processes.');
    return { processes, truncated: processes.length >= 4000 };
  });
}

/** Run one bounded non-interactive command as the saved SSH user. The caller is responsible for approval. */
export function runVpsCommand(profile: VpsProfile, command: string, requestSignal: AbortSignal) {
  const value = command.trim();
  if (!value) throw new Error('Enter a command to run on the server.');
  if (value.length > 4000) throw new Error('Commands are limited to 4,000 characters.');
  if (value.includes('\0')) throw new Error('The command contains an invalid character.');
  return withSsh(profile, requestSignal, 30000, async (connection, signal) => {
    const result = await execSsh(connection, `export LC_ALL=C; ${value}`, signal, 256 * 1024);
    return {
      command: value,
      code: result.code,
      stdout: result.stdout.slice(0, 256 * 1024),
      stderr: result.stderr.slice(0, 64 * 1024),
      truncated: result.stdout.length > 256 * 1024 || result.stderr.length > 64 * 1024,
    };
  });
}

/** Send `signal` to one process as the SSH user; the server's own permissions decide whether it is allowed. */
export function signalVpsProcess(profile: VpsProfile, pid: unknown, processSignal: unknown, requestSignal: AbortSignal) {
  const command = signalCommand(pid, processSignal);
  return withSsh(profile, requestSignal, 12000, async (connection, signal) => {
    const { code, stderr } = await execSsh(connection, `export LC_ALL=C; ${command}`, signal);
    if (code) {
      const reason = stderr.trim().replace(/^.*kill:\s*/i, '');
      throw new Error(/not permitted/i.test(reason) ? `The server did not allow signaling process ${pid}: ${reason}`
        : /no such process/i.test(reason) ? `Process ${pid} is no longer running.` : reason || `kill exited with ${code}.`);
    }
    return { pid, signal: processSignal };
  });
}
