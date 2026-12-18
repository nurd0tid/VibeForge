import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { stopAllSessions } from '@/lib/debug-session';

// Called by the desktop app as it closes: apps it started while debugging are stopped, attached ones are left running.
export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  return Response.json({ stopped: await stopAllSessions() });
}
