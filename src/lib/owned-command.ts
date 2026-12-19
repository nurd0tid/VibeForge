import { spawn, type ChildProcess } from 'node:child_process';
import { childEnvironment } from './child-env.ts';

// Shell commands VibeForge starts for an agent or a check. Each runs in its own process group, so stopping one also
// stops everything it started, and none is left behind when the app's server exits.
const runtime = globalThis as typeof globalThis & { vibeForgeOwnedCommands?: Set<ChildProcess> };
const live = runtime.vibeForgeOwnedCommands ??= (() => {
  const set = new Set<ChildProcess>();
  process.once('exit', () => { for (const child of set) kill(child); });
  return set;
})();

/**
 * Runs the command ($1) beside a small watcher that waits on a pipe only this server holds. When the server is gone,
 * however it ended, the pipe closes and the watcher kills the whole process group. Windows has no such pipe here.
 */
const GUARDED = `{ read -r _ <&3; kill -KILL 0; } >/dev/null 2>&1 &
watcher=$!
/bin/sh -c "$1" 3<&-
code=$?
{ kill "$watcher"; wait "$watcher"; } 2>/dev/null
exit $code`;

function kill(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    taskkill.once('error', () => child.kill());
    taskkill.unref();
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
}

/** Runs a shell command in `cwd` and returns its (shortened) output; rejects on failure, timeout or abort. */
export function runOwnedCommand(command: string, cwd: string, signal: AbortSignal, onOutput: (text: string) => void = () => {}, timeoutMs = 120000): Promise<string> {
  signal.throwIfAborted();
  const env = childEnvironment();
  const child: ChildProcess = process.platform === 'win32'
    ? spawn('powershell.exe', ['-NoLogo', '-NonInteractive', '-Command', command], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    : spawn('/bin/sh', ['-c', GUARDED, 'sh', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  live.add(child);
  const stop = () => kill(child);

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const cleanup = () => {
      live.delete(child);
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(0, 4000);
      onOutput(chunk);
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(0, 4000);
      onOutput(chunk);
    });
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('close', (code) => {
      cleanup();
      if (signal.aborted) reject(signal.reason);
      else if (timedOut) reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
      else if (code !== 0) reject(new Error(`Command failed (exit code ${code})${stderr ? `\n${stderr}` : ''}`));
      else resolve((stdout + (stderr ? `\nSTDERR: ${stderr}` : '')).slice(0, 4000) || '(no output)');
    });
  });
}
