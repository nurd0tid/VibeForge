import { randomUUID } from 'node:crypto';
import { spawn } from 'node-pty';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { getProfile } from './profiles.ts';
import { connectSsh, openSshShell } from './ssh.ts';
import { childEnvironment } from '../child-env.ts';

type Listener = (output: string | null) => void;
type Session = {
  output: string; listeners: Set<Listener>; closed: boolean;
  send: (value: string) => void; resize: (cols: number, rows: number) => void; stop: () => void;
  expiry?: ReturnType<typeof setTimeout>;
};
const runtime = globalThis as typeof globalThis & { vibeForgeTerminals?: Map<string, Session> };
const terminals = runtime.vibeForgeTerminals ??= new Map<string, Session>();
const maxBacklog = 262144;

function expire(id: string, session: Session) {
  clearTimeout(session.expiry);
  session.expiry = setTimeout(() => { session.stop(); terminals.delete(id); }, session.closed ? 120000 : 600000);
  session.expiry.unref();
}

export type DockerShell = { endpoint: string; container: string; shell: string };
const dockerShells = new Set(['sh', 'bash', 'ash', 'zsh', '/bin/sh', '/bin/bash', '/bin/ash', '/bin/zsh']);

/** node-pty's kill leaves a Windows conhost alive in some Docker/CLI combinations. */
function stopPty(pty: ReturnType<typeof spawn>) {
  try { pty.kill(); } catch { /* already gone */ }
  if (process.platform === 'win32' && pty.pid) {
    try { spawnSync('taskkill.exe', ['/PID', String(pty.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
  }
}

/** `docker exec -it` arguments for one container on one engine endpoint; the endpoint must be a local socket or pipe. */
export function dockerShellArgs({ endpoint, container, shell }: DockerShell) {
  const unix = /^unix:\/\/(\/[^\0]+)$/.exec(endpoint);
  if (unix) {
    let socket = false;
    try { socket = statSync(unix[1]).isSocket(); } catch { socket = false; }
    if (!socket) throw new Error('The Docker engine socket is not available. Refresh the Docker Workbench and try again.');
  } else if (!/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/.test(endpoint)) {
    throw new Error('Shells open only on a local Docker engine.');
  }
  if (!/^[0-9a-f]{12,64}$/.test(container)) throw new Error('Select a valid container.');
  if (!dockerShells.has(shell)) throw new Error('Choose sh, bash, ash or zsh.');
  return ['--host', endpoint, 'container', 'exec', '--interactive', '--tty', '--env', 'TERM=xterm-256color', container, shell];
}

export async function createTerminal(options: { cwd?: string; vpsId?: string; docker?: DockerShell; cols: number; rows: number }, signal: AbortSignal) {
  if (terminals.size >= 48) throw new Error('Close an existing terminal before opening another.');
  const id = randomUUID();
  const session: Session = { output: '', listeners: new Set(), closed: false, send() {}, resize() {}, stop() {} };
  const write = (text: string) => {
    session.output = (session.output + text).slice(-maxBacklog);
    for (const listener of session.listeners) listener(text);
  };
  const finish = () => {
    if (session.closed) return;
    session.closed = true;
    for (const listener of session.listeners) listener(null);
    session.listeners.clear();
    expire(id, session);
  };
  if (options.vpsId) {
    const ssh = await connectSsh(getProfile('vps', options.vpsId), signal);
    try {
      const channel = await openSshShell(ssh, options.cols, options.rows);
      const decoder = new StringDecoder('utf8');
      const stderr = new StringDecoder('utf8');
      channel.on('data', (chunk: Buffer) => write(decoder.write(chunk)));
      channel.stderr.on('data', (chunk: Buffer) => write(stderr.write(chunk)));
      channel.on('error', (error: Error) => { write(`\r\n${error.message}\r\n`); ssh.end(); finish(); });
      channel.once('close', () => { write(decoder.end() + stderr.end()); ssh.end(); finish(); });
      ssh.once('close', finish);
      session.send = (text) => { channel.write(text); };
      session.resize = (cols, rows) => channel.setWindow(rows, cols, 0, 0);
      session.stop = () => { channel.close(); ssh.end(); finish(); };
    } catch (error) {
      ssh.destroy();
      throw error;
    }
  } else if (options.docker) {
    // A shell inside a container. Closing it ends only this exec session; the container keeps running.
    const env = childEnvironment({ TERM: 'xterm-256color' });
    for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete env[key];
    const pty = spawn(process.platform === 'win32' ? 'docker.exe' : 'docker', dockerShellArgs(options.docker), {
      name: 'xterm-256color', cwd: homedir(), cols: options.cols, rows: options.rows, env,
    });
    pty.onData(write);
    pty.onExit(({ exitCode }) => { write(`\r\nShell exited (${exitCode})\r\n`); finish(); });
    session.send = (text) => pty.write(text);
    session.resize = (cols, rows) => pty.resize(cols, rows);
    session.stop = () => { stopPty(pty); finish(); };
  } else {
    const windows = process.platform === 'win32';
    const shell = windows ? 'powershell.exe' : process.env.SHELL || '/bin/bash';
    const env = childEnvironment({ TERM: 'xterm-256color' });
    const pty = spawn(shell, windows ? ['-NoLogo'] : ['-l'], {
      name: 'xterm-256color', cwd: options.cwd || homedir(), cols: options.cols, rows: options.rows, env,
    });
    pty.onData(write);
    pty.onExit(({ exitCode }) => { write(`\r\nShell exited (${exitCode})\r\n`); finish(); });
    session.send = (text) => pty.write(text);
    session.resize = (cols, rows) => pty.resize(cols, rows);
    session.stop = () => { stopPty(pty); finish(); };
  }
  terminals.set(id, session);
  expire(id, session);
  return id;
}

export function terminalAction(id: string, action: 'write' | 'resize' | 'close', value: { data?: string; cols: number; rows: number }) {
  const session = terminals.get(id);
  if (!session) return false;
  if (action === 'close') {
    session.stop();
    clearTimeout(session.expiry);
    terminals.delete(id);
  } else if (!session.closed) {
    if (action === 'write' && value.data) session.send(value.data);
    if (action === 'resize') session.resize(value.cols, value.rows);
    if (!session.listeners.size) expire(id, session);
  }
  return true;
}

export function terminalStream(id: string, signal: AbortSignal) {
  const session = terminals.get(id);
  if (!session) return null;
  const encoder = new TextEncoder();
  let dispose = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const listener: Listener = (output) => {
        if (output === null || (controller.desiredSize ?? 0) < -2048) {
          dispose();
          return;
        }
        controller.enqueue(encoder.encode(JSON.stringify(output) + '\n'));
      };
      dispose = () => {
        session.listeners.delete(listener);
        signal.removeEventListener('abort', dispose);
        clearInterval(ping);
        if (!session.listeners.size && terminals.has(id)) expire(id, session);
        try { controller.close(); } catch {}
      };
      const ping = setInterval(() => listener(''), 15000);
      signal.addEventListener('abort', dispose, { once: true });
      if (session.output) listener(session.output);
      if (signal.aborted || session.closed) dispose();
      else {
        clearTimeout(session.expiry);
        session.listeners.add(listener);
      }
    },
    cancel() { dispose(); },
  });
}
