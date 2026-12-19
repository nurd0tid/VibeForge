// DK-CTX-0005: use the Docker engine of a saved VPS over VibeForge's own SSH connection.
// The Docker CLI's ssh:// transport would use the system ssh client, the user's ~/.ssh config, known_hosts and agent;
// VibeForge instead connects with the VPS profile (pinned host key, its own key or password) and forwards a private
// local socket to the remote engine socket (OpenSSH stream-local forwarding). The Docker Workbench then talks to
// unix://<that socket> (npipe on Windows), and the socket lives only while the tunnel is open.
import { lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { Client } from 'ssh2';
import { connectSsh } from './ssh.ts';
import type { VpsProfile } from './profiles';

export const remoteSocketSchema = z.string().trim().max(200).regex(/^\/[A-Za-z0-9_.\/-]+\.sock$/, 'remoteSocket').default('/var/run/docker.sock');

/** The local socket the Docker Workbench resolves `vps:<id>` to. Must match desktop/docker-ssh-socket.cjs. */
export function dockerSshSocket(vpsId: string, platform = process.platform, uid = process.getuid?.() ?? 0) {
  if (!/^[0-9a-f-]{36}$/i.test(vpsId)) throw new Error('Select a saved VPS.');
  return platform === 'win32' ? `\\\\.\\pipe\\vibeforge-docker-ssh-${vpsId}` : `/tmp/vf-dssh-${uid}/${vpsId}.sock`;
}

interface DockerTunnel { vpsId: string; remoteSocket: string; socket: string; started: number; connections: number; lastError?: string; close: () => void }
const runtime = globalThis as typeof globalThis & { vibeForgeDockerTunnels?: Map<string, DockerTunnel> };
const tunnels = runtime.vibeForgeDockerTunnels ??= new Map<string, DockerTunnel>();
const describe = ({ vpsId, remoteSocket, socket, started, connections, lastError }: DockerTunnel) => ({ vpsId, remoteSocket, socket, started, connections, lastError });

export function listDockerTunnels() {
  return [...tunnels.values()].map(describe);
}

/** A private folder for the sockets: created 0700, and refused if someone else owns it or it is group/world-accessible. */
function privateFolder(socket: string) {
  if (process.platform === 'win32') return;
  const folder = socket.slice(0, socket.lastIndexOf('/'));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error(`${folder} is not a private folder of this user; remove it and try again.`);
  }
  rmSync(socket, { force: true });
}

// Windows named pipes cannot be enumerated like Unix sockets. The desktop
// process uses this per-user marker to discover tunnels opened by the Next
// process; the pipe itself is still checked before it is ever used.
function windowsMarker(vpsId: string) {
  return path.join(os.tmpdir(), `vibeforge-docker-ssh-${vpsId.toLowerCase()}.json`);
}

function forward(connection: Client, remoteSocket: string) {
  return new Promise<import('ssh2').ClientChannel>((resolve, reject) => {
    connection.openssh_forwardOutStreamLocal(remoteSocket, (error, stream) => (error ? reject(error) : resolve(stream)));
  });
}

/** Ask the remote engine for /_ping through the forward: proves the socket exists and this SSH user may use it. */
async function ping(connection: Client, remoteSocket: string) {
  let stream;
  try { stream = await forward(connection, remoteSocket); } catch {
    throw new Error(`The server could not open ${remoteSocket}. Check that Docker runs there and that the SSH user may use it (for example, is in the docker group).`);
  }
  const reply = await new Promise<string>((resolve) => {
    let text = '';
    const timer = setTimeout(() => { stream.destroy(); resolve(text); }, 8000);
    stream.on('data', (chunk: Buffer) => { text += chunk.toString('latin1'); if (/\r\n\r\n[\s\S]*OK/.test(text)) { clearTimeout(timer); stream.destroy(); resolve(text); } });
    stream.on('close', () => { clearTimeout(timer); resolve(text); });
    stream.write('GET /_ping HTTP/1.1\r\nHost: docker\r\nConnection: close\r\n\r\n');
  });
  if (!/^HTTP\/1\.[01] 200/.test(reply)) throw new Error(`${remoteSocket} on the server did not answer like a Docker engine.`);
}

export async function openDockerTunnel(profile: VpsProfile, input: { remoteSocket?: string }, requestSignal: AbortSignal) {
  const existing = tunnels.get(profile.id);
  if (existing) return describe(existing);
  const remoteSocket = remoteSocketSchema.parse(input.remoteSocket);
  const socket = dockerSshSocket(profile.id);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20000)]);
  const connection = await connectSsh(profile, signal);
  let server: Server | undefined;
  try {
    await ping(connection, remoteSocket);
    privateFolder(socket);
    const sockets = new Set<Socket>();
    const tunnel: DockerTunnel = { vpsId: profile.id, remoteSocket, socket, started: Date.now(), connections: 0, close: () => {} };
    server = createServer((local) => {
      sockets.add(local);
      tunnel.connections++;
      local.on('error', () => local.destroy());
      local.once('close', () => sockets.delete(local));
      forward(connection, remoteSocket).then((stream) => {
        if (local.destroyed) { stream.destroy(); return; }
        stream.on('error', () => local.destroy());
        local.once('close', () => stream.destroy());
        stream.pipe(local).pipe(stream);
      }, (error: Error) => { tunnel.lastError = error.message; local.destroy(); });
    });
    const listening = server;
    await new Promise<void>((resolve, reject) => { listening.once('error', reject); listening.listen(socket, () => resolve()); });
    let closed = false;
    tunnel.close = () => {
      if (closed) return;
      closed = true;
      tunnels.delete(profile.id);
      for (const local of sockets) local.destroy();
      listening.close();
      if (process.platform !== 'win32') rmSync(socket, { force: true });
      else rmSync(windowsMarker(profile.id), { force: true });
      connection.end();
    };
    if (process.platform === 'win32') writeFileSync(windowsMarker(profile.id), JSON.stringify({ vpsId: profile.id, socket, remoteSocket, started: tunnel.started }), { encoding: 'utf8' });
    connection.once('close', tunnel.close);
    tunnels.set(profile.id, tunnel);
    return describe(tunnel);
  } catch (error) {
    server?.close();
    connection.end();
    throw error;
  }
}

export function closeDockerTunnel(vpsId: string) {
  const tunnel = tunnels.get(vpsId);
  if (!tunnel) return false;
  tunnel.close();
  return true;
}
