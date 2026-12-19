import { createHash, timingSafeEqual } from 'node:crypto';
import { Client, type ClientChannel, type SFTPWrapper } from 'ssh2';
import { createServer, type Socket } from 'node:net';
import type { VpsProfile } from './profiles';

function fingerprint(key: Buffer) {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

export function discoverSshFingerprint(host: string, port: number) {
  return new Promise<string>((resolve, reject) => {
    const connection = new Client();
    // Host-key discovery intentionally rejects the handshake after the verifier
    // has observed the key. ssh2 may emit a follow-up transport error while it
    // tears that rejected connection down, so keep an error listener attached
    // for the remainder of the client's lifetime.
    let settled = false;
    connection.on('error', (error) => { if (!settled) { settled = true; reject(error); } });
    connection.connect({
      host, port, username: 'vibeforge-host-key-probe', readyTimeout: 8000,
      hostVerifier: (key: Buffer) => {
        settled = true;
        resolve(fingerprint(key));
        return false;
      },
    });
  });
}

/** The agent ssh2 should use: a saved socket path, else the agent this process was started with. */
export function resolveSshAgent(profile: Pick<VpsProfile, 'useSshAgent' | 'agentSocket'>) {
  if (!profile.useSshAgent) return undefined;
  const agent = profile.agentSocket || process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? 'pageant' : undefined);
  if (!agent) throw new Error('No SSH agent is available. Enter the agent socket path, or start VibeForge from a session with an active SSH agent.');
  return agent;
}

/** Thrown when the server presents a different host key than the saved, trusted one. */
export class HostKeyMismatchError extends Error {
  readonly expected: string;
  readonly observed: string;
  constructor(expected: string, observed: string) {
    super(`SSH host key does not match the saved fingerprint. Saved ${expected}, server presented ${observed}. The connection was refused; check the server before trusting the new key.`);
    this.name = 'HostKeyMismatchError';
    this.expected = expected;
    this.observed = observed;
  }
}

/** `signal` governs connection setup only; once authenticated, the caller owns the connection's lifetime. */
export function connectSsh(profile: VpsProfile, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const agent = resolveSshAgent(profile);
  return new Promise<Client>((resolve, reject) => {
    const connection = new Client();
    let mismatch: HostKeyMismatchError | undefined;
    const abort = () => { connection.destroy(); reject(signal?.reason); };
    signal?.addEventListener('abort', abort, { once: true });
    connection.once('close', () => signal?.removeEventListener('abort', abort));
    connection.on('error', (error) => {
      reject(mismatch ?? explainSshError(error));
    });
    connection.once('ready', () => {
      signal?.removeEventListener('abort', abort);
      resolve(connection);
    });
    connection.connect({
      host: profile.host, port: profile.port, username: profile.username,
      password: profile.password, privateKey: profile.privateKey, passphrase: profile.passphrase, agent,
      readyTimeout: 10000, keepaliveInterval: 15000, keepaliveCountMax: 2,
      hostVerifier: (key: Buffer) => {
        const seen = fingerprint(key);
        const observed = Buffer.from(seen);
        const expected = Buffer.from(profile.fingerprint);
        const same = observed.length === expected.length && timingSafeEqual(observed, expected);
        if (!same) mismatch = new HostKeyMismatchError(profile.fingerprint, seen);
        return same;
      },
    });
  }).catch((error: unknown) => {
    throw error instanceof Error && /Encrypted private OpenSSH key detected|no passphrase given|Bad passphrase|bad decrypt|Cannot parse privateKey/i.test(error.message)
      ? new Error(/passphrase/i.test(error.message) && !profile.passphrase ? 'The private key is encrypted. Enter its passphrase.' : 'The private key could not be read. Check the key and its passphrase.')
      : error;
  });
}

function explainSshError(error: Error) {
  if (/All configured authentication methods failed/i.test(error.message)) return new Error('The server rejected the SSH login. Check the username, key, agent or password.');
  if (/ECONNREFUSED/.test(error.message)) return new Error('The SSH server refused the connection. Check the host and port.');
  if (/Timed out while waiting for handshake/i.test(error.message)) return new Error('The SSH server did not answer in time.');
  return error;
}

/** Run one non-interactive command and collect bounded stdout/stderr. */
export function execSsh(connection: Client, command: string, signal: AbortSignal, limit = 1 << 20) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    connection.exec(command, (error, stream) => {
      if (error) { signal.removeEventListener('abort', abort); return reject(error); }
      let stdout = '';
      let stderr = '';
      stream.setEncoding('utf8').on('data', (value: string) => { stdout = (stdout + value).slice(0, limit); });
      stream.stderr.setEncoding('utf8').on('data', (value: string) => { stderr = (stderr + value).slice(0, 16384); });
      stream.on('error', reject);
      stream.once('close', (code: number | null) => {
        signal.removeEventListener('abort', abort);
        resolve({ code, stdout, stderr });
      });
    });
  });
}

