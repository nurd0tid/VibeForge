import { NextRequest, NextResponse } from 'next/server';
import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { replaceOnce, resolveInsideProject } from '@/lib/project-path';

const execAsync = promisify(exec);
const ALLOWED = new Set(['edit_file', 'write_file', 'run_command']);

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '');
  const projectPath = String(body.projectPath || '');
  const args = (body.args || {}) as Record<string, string>;
  if (!ALLOWED.has(name) || !projectPath) {
    return NextResponse.json({ error: 'That action cannot be approved from here.' }, { status: 400 });
  }

  const root = path.resolve(projectPath);

  try {
    if (name === 'edit_file') {
      const filePath = resolveInsideProject(root, String(args.path || ''));
      const content = await fs.readFile(filePath, 'utf8');
      const next = replaceOnce(content, String(args.old_string || ''), String(args.new_string ?? ''));
      if (next === null) {
        return NextResponse.json({ error: 'The text to replace is no longer in the file.' }, { status: 409 });
      }
      await fs.writeFile(filePath, next, 'utf8');
      return NextResponse.json({ ok: true, output: `Edited ${args.path}` });
    }
    if (name === 'write_file') {
      const filePath = resolveInsideProject(root, String(args.path || ''));
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, String(args.content ?? ''), 'utf8');
      return NextResponse.json({ ok: true, output: `Created ${args.path}` });
    }
    const childEnv = { ...process.env };
    delete childEnv.PORT;
    const { stdout, stderr } = await execAsync(String(args.command || ''), { cwd: root, timeout: 15000, env: childEnv });
    return NextResponse.json({ ok: true, output: ((stdout || '') + (stderr ? `\n${stderr}` : '')).slice(0, 4000) || '(no output)' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The action failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
