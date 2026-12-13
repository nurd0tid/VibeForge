import { NextResponse } from 'next/server';
import { nocodbTableId } from '@/lib/nocodb';
import fs from 'fs/promises';
import path from 'path';

const ENV_FILE = process.env.VIBEFORGE_ENV_FILE || path.join(/*turbopackIgnore: true*/ process.cwd(), '.env.local');
const KEYS = ['NOCODB_BASE_URL', 'NOCODB_WORKSPACE_ID', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN'] as const;

function missingKeys() {
  return KEYS.filter((key) => key !== 'NOCODB_WORKSPACE_ID' && !process.env[key]);
}

async function probe() {
  const baseUrl = process.env.NOCODB_BASE_URL || 'https://app.nocodb.com';
  const baseId = process.env.NOCODB_BASE_ID || '';
  const token = process.env.NOCODB_API_TOKEN || '';
  if (!baseId || !token) return false;
  try {
    const res = await fetch(`${baseUrl}/api/v1/db/data/noco/${baseId}/${nocodbTableId('projects')}?limit=1`, {
      headers: { 'xc-token': token },
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET() {
  const missing = missingKeys();
  const reachable = missing.length === 0 ? await probe() : false;
  return NextResponse.json({
    configured: missing.length === 0,
    reachable,
    missing,
    baseUrl: process.env.NOCODB_BASE_URL || '',
    workspaceId: process.env.NOCODB_WORKSPACE_ID || '',
    baseId: process.env.NOCODB_BASE_ID || '',
    tokenSaved: Boolean(process.env.NOCODB_API_TOKEN),
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const updates: Record<string, string> = {};
  for (const key of KEYS) {
    const value = typeof body[key] === 'string' ? body[key].trim() : '';
    if (key === 'NOCODB_API_TOKEN' && !value) continue;
    if (value) updates[key] = value;
  }
  if (!updates.NOCODB_BASE_ID && !process.env.NOCODB_BASE_ID) {
    return NextResponse.json({ error: 'Base ID is required.' }, { status: 400 });
  }
  if (!updates.NOCODB_API_TOKEN && !process.env.NOCODB_API_TOKEN) {
    return NextResponse.json({ error: 'API token is required.' }, { status: 400 });
  }

  let text = '';
  try {
    text = await fs.readFile(ENV_FILE, 'utf8');
  } catch {
    text = '';
  }
  const seen = new Set<string>();
  const lines = text.split('\n').map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/);
    if (!match || !(match[1] in updates)) return line;
    seen.add(match[1]);
    return `${match[1]}=${updates[match[1]]}`;
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) lines.push(`${key}=${value}`);
    process.env[key] = value;
  }
  const output = lines.join('\n').replace(/\n*$/, '\n');
  await fs.writeFile(ENV_FILE, output, 'utf8');

  const missing = missingKeys();
  const reachable = missing.length === 0 ? await probe() : false;
  return NextResponse.json({ ok: true, configured: missing.length === 0, reachable, missing });
}
