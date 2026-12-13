import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { listProfiles, removeProfile, saveProfile } from '@/lib/remote/profiles';

export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try { return Response.json({ profiles: listProfiles() }); }
  catch { return Response.json({ error: 'Could not load local connection profiles.' }, { status: 500 }); }
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json();
    if (body.action === 'remove' && typeof body.id === 'string') {
      removeProfile(body.id);
      return Response.json({ ok: true });
    }
    return Response.json({ profile: saveProfile(body) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not save the connection.' }, { status: 400 });
  }
}
