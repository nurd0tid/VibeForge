import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile, sshAddressSchema } from '@/lib/remote/profiles';
import { discoverSshFingerprint } from '@/lib/remote/ssh';
import { getVpsMetrics, listVpsProcesses, runVpsCommand, signalVpsProcess } from '@/lib/remote/vps';

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json();
    if (body.action === 'fingerprint') {
      const address = sshAddressSchema.safeParse(body);
      if (!address.success) return Response.json({ error: 'Enter a host name or IP address and a port from 1 to 65535.' }, { status: 400 });
      const { host, port } = address.data;
      return Response.json({ fingerprint: await discoverSshFingerprint(host, port) });
    }
    const profile = getProfile('vps', body.id);
    if (body.action === 'processes') return Response.json(await listVpsProcesses(profile, request.signal));
    if (body.action === 'signal') return Response.json(await signalVpsProcess(profile, body.pid, body.signal, request.signal));
    if (body.action === 'command' && typeof body.command === 'string') return Response.json(await runVpsCommand(profile, body.command, request.signal));
    return Response.json(await getVpsMetrics(profile, request.signal));
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: 'The request to the server was not valid.' }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : 'SSH connection failed.' }, { status: 400 });
  }
}
