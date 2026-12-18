import { NextRequest, NextResponse } from 'next/server';
import { clearGithubToken, readGithubToken, writeGithubToken } from '@/lib/github-token';

async function githubUser(token: string) {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'VibeForge',
    },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return typeof data.login === 'string' ? data.login : null;
}

export async function GET() {
  const token = await readGithubToken();
  if (!token) return NextResponse.json({ connected: false });
  const login = await githubUser(token);
  if (!login) return NextResponse.json({ connected: false });
  return NextResponse.json({ connected: true, login });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || '').trim();
  if (!token || token.length < 8 || /[\r\n]/.test(token)) {
    return NextResponse.json({ error: 'Paste a GitHub token with access to your repositories.' }, { status: 400 });
  }
  const login = await githubUser(token);
  if (!login) {
    return NextResponse.json({ error: 'GitHub did not accept that token.' }, { status: 401 });
  }
  try {
    await writeGithubToken(token);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save the token.' }, { status: 500 });
  }
  return NextResponse.json({ connected: true, login });
}

export async function DELETE() {
  await clearGithubToken();
  return NextResponse.json({ connected: false });
}
