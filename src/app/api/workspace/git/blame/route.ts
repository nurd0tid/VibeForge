import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { blame, gitFailure, openRepository, repositoryFile } from '@/lib/git-ops';

// Line-by-line blame of a project file; `contents` (the unsaved editor text) keeps annotations on the right lines.
export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const body = await request.json().catch(() => ({})) as { path?: unknown; file?: unknown; contents?: unknown };
    const repository = await openRepository(body.path, request.signal);
    const contents = typeof body.contents === 'string' && body.contents.length <= 8 * 1024 * 1024 ? body.contents : undefined;
    return Response.json({ lines: await blame(repository.repo, await repositoryFile(repository, body.file), contents, request.signal) });
  } catch (error) { return gitFailure(error); }
}
