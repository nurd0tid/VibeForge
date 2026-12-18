import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { createBranch, gitFailure, listBranches, openRepository, switchBranch } from '@/lib/git-ops';

// Branches of the open project's repository: list, create (and switch to it) and switch.
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const { repo } = await openRepository(new URL(request.url).searchParams.get('path'), request.signal);
    return Response.json(await listBranches(repo, request.signal));
  } catch (error) { return gitFailure(error); }
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json().catch(() => ({})) as { path?: unknown; action?: unknown; name?: unknown; from?: unknown };
    const { repo } = await openRepository(body.path, request.signal);
    if (typeof body.name !== 'string') return Response.json({ error: 'A branch name is required.' }, { status: 400 });
    let output: string;
    if (body.action === 'create') output = await createBranch(repo, body.name.trim(), typeof body.from === 'string' && body.from.trim() ? body.from.trim() : undefined);
    else if (body.action === 'switch') output = await switchBranch(repo, body.name);
    else return Response.json({ error: 'Unknown branch action.' }, { status: 400 });
    return Response.json({ ok: true, output, ...(await listBranches(repo)) });
  } catch (error) { return gitFailure(error); }
}
