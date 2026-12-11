import { NextRequest, NextResponse } from 'next/server';
import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';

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
  const resolveInside = (target: string) => {
    const full = path.resolve(root, target);
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error('Path is outside the project.');
    return full;
  };

  try {
    if (name === 'edit_file') {
      const filePath = resolveInside(String(args.path || ''));
      const content = await fs.readFile(filePath, 'utf8');
      if (!content.includes(String(args.old_string || ''))) {
        return NextResponse.json({ error: 'The text to replace is no longer in the file.' }, { status: 409 });
      }
      const next = content.replace(String(args.old_string), String(args.new_string ?? ''));
      await fs.writeFile(filePath, next, 'utf8');
      return NextResponse.json({ ok: true, output: `Edited ${args.path}` });
    }
    if (name === 'write_file') {
      const filePath = resolveInside(String(args.path || ''));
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
