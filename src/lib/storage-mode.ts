// Which provider holds project-management data: the local database (default) or NocoDB. The choice is saved in
// storage.json next to the local database. Without a saved choice, an install that already has NocoDB credentials keeps
// NocoDB (as before local storage existed); every other install uses local storage.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './local-store.ts';
import { StorageError } from './storage-tables.ts';

export type StorageMode = 'local' | 'nocodb';
export interface StorageSettings {
  mode?: StorageMode;
  chosenAt?: string;
  /** Set while records are being moved between providers; writes wait until it is cleared. */
  migrating?: { runId: number; direction: string; since: string } | null;
}

export const nocodbCredentialsPresent = () => Boolean(process.env.NOCODB_BASE_ID && process.env.NOCODB_API_TOKEN);

const settingsFile = () => path.join(dataDir(), 'storage.json');
let cache: { file: string; mtimeMs: number; settings: StorageSettings } | undefined;

export function readStorageSettings(): StorageSettings {
  const file = settingsFile();
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(file).mtimeMs; } catch { /* no saved choice yet */ }
  if (cache && cache.file === file && cache.mtimeMs === mtimeMs) return cache.settings;
  let settings: StorageSettings = {};
  if (mtimeMs >= 0) {
    try { settings = JSON.parse(fs.readFileSync(file, 'utf8')) as StorageSettings; } catch {
      throw new StorageError(`${file} is not valid JSON. Fix or delete it, then choose the storage mode again in Settings → Data Storage.`, 500);
    }
  }
  cache = { file, mtimeMs, settings };
  return settings;
}

export function writeStorageSettings(update: Partial<StorageSettings>): StorageSettings {
  const file = settingsFile();
  const next = { ...readStorageSettings(), ...update };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(temp, file);
  cache = undefined;
  return next;
}

export function storageMode(): StorageMode {
  const saved = readStorageSettings().mode;
  if (saved === 'local' || saved === 'nocodb') return saved;
  return nocodbCredentialsPresent() ? 'nocodb' : 'local';
}

/** Where the mode came from, for the Settings page. */
export function storageModeSource(): 'saved' | 'existing-nocodb' | 'default' {
  const saved = readStorageSettings().mode;
  if (saved === 'local' || saved === 'nocodb') return 'saved';
  return nocodbCredentialsPresent() ? 'existing-nocodb' : 'default';
}

export function setStorageMode(mode: StorageMode) {
  return writeStorageSettings({ mode, chosenAt: new Date().toISOString() });
}

/** Refuses writes while a migration moves records, so nothing is written to a store that is being copied. */
export function assertNotMigrating() {
  const migrating = readStorageSettings().migrating;
  if (migrating) throw new StorageError(`Data is being moved between storage providers (run ${migrating.runId}). Changes are paused until it finishes; see Settings → Data Storage.`, 423);
}
