import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { childEnvironment } from '@/lib/child-env';
import { promisify } from 'util';
import path from 'path';
import { gitFailure, listStashes, openRepository } from '@/lib/git-ops';
import { parseAheadBehind, parseGitGraph, parsePorcelain, withinPrefix } from '@/lib/git-parse';

const execAsync = promisify(execFile);

async function git(args: string[], cwd: string, signal: AbortSignal) {
  const { stdout } = await execAsync('git', args, { cwd, env: childEnvironment(), signal, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const targetPath = params.get('path');
  if (!targetPath) return NextResponse.json({ error: 'Path is required' }, { status: 400 });

  const run = (args: string[]) => git(args, targetPath, request.signal);
  if (params.get('view') === 'graph') {
    try {
      return NextResponse.json({ rows: parseGitGraph(await run(['log', '--branches', '--remotes', '--tags', '--graph', '--no-color', '-n', '40', '--format=%x1f%h%x09%p%x1f%D%x1f%an%x1f%ar%x1f%s'])) });
    } catch { return NextResponse.json({ error: 'Could not read Git history.' }, { status: 400 }); }
  }
  if (params.get('view') === 'stashes') {
    try {
      const { project, repo } = await openRepository(targetPath, request.signal);
      // Relative to the project, which may be a sub-folder of the repository.
      const local = (file: string) => path.relative(project, path.join(repo, file)).split(path.sep).join('/');
      return NextResponse.json({ stashes: (await listStashes(repo, request.signal)).map((stash) => ({ ...stash, files: stash.files.map(local) })) });
    } catch (error) { return gitFailure(error); }
  }
  try {
    await run(['rev-parse', '--is-inside-work-tree']);
  } catch {
    return NextResponse.json({
      isRepo: false,
      branch: '',
      remote: '',
      changes: [],
      ahead: 0,
      behind: 0,
      commits: [],
    });
  }

  // The project may be a sub-folder of the repository: list only its changes, with paths relative to the project.
  const prefix = (await run(['rev-parse', '--show-prefix']).catch(() => '')).trim();
  const [branch, remote, status, counts, branches] = await Promise.all([
    run(['rev-parse', '--abbrev-ref', 'HEAD']).then((out) => out.trim()).catch(() => ''),
    run(['remote', 'get-url', 'origin']).then((out) => out.trim()).catch(() => ''),
    run(['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all', '--', '.'])
      .then((out) => ({ changes: withinPrefix(parsePorcelain(out), prefix) }))
      .catch(() => ({ changes: [], error: 'Git status did not finish. Refresh to retry.' })),
    run(['rev-list', '--left-right', '--count', 'HEAD...@{u}']).then(parseAheadBehind).catch(() => ({ ahead: 0, behind: 0 })),
    run(['branch', '--format=%(refname:short)']).then((out) => out.split('\n').map((line) => line.trim()).filter(Boolean)).catch(() => []),
  ]);
  return NextResponse.json({ isRepo: true, branch, remote, ...status, ...counts, branches });
}
