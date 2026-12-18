import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { openSshTunnel, type TunnelStats } from './ssh.ts';
import type { VpsProfile } from './profiles';

/** A user-started local port forward. It keeps running until the user stops it, the server drops it, or VibeForge exits. */
export interface PortForward {
  id: string; vpsId: string; localPort: number; remoteHost: string; remotePort: number; started: number;
  stats: TunnelStats; close: () => void;
}
const runtime = globalThis as typeof globalThis & { vibeForgePortForwards?: Map<string, PortForward> };
const forwards = runtime.vibeForgePortForwards ??= new Map<string, PortForward>();

export const portForwardSchema = z.object({
  remoteHost: z.string().trim().min(1).max(255).regex(/^[a-zA-Z0-9_.:-]+$/),
  remotePort: z.number().int().min(1).max(65535),
  // 0 picks a free port. Privileged local ports are refused; VibeForge never needs elevation for a tunnel.
  localPort: z.number().int().min(0).max(65535).refine((value) => value === 0 || value >= 1024, 'localPort').default(0),
});

function describe(forward: PortForward) {
  const { id, vpsId, localPort, remoteHost, remotePort, started, stats } = forward;
  return { id, vpsId, localPort, remoteHost, remotePort, started, stats: { ...stats } };
}

export function listPortForwards(vpsId?: string) {
  return [...forwards.values()].filter((forward) => !vpsId || forward.vpsId === vpsId).map(describe);
}

export async function startPortForward(profile: VpsProfile, input: unknown, requestSignal: AbortSignal) {
  if (forwards.size >= 32) throw new Error('Stop an existing port forward before starting another.');
  const options = portForwardSchema.parse(input);
  const id = randomUUID();
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(15000)]);
  const tunnel = await openSshTunnel(profile, { host: options.remoteHost, port: options.remotePort }, signal, {
    localPort: options.localPort, onClose: () => { forwards.delete(id); },
  });
  const forward: PortForward = {
    id, vpsId: profile.id, localPort: tunnel.port, remoteHost: options.remoteHost, remotePort: options.remotePort,
    started: Date.now(), stats: tunnel.stats, close: tunnel.close,
  };
  forwards.set(id, forward);
  return describe(forward);
}

export function stopPortForward(id: string) {
  const forward = forwards.get(id);
  if (!forward) return false;
  forward.close();
  forwards.delete(id);
  return true;
}
