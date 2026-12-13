import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile, sshAddressSchema } from '@/lib/remote/profiles';
import { discoverSshFingerprint } from '@/lib/remote/ssh';
import { getVpsMetrics } from '@/lib/remote/vps';

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json();
    if (body.action === 'fingerprint') {
      const { host, port } = sshAddressSchema.parse(body);
      return Response.json({ fingerprint: await discoverSshFingerprint(host, port) });
    }
    return Response.json(await getVpsMetrics(getProfile('vps', body.id), request.signal));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'SSH connection failed.' }, { status: 400 });
  }
}
