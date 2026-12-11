import { NextResponse } from 'next/server';
import { exec } from 'child_process';
import { promisify } from 'util';
import { parseAheadBehind, parseCommitLog, parsePorcelain } from '@/lib/git-parse';

const execAsync = promisify(exec);

async function git(command: string, cwd: string) {
  const { stdout } = await execAsync(command, { cwd });
  return stdout;
}

export async function GET(request: Request) {
  const targetPath = new URL(request.url).searchParams.get('path');
  if (!targetPath) return NextResponse.json({ error: 'Path is required' }, { status: 400 });

  try {
    await git('git rev-parse --is-inside-work-tree', targetPath);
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

  const branch = await git('git rev-parse --abbrev-ref HEAD', targetPath).then((out) => out.trim()).catch(() => '');
  const remote = await git('git remote get-url origin', targetPath).then((out) => out.trim()).catch(() => '');
  const changes = await git('git status --porcelain', targetPath).then(parsePorcelain).catch(() => []);
  const counts = await git('git rev-list --left-right --count HEAD...@{u}', targetPath).then(parseAheadBehind).catch(() => ({ ahead: 0, behind: 0 }));
  const commits = await git('git log -n 18 --format=%h%x09%p%x09%s', targetPath).then(parseCommitLog).catch(() => []);
  const branches = await git('git branch --format=%(refname:short)', targetPath)
    .then((out) => out.split('\n').map((line) => line.trim()).filter(Boolean))
    .catch(() => []);

  return NextResponse.json({ isRepo: true, branch, remote, changes, ...counts, commits, branches });
}
