import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { parseAheadBehind, parseGitGraph, parsePorcelain } from '@/lib/git-parse';

const execAsync = promisify(execFile);

async function git(args: string[], cwd: string, signal: AbortSignal) {
  const { stdout } = await execAsync('git', args, { cwd, signal, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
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

  const [branch, remote, status, counts, branches] = await Promise.all([
    run(['rev-parse', '--abbrev-ref', 'HEAD']).then((out) => out.trim()).catch(() => ''),
    run(['remote', 'get-url', 'origin']).then((out) => out.trim()).catch(() => ''),
    run(['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'])
      .then((out) => ({ changes: parsePorcelain(out) }))
      .catch(() => ({ changes: [], error: 'Git status did not finish. Refresh to retry.' })),
    run(['rev-list', '--left-right', '--count', 'HEAD...@{u}']).then(parseAheadBehind).catch(() => ({ ahead: 0, behind: 0 })),
    run(['branch', '--format=%(refname:short)']).then((out) => out.split('\n').map((line) => line.trim()).filter(Boolean)).catch(() => []),
  ]);
  return NextResponse.json({ isRepo: true, branch, remote, ...status, ...counts, branches });
}
