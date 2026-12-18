import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { conflictedFiles, gitFailure, openRepository, readConflict, repositoryFile, resolveConflict } from '@/lib/git-ops';

// Merge conflicts: GET lists the conflicted files (or reads one with `file`); POST writes the resolved text and stages it.
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const params = new URL(request.url).searchParams;
    const repository = await openRepository(params.get('path'), request.signal);
    if (!params.get('file')) return Response.json({ repo: repository.repo, conflicts: await conflictedFiles(repository.repo, request.signal) });
    return Response.json({ repo: repository.repo, ...(await readConflict(repository.repo, await repositoryFile(repository, params.get('file')))) });
  } catch (error) { return gitFailure(error); }
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json().catch(() => ({})) as { path?: unknown; file?: unknown; content?: unknown };
    const repository = await openRepository(body.path, request.signal);
    if (body.content !== null && typeof body.content !== 'string') return Response.json({ error: 'The resolved content is missing.' }, { status: 400 });
    if (typeof body.content === 'string' && body.content.length > 8 * 1024 * 1024) return Response.json({ error: 'The file is too large to resolve here.' }, { status: 413 });
    return Response.json({ ok: true, ...(await resolveConflict(repository.repo, await repositoryFile(repository, body.file), body.content)) });
  } catch (error) { return gitFailure(error); }
}
