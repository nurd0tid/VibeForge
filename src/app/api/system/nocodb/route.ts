import { NextResponse } from 'next/server';
import { forgetNocoTables, nocodbTables, nocoStatusMessage, parseNocoIds, tableIdsFromMeta } from '@/lib/nocodb';
import { readStorageSettings, setStorageMode, storageMode, storageModeSource } from '@/lib/storage-mode';
import fs from 'fs/promises';
import path from 'path';
import { envSecret, isSealed, seal, sealFor, secretBoxAvailable, writePrivateFile } from '@/lib/secret-box';

const ENV_FILE = process.env.VIBEFORGE_ENV_FILE || path.join(/*turbopackIgnore: true*/ process.cwd(), '.env.local');
const KEYS = ['NOCODB_BASE_URL', 'NOCODB_WORKSPACE_ID', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN'] as const;

function missingKeys() {
  return KEYS.filter((key) => key !== 'NOCODB_WORKSPACE_ID' && !process.env[key]);
}

/** Checks the saved connection: the token and base answer, and the base has every table VibeForge uses. */
async function readEnvFile() {
  try { return await fs.readFile(ENV_FILE, 'utf8'); } catch { return ''; }
}

/** Disconnects NocoDB: removes the saved connection. Refused while NocoDB is the storage provider. */
export async function DELETE() {
  if (storageMode() === 'nocodb') {
    return NextResponse.json({ error: 'NocoDB is the storage provider. Switch to local storage (or migrate your data to it) in Settings → Data Storage before disconnecting.' }, { status: 409 });
  }
  if (readStorageSettings().migrating) return NextResponse.json({ error: 'A migration is running; disconnect after it finishes.' }, { status: 409 });
  const text = await readEnvFile();
  const kept = text.split('\n').filter((line) => !KEYS.some((key) => line.startsWith(`${key}=`)));
  await fs.writeFile(ENV_FILE, kept.join('\n').replace(/\n*$/, '\n'), 'utf8');
  for (const key of KEYS) delete process.env[key];
  forgetNocoTables();
  return NextResponse.json({ ok: true, configured: false });
}

/** P0-SEC-0002: the API token is saved sealed in the env file when this server has a key. */
const stored = (key: string, value: string) => (key === 'NOCODB_API_TOKEN' ? sealFor(ENV_FILE)(value) ?? value : value);

/** Rewrites a plaintext NOCODB_API_TOKEN line of the env file sealed (backup kept until the sealed file is verified). */
async function migrateEnvToken() {
  if (!secretBoxAvailable()) return;
  const text = await readEnvFile();
  const line = text.split('\n').find((entry) => entry.startsWith('NOCODB_API_TOKEN='));
  const value = line?.slice('NOCODB_API_TOKEN='.length) ?? '';
  if (!value || isSealed(value)) return;
  const backup = `${ENV_FILE}.plaintext-backup`;
  await fs.copyFile(ENV_FILE, backup);
  try {
    writePrivateFile(ENV_FILE, text.split('\n').map((entry) => (entry === line ? `NOCODB_API_TOKEN=${seal(value)}` : entry)).join('\n'));
    const check = (await readEnvFile()).split('\n').find((entry) => entry.startsWith('NOCODB_API_TOKEN='))?.slice('NOCODB_API_TOKEN='.length);
    process.env.NOCODB_API_TOKEN = check;
    if (envSecret('NOCODB_API_TOKEN') !== value) throw new Error('verification failed');
    await fs.rm(backup, { force: true });
  } catch {
    await fs.rename(backup, ENV_FILE).catch(() => {});
    process.env.NOCODB_API_TOKEN = value;
  }
}

async function probe(): Promise<{ reachable: boolean; problem?: string; missingTables?: string[] }> {
  const baseUrl = process.env.NOCODB_BASE_URL || 'https://app.nocodb.com';
  const baseId = process.env.NOCODB_BASE_ID || '';
  const token = envSecret('NOCODB_API_TOKEN');
  if (!baseId || !token) return { reachable: false };
  try {
    const res = await fetch(`${baseUrl}/api/v1/db/meta/projects/${baseId}/tables`, { headers: { 'xc-token': token }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { reachable: false, problem: nocoStatusMessage(res.status, res.statusText) };
    const ids = tableIdsFromMeta(await res.json());
    const missingTables = nocodbTables.filter((table) => !ids[table]);
    return missingTables.length
      ? { reachable: true, missingTables, problem: `The base answered, but it has no ${missingTables.join(', ')} table${missingTables.length > 1 ? 's' : ''}. Create ${missingTables.length > 1 ? 'them' : 'it'} as described in docs/database/nocodb-schema.md.` }
      : { reachable: true };
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    return { reachable: false, problem: timeout ? `${baseUrl} did not answer within 5 seconds. Check the base URL and your network.` : `Could not reach ${baseUrl}. Check the base URL and your network.` };
  }
}

export async function GET() {
  await migrateEnvToken();
  const missing = missingKeys();
  const check = missing.length === 0 ? await probe() : { reachable: false };
  const mode = storageMode();
  return NextResponse.json({
    configured: missing.length === 0,
    ...check,
    // Which provider holds projects and tasks. In local mode NocoDB is optional, so its absence is not a problem.
    storageMode: mode,
    storageReady: mode === 'local' || ('reachable' in check && check.reachable && !('problem' in check && check.problem)),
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
  // The base field takes a base ID or a pasted NocoDB URL; a workspace or table ID there is refused with the reason.
  if (updates.NOCODB_BASE_ID) {
    const parsed = parseNocoIds(updates.NOCODB_BASE_ID);
    if (parsed.problem || !parsed.baseId) return NextResponse.json({ error: parsed.problem ?? 'Base ID is required.', field: 'NOCODB_BASE_ID' }, { status: 400 });
    updates.NOCODB_BASE_ID = parsed.baseId;
    if (parsed.workspaceId && !updates.NOCODB_WORKSPACE_ID) updates.NOCODB_WORKSPACE_ID = parsed.workspaceId;
  }
  if (updates.NOCODB_WORKSPACE_ID && !/^w[a-z0-9]{6,}$/i.test(updates.NOCODB_WORKSPACE_ID)) {
    const parsed = parseNocoIds(updates.NOCODB_WORKSPACE_ID);
    if (!parsed.workspaceId) return NextResponse.json({ error: `${updates.NOCODB_WORKSPACE_ID} is not a workspace ID; those start with w. The workspace ID is optional: leave it empty if unsure.`, field: 'NOCODB_WORKSPACE_ID' }, { status: 400 });
    updates.NOCODB_WORKSPACE_ID = parsed.workspaceId;
  }
  if (updates.NOCODB_BASE_URL && !/^https?:\/\/[^\s/]+/i.test(updates.NOCODB_BASE_URL)) {
    return NextResponse.json({ error: 'The base URL must start with http:// or https://, such as https://app.nocodb.com.', field: 'NOCODB_BASE_URL' }, { status: 400 });
  }
  if (updates.NOCODB_BASE_URL) updates.NOCODB_BASE_URL = updates.NOCODB_BASE_URL.replace(/\/+$/, '').replace(/\/#.*$/, '');
  if (!updates.NOCODB_BASE_ID && !process.env.NOCODB_BASE_ID) {
    return NextResponse.json({ error: 'Base ID is required.' }, { status: 400 });
  }
  if (!updates.NOCODB_API_TOKEN && !process.env.NOCODB_API_TOKEN) {
    return NextResponse.json({ error: 'API token is required.' }, { status: 400 });
  }

  const sealed: Record<string, string> = {};
  try {
    for (const [key, value] of Object.entries(updates)) sealed[key] = stored(key, value);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save the token.' }, { status: 409 });
  }

  // Saving a connection never changes the storage provider: an install on local storage by default keeps it
  // (otherwise new credentials would look like an existing NocoDB install and switch it).
  if (storageModeSource() === 'default') setStorageMode('local');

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
    return `${match[1]}=${sealed[match[1]]}`;
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) lines.push(`${key}=${sealed[key]}`);
    process.env[key] = value;
  }
  const output = lines.join('\n').replace(/\n*$/, '\n');
  writePrivateFile(ENV_FILE, output);

  forgetNocoTables();
  const missing = missingKeys();
  const check = missing.length === 0 ? await probe() : { reachable: false };
  return NextResponse.json({ ok: true, configured: missing.length === 0, ...check, missing });
}
