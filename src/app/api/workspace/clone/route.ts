import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { readGithubToken } from '@/lib/github-token';
import { childEnvironment } from '@/lib/child-env';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const url = String(body.url || '').trim();
  const parentPath = String(body.parentPath || '').trim();

  const httpsUrl = /^https:\/\/[^\s]+$/.test(url);
  const sshUrl = /^git@[a-zA-Z0-9.-]+:[A-Za-z0-9._/-]+$/.test(url);
  if ((!httpsUrl && !sshUrl) || url.startsWith('-')) {
    return NextResponse.json({ error: 'Use an https or git@ address, for example https://github.com/org/repo.git' }, { status: 400 });
  }
  if (!parentPath || parentPath.includes('\0')) {
    return NextResponse.json({ error: 'Choose a destination folder.' }, { status: 400 });
  }

  const parent = path.resolve(parentPath);
  try {
    const stat = await fs.stat(parent);
    if (!stat.isDirectory()) {
      return NextResponse.json({ error: 'The destination is not a folder.' }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: 'That destination folder was not found.' }, { status: 404 });
  }

  const repoName = url.split('/').pop()?.replace(/\.git$/, '').replace(/[^a-zA-Z0-9._-]/g, '') || '';
  if (!repoName) {
    return NextResponse.json({ error: 'Could not read a repository name from that address.' }, { status: 400 });
  }
  const destination = path.join(parent, repoName);
  if (await fs.stat(destination).then(() => true).catch(() => false)) {
    return NextResponse.json({ error: `${repoName} already exists in that folder.` }, { status: 409 });
  }

  const token = url.startsWith('https://github.com/') ? await readGithubToken() : '';
  const result = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    // The token goes through the environment, never the command line, which other programs can read, and only to GitHub.
    const auth: Record<string, string> = token
      ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: bearer ${token}` }
      : {};
    const child = spawn('git', ['clone', '--depth', '1', url, destination], { cwd: parent, env: childEnvironment({ GIT_TERMINAL_PROMPT: '0', ...auth }) });
    let errorText = '';
    child.stderr.on('data', (chunk) => { errorText += String(chunk); });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      resolve({ ok: false, error: 'Cloning took too long and was stopped.' });
    }, 120000);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: (token ? errorText.replaceAll(token, '') : errorText).trim().slice(-400) || 'git clone failed.' });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, error: 'git is not available on this computer.' });
    });
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });
  return NextResponse.json({ path: destination, name: repoName });
}
