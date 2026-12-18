import fs from 'node:fs';
import { NextResponse } from 'next/server';
import { DB_FILE, dataDir, listBackups, localDatabaseExists, localStore, restoreBackup, SCHEMA_VERSION, setAsideDatabase, backupCounts } from '@/lib/local-store';
import { forgetNocoTables, isNocoDBConfigured, storageErrorStatus } from '@/lib/nocodb';
import { latestRun, validateNocoDB } from '@/lib/storage-migration';
import { readStorageSettings, setStorageMode, storageMode, storageModeSource } from '@/lib/storage-mode';
import path from 'node:path';

export const dynamic = 'force-dynamic';

const fail = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: storageErrorStatus(error) });

/** Everything the Data Storage settings show: active provider, where data lives, backups, connection and migration. */
export async function GET(request: Request) {
  const probe = new URL(request.url).searchParams.get('probe') !== '0';
  const dir = dataDir();
  const file = path.join(dir, DB_FILE);
  let local: Record<string, unknown>;
  try {
    const existed = localDatabaseExists(dir);
    const store = storageMode() === 'local' || existed ? localStore() : null;
    local = {
      file,
      exists: Boolean(store),
      bytes: store && fs.existsSync(file) ? fs.statSync(file).size : 0,
      schemaVersion: SCHEMA_VERSION,
      counts: store?.counts() ?? null,
      problems: store?.integrity() ?? [],
    };
  } catch (error) {
    local = { file, exists: localDatabaseExists(dir), error: error instanceof Error ? error.message : String(error), counts: null, problems: [] };
  }
  let migration = null;
  try { migration = local.exists && !local.error ? latestRun() : null; } catch { migration = null; }
  const configured = isNocoDBConfigured();
  const validation = configured && probe ? await validateNocoDB() : null;
  return NextResponse.json({
    mode: storageMode(),
    modeSource: storageModeSource(),
    dataDir: dir,
    local,
    backups: listBackups(dir).map(({ name, bytes, createdAt, kind }) => ({ name, bytes, createdAt, kind })),
    nocodb: {
      configured,
      baseUrl: process.env.NOCODB_BASE_URL || '',
      baseId: process.env.NOCODB_BASE_ID || '',
      workspaceId: process.env.NOCODB_WORKSPACE_ID || '',
      checked: Boolean(validation),
      ok: validation?.ok ?? false,
      problems: validation?.problems ?? [],
      warnings: validation?.warnings ?? [],
      missingTables: validation?.missingTables ?? [],
      missingColumns: validation?.missingColumns ?? {},
    },
    migrating: readStorageSettings().migrating ?? null,
    migration,
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { action?: string; mode?: string; name?: string; confirm?: boolean };
  try {
    if (readStorageSettings().migrating && body.action !== 'reconnect') {
      return NextResponse.json({ error: 'A migration is running. Wait for it to finish, or cancel it, first.' }, { status: 409 });
    }
    switch (body.action) {
      case 'set-mode': {
        if (body.mode === 'local') { setStorageMode('local'); localStore(); return NextResponse.json({ ok: true, mode: 'local' }); }
        if (body.mode !== 'nocodb') return NextResponse.json({ error: 'Choose local or nocodb.' }, { status: 400 });
        // NocoDB becomes the provider only once it answers with every table; otherwise nothing changes.
        const validation = await validateNocoDB();
        if (!validation.ok) return NextResponse.json({ error: `NocoDB cannot be used yet: ${validation.problems.join(' ')}`, problems: validation.problems }, { status: 400 });
        setStorageMode('nocodb');
        return NextResponse.json({ ok: true, mode: 'nocodb', warnings: validation.warnings });
      }
      case 'reconnect': {
        forgetNocoTables();
        const validation = await validateNocoDB();
        return NextResponse.json({ ok: validation.ok, problems: validation.problems, warnings: validation.warnings });
      }
      case 'backup': {
        const backup = localStore().backup('manual');
        return NextResponse.json({ ok: true, backup: { name: backup.name, bytes: backup.bytes } });
      }
      case 'restore-backup': {
        if (!body.name) return NextResponse.json({ error: 'Choose a backup to restore.' }, { status: 400 });
        if (!body.confirm) return NextResponse.json({ error: 'Restoring replaces the local records; confirm it first.' }, { status: 400 });
        const counts = backupCounts(body.name);
        const saved = restoreBackup(body.name);
        return NextResponse.json({ ok: true, restored: body.name, counts, previousSavedAs: saved.name, mode: storageMode() });
      }
      case 'set-aside': {
        if (!body.confirm) return NextResponse.json({ error: 'Starting a new local database needs confirmation.' }, { status: 400 });
        const aside = setAsideDatabase();
        return NextResponse.json({ ok: true, keptAs: path.basename(aside) });
      }
      default:
        return NextResponse.json({ error: `Unknown action ${body.action ?? '(none)'}.` }, { status: 400 });
    }
  } catch (error) {
    return fail(error);
  }
}
