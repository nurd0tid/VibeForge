import { createHash, timingSafeEqual } from 'node:crypto';
import { Client, type ClientChannel } from 'ssh2';
import { createServer, type Socket } from 'node:net';
import type { VpsProfile } from './profiles';

function fingerprint(key: Buffer) {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

export function discoverSshFingerprint(host: string, port: number) {
  return new Promise<string>((resolve, reject) => {
    const connection = new Client();
    connection.once('error', reject);
    connection.connect({
      host, port, username: 'vibeforge-host-key-probe', readyTimeout: 8000,
      hostVerifier: (key: Buffer) => {
        resolve(fingerprint(key));
        return false;
      },
    });
  });
}

export function connectSsh(profile: VpsProfile, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const agent = profile.useSshAgent ? process.env.SSH_AUTH_SOCK : undefined;
  if (profile.useSshAgent && !agent) throw new Error('Start VibeForge with an active SSH agent to use that profile.');
  return new Promise<Client>((resolve, reject) => {
    const connection = new Client();
    let hostChanged = false;
    const abort = () => { connection.destroy(); reject(signal?.reason); };
    signal?.addEventListener('abort', abort, { once: true });
    connection.once('close', () => signal?.removeEventListener('abort', abort));
    connection.on('error', (error) => {
      reject(hostChanged ? new Error('SSH host key does not match the saved fingerprint.') : error);
    });
    connection.once('ready', () => resolve(connection));
    connection.connect({
      host: profile.host, port: profile.port, username: profile.username,
      password: profile.password, privateKey: profile.privateKey, passphrase: profile.passphrase, agent,
      readyTimeout: 10000, keepaliveInterval: 15000, keepaliveCountMax: 2,
      hostVerifier: (key: Buffer) => {
        const observed = Buffer.from(fingerprint(key));
        const expected = Buffer.from(profile.fingerprint);
        hostChanged = observed.length !== expected.length || !timingSafeEqual(observed, expected);
        return !hostChanged;
      },
    });
  });
}

export function openSshShell(connection: Client, cols: number, rows: number) {
  return new Promise<ClientChannel>((resolve, reject) => {
    connection.shell({ term: 'xterm-256color', cols, rows }, (error, channel) => error ? reject(error) : resolve(channel));
  });
}

export async function openSshTunnel(profile: VpsProfile, destination: { host: string; port: number }, signal: AbortSignal) {
  const connection = await connectSsh(profile, signal);
  const sockets = new Set<Socket>();
  const listener = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    connection.forwardOut('127.0.0.1', 0, destination.host, destination.port, (error, stream) => {
      if (error || socket.destroyed) {
        stream?.destroy();
        socket.destroy();
        return;
      }
      stream.on('error', () => socket.destroy());
      socket.once('close', () => stream.destroy());
      stream.pipe(socket).pipe(stream);
    });
  });
  const close = () => {
    for (const socket of sockets) socket.destroy();
    listener.close();
    connection.end();
  };
  connection.once('close', () => {
    for (const socket of sockets) socket.destroy();
    listener.close();
  });
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      listener.once('close', () => signal.removeEventListener('abort', abort));
      listener.once('error', reject);
      listener.listen({ port: 0, host: '127.0.0.1', signal }, () => {
        signal.removeEventListener('abort', abort);
        const address = listener.address();
        if (address && typeof address !== 'string') resolve(address.port);
        else reject(new Error('Could not start the SSH tunnel.'));
      });
    });
    return { port, close };
  } catch (error) {
    close();
    throw error;
  }
}
