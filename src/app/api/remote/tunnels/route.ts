import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile } from '@/lib/remote/profiles';
import { listPortForwards, startPortForward, stopPortForward } from '@/lib/remote/tunnels';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), id: z.uuid() }),
  z.object({ action: z.literal('start'), id: z.uuid(), forward: z.unknown() }),
  z.object({ action: z.literal('stop'), forwardId: z.uuid() }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid port forward request.' }, { status: 400 });
  const data = input.data;
  try {
    if (data.action === 'list') return Response.json({ forwards: listPortForwards(data.id) });
    if (data.action === 'stop') return Response.json({ stopped: stopPortForward(data.forwardId) });
    const forward = await startPortForward(getProfile('vps', data.id), data.forward, request.signal);
    return Response.json({ forward });
  } catch (error) {
    const message = error instanceof z.ZodError ? 'Enter a destination host, a port from 1 to 65535, and a local port of 1024 or higher (or 0 for any free port).'
      : error instanceof Error ? error.message : 'The port forward could not start.';
    return Response.json({ error: message }, { status: 400 });
  }
}
