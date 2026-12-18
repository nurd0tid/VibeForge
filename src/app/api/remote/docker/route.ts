import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile } from '@/lib/remote/profiles';
import { closeDockerTunnel, listDockerTunnels, openDockerTunnel } from '@/lib/remote/docker-ssh';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('open'), id: z.uuid(), remoteSocket: z.string().optional() }),
  z.object({ action: z.literal('close'), id: z.uuid() }),
]);

/** Docker engines of saved VPS profiles, reached through VibeForge's own verified SSH connection (DK-CTX-0005). */
export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid remote Docker request.' }, { status: 400 });
  const data = input.data;
  try {
    if (data.action === 'list') return Response.json({ tunnels: listDockerTunnels() });
    if (data.action === 'close') return Response.json({ closed: closeDockerTunnel(data.id) });
    return Response.json({ tunnel: await openDockerTunnel(getProfile('vps', data.id), { remoteSocket: data.remoteSocket }, request.signal) });
  } catch (error) {
    const message = error instanceof z.ZodError ? 'Enter the engine socket on the server as an absolute path ending in .sock, for example /var/run/docker.sock.'
      : error instanceof Error ? error.message : 'The remote Docker engine could not be reached.';
    return Response.json({ error: message }, { status: 400 });
  }
}
