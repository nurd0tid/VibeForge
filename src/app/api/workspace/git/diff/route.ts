import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { childEnvironment } from '@/lib/child-env';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { resolveInsideProject } from '@/lib/project-path';

const execAsync = promisify(execFile);

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const projectPath = searchParams.get('path');
    const file = searchParams.get('file');

    if (!projectPath || !file) {
      return NextResponse.json({ error: 'path and file query parameters are required' }, { status: 400 });
    }

    const resolvedProjectPath = path.resolve(projectPath);
    const resolvedFilePath = resolveInsideProject(resolvedProjectPath, file);
    const source = searchParams.get('originalFile') || file;
    resolveInsideProject(resolvedProjectPath, source);
    const section = searchParams.get('section');
    // `rev:./name` is relative to the project folder, which may be a sub-folder of the repository.
    const readGit = (revision: string, name: string) => execAsync('git', ['show', `${revision}:./${name.split(path.sep).join('/').replace(/^\.\//, '')}`], {
      cwd: resolvedProjectPath, env: childEnvironment(), timeout: 8000, signal: request.signal, maxBuffer: 2 * 1024 * 1024,
    }).then(({ stdout }) => stdout).catch(() => '');
    const [original, modified] = await Promise.all([
      section === 'untracked' ? '' : readGit(section === 'modified' ? '' : 'HEAD', source),
      section === 'staged' ? readGit('', file) : fs.readFile(resolvedFilePath, { encoding: 'utf8', signal: request.signal }).catch(() => ''),
    ]);
    return NextResponse.json({ path: resolvedFilePath, original, modified });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