/**
 * Runs `work` until it settles or the connection closes. ssh2 never answers a request made on an SFTP channel that has
 * just closed, so without this a cancelled or dropped transfer could wait forever.
 */
export async function whileOpen<T>(connection: Client, work: () => Promise<T>): Promise<T> {
  let lost = () => {};
  const closed = new Promise<never>((_resolve, reject) => { lost = () => reject(new Error('The connection to the server was lost.')); });
  connection.once('close', lost);
  try { return await Promise.race([work(), closed]); } finally { connection.off('close', lost); }
}

export function openSftp(connection: Client) {
  return new Promise<SFTPWrapper>((resolve, reject) => {
    connection.sftp((error, sftp) => {
      if (error) { reject(new Error(`The server does not offer SFTP: ${error.message}`)); return; }
      // ssh2 can emit a late channel error after a cancellation has already
      // destroyed the connection. Keep it on the request path instead of
      // letting Node treat it as an uncaught EventEmitter error.
      sftp.on('error', (channelError: Error) => {
        // A pending operation receives the same error through its callback;
        // this listener prevents ssh2's EventEmitter fallback from turning a
        // cancelled transfer into an uncaught process error.
        void channelError;
      });
      resolve(sftp);
    });
  });
}

/** Close an SFTP channel without replaying callbacks for requests abandoned by a closed SSH transport. */
export function closeSftp(sftp: SFTPWrapper | undefined) {
  if (!sftp) return;
  // ssh2 keeps request callbacks in a private table and invokes them from the
  // channel-close handler. After the caller has already settled/cancelled its
  // operation, those late callbacks can surface as an uncaught "No response
  // from server" error. The channel is no longer usable, so dropping that
  // table is the safe terminal cleanup.
  const internal = sftp as SFTPWrapper & { _requests?: Record<string, unknown> };
  internal._requests = {};
  try { sftp.end(); } catch { /* the transport may already be gone */ }
}

export function openSshShell(connection: Client, cols: number, rows: number) {
  return new Promise<ClientChannel>((resolve, reject) => {
    connection.shell({ term: 'xterm-256color', cols, rows }, (error, channel) => error ? reject(error) : resolve(channel));
  });
}

export interface TunnelStats { connections: number; active: number; failures: number; lastError?: string }

/**
 * Forward a loopback port to `destination` as seen from the SSH server (ssh -L). The listener binds 127.0.0.1 only.
 * `localPort` 0 picks a free port. `onClose` runs once when the SSH connection or the listener ends.
 */
export async function openSshTunnel(profile: VpsProfile, destination: { host: string; port: number }, signal: AbortSignal,
  options: { localPort?: number; onClose?: () => void } = {}) {
  const connection = await connectSsh(profile, signal);
  const sockets = new Set<Socket>();
  const stats: TunnelStats = { connections: 0, active: 0, failures: 0 };
  const listener = createServer((socket) => {
    sockets.add(socket);
    stats.connections++;
    stats.active++;
    socket.on('error', () => socket.destroy());
    socket.once('close', () => { sockets.delete(socket); stats.active--; });
    connection.forwardOut('127.0.0.1', 0, destination.host, destination.port, (error, stream) => {
      if (error || socket.destroyed) {
        if (error) { stats.failures++; stats.lastError = `The server could not reach ${destination.host}:${destination.port}: ${error.message}`; }
        stream?.destroy();
        socket.destroy();
        return;
      }
      stream.on('error', () => socket.destroy());
      socket.once('close', () => stream.destroy());
      stream.pipe(socket).pipe(stream);
    });
  });
  let closed = false;
  const finished = () => {
    if (closed) return;
    closed = true;
    for (const socket of sockets) socket.destroy();
    listener.close();
    options.onClose?.();
  };
  const close = () => {
    finished();
    connection.end();
  };
  connection.once('close', finished);
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      listener.once('close', () => signal.removeEventListener('abort', abort));
      listener.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new Error(`Local port ${options.localPort} is already in use.`) : error));
      listener.listen({ port: options.localPort ?? 0, host: '127.0.0.1' }, () => {
        signal.removeEventListener('abort', abort);
        const address = listener.address();
        if (address && typeof address !== 'string') resolve(address.port);
        else reject(new Error('Could not start the SSH tunnel.'));
      });
    });
    return { port, close, stats };
  } catch (error) {
    close();
    throw error;
  }
}
