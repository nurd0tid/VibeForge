import { NextResponse } from 'next/server';
import { readGithubToken } from '@/lib/github-token';

export async function GET() {
  const token = await readGithubToken();
  if (!token) return NextResponse.json({ error: 'Connect GitHub first.' }, { status: 401 });

  const res = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'VibeForge',
    },
  });
  if (!res.ok) return NextResponse.json({ error: 'GitHub could not list repositories.' }, { status: res.status });

  const data = await res.json();
  const repos = Array.isArray(data) ? data.map((repo) => ({
    name: String(repo.name || ''),
    fullName: String(repo.full_name || ''),
    private: Boolean(repo.private),
    description: String(repo.description || ''),
    cloneUrl: String(repo.clone_url || ''),
  })).filter((repo) => repo.cloneUrl) : [];

  return NextResponse.json({ repos });
}
