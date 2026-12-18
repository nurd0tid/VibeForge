// P0-SEC-0002: recovery when the encryption key is lost for good. Lists what can no longer be read, then keeps every
// affected file as a renamed backup and writes it back with only the unreadable values removed. The desktop replaces
// the key itself (desktop/server-secret-key.cjs). No file is deleted.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isSealed, secretBoxState, writePrivateFile } from './secret-box.ts';

export interface SecretStoreFile { label: string; file: string }

const names: Record<string, string> = { password: 'password', privateKey: 'SSH private key', passphrase: 'key passphrase', directApiKey: 'API key', token: 'token' };
/** Maps whose entries are named by the user: the name stays and only the value goes. */
const namedValues = new Set(['env', 'variables']);

/** Removes sealed values from parsed JSON in place and returns a description of each. */
function strip(node: unknown, owner: string, parentKey: string, found: string[]) {
  if (!node || typeof node !== 'object') return;
  const record = node as Record<string, unknown>;
  const own = (value: unknown) => (typeof value === 'string' && value && !isSealed(value) ? value : '');
  const name = own(record.name) || own((record.provider as Record<string, unknown> | undefined)?.name) || owner;
  for (const [key, value] of Object.entries(record)) {
    if (!isSealed(value)) { strip(value, name, key, found); continue; }
    const named = namedValues.has(parentKey);
    found.push(`${name ? `${name}: ` : ''}${named ? key : names[key] ?? key}`);
    if (named) record[key] = ''; else delete record[key];
  }
}

function withoutSecrets(text: string) {
  const found: string[] = [];
  if (!text.trimStart().startsWith('{') && !text.trimStart().startsWith('[')) {
    const lines = text.split('\n').map((line) => {
      const match = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*["']?vf1:/.exec(line);
      if (!match) return line;
      found.push(match[1]);
      return `${match[1]}=`;
    });
    return { text: lines.join('\n'), found };
  }
  const parsed = JSON.parse(text);
  strip(parsed, '', '', found);
  return { text: JSON.stringify(parsed, null, 2), found };
}

function plan(stores: SecretStoreFile[]) {
  return stores.filter((store) => existsSync(store.file)).map((store) => {
    const original = readFileSync(store.file, 'utf8');
    try { return { ...store, original, ...withoutSecrets(original) }; } catch { throw new Error(`The file for ${store.label.toLowerCase()} is not valid, so nothing was reset.`); }
  }).filter((store) => store.found.length > 0);
}

/** What a reset would make unreadable, grouped by store. Names only, never a value or a path. */
export function affectedSecrets(stores: SecretStoreFile[]) {
  return plan(stores).map(({ label, found }) => ({ label, items: found }));
}

/** `confirmed` is the list the user saw; a reset of anything else is refused. Returns the backup file names. */
export function resetSecrets(stores: SecretStoreFile[], confirmed: { label: string; items: string[] }[]) {
  if (secretBoxState(stores.map((store) => store.file)) !== 'locked') throw new Error('Saved secrets are not locked, so nothing was reset.');
  const planned = plan(stores);
  if (JSON.stringify(planned.map(({ label, found }) => ({ label, items: found }))) !== JSON.stringify(confirmed)) throw new Error('Saved secrets changed since this list was shown. Nothing was reset; review the list again.');
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const backups = planned.map((store) => {
    const backup = `${store.file}.locked-${stamp}`;
    writeFileSync(backup, store.original, { mode: 0o600, flag: 'wx' });
    if (readFileSync(backup, 'utf8') !== store.original) throw new Error('A backup could not be verified. Nothing was reset.');
    return path.basename(backup);
  });
  for (const store of planned) writePrivateFile(store.file, store.text);
  return backups;
}
