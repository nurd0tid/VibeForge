import path from 'node:path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { fileAtCommit, fileHistory, gitFailure, openRepository, repositoryFile } from '@/lib/git-ops';

// History of one file across renames (`git log --follow`), and with `commit` its content before and after that commit.
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const params = new URL(request.url).searchParams;
    const repository = await openRepository(params.get('path'), request.signal);
    const file = await repositoryFile(repository, params.get('file'));
    const commit = params.get('commit');
    if (commit) {
      const { entry, before, after } = await fileAtCommit(repository.repo, file, commit, request.signal);
      return Response.json({ entry, before, after, path: path.join(repository.repo, file) });
    }
    return Response.json({ entries: await fileHistory(repository.repo, file, Number(params.get('limit')) || 200, request.signal) });
  } catch (error) { return gitFailure(error); }
}
