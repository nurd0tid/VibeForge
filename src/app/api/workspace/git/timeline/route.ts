import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { childEnvironment } from '@/lib/child-env';
import { promisify } from 'util';
import path from 'path';
import { resolveInsideProject } from '@/lib/project-path';

const execAsync = promisify(execFile);

export async function GET(request: NextRequest) {
  try {
    const projectPath = request.nextUrl.searchParams.get('path');
    const file = request.nextUrl.searchParams.get('file');
    if (!projectPath || !file) return NextResponse.json({ error: 'A project and file are required.' }, { status: 400 });
    const root = path.resolve(projectPath);
    const absolute = resolveInsideProject(root, file);
    const relative = path.relative(root, absolute);
    const { stdout } = await execAsync('git', ['log', '-n', '12', '--format=%h%x09%an%x09%ar%x09%s', '--', relative], {
      cwd: root,
      env: childEnvironment(),
      timeout: 8000,
      signal: request.signal,
    });
    const entries = stdout.split('\n').filter(Boolean).map((line) => {
      const [hash, author, when, ...rest] = line.split('\t');
      return { hash, author, when, subject: rest.join('\t') };
    });
    return NextResponse.json({ entries });
  } catch {
    return NextResponse.json({ entries: [] });
  }
}
