/**
 * P0-SEC-0002: encryption at rest for secrets the local server stores (connection passwords and SSH keys, provider API
 * keys, the NocoDB token, MCP server environment values, the GitHub token).
 *
 * The desktop main process keeps a random 32-byte data key in its user data folder, itself encrypted with Electron
 * safeStorage (macOS Keychain, Windows DPAPI, libsecret), and hands the key to the server it starts. Tests use
 * VIBEFORGE_E2E_SECRET_KEY so no test reaches an OS credential store. Without either key (a plain `pnpm dev` server),
 * values stay as they are and `secretBoxAvailable()` is false, which callers report instead of claiming encryption.
 *
 * Sealed values look like `vf1:<base64 iv|tag|ciphertext>`. Anything else is a legacy plaintext value: it is read as
 * is and rewritten sealed by the owning store (`migrateFile`), with a backup kept until the sealed file is verified.
 *
 * A key that exists but cannot be unlocked is different from having no key: stores then refuse to save a new secret
 * (`sealFor`) instead of writing it in plaintext beside the encrypted ones.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PREFIX = 'vf1:';
const KEY_SLOT = Symbol.for('vibeforge.secretBoxKey');
type Slot = { [KEY_SLOT]?: Buffer | null };

function key(): Buffer | null {
  const slot = globalThis as Slot;
  if (slot[KEY_SLOT] !== undefined) return slot[KEY_SLOT];
  const hex = [process.env.VIBEFORGE_SECRET_KEY, process.env.VIBEFORGE_E2E_SECRET_KEY].find((value) => /^[0-9a-f]{64}$/i.test(value ?? ''));
  slot[KEY_SLOT] = hex ? Buffer.from(hex, 'hex') : null;
  // The desktop key is not passed on to terminals, builds or other children this server starts later.
  delete process.env.VIBEFORGE_SECRET_KEY;
  return slot[KEY_SLOT];
}

/** Loads the key now (call early at server start so children never inherit it). */
export function primeSecretBox() {
  return key() !== null;
}

export function secretBoxAvailable() {
  return key() !== null;
}

/** Shown when secrets are encrypted but the key is out of reach; says what was not done and how to recover. */
const LOCKED_MESSAGE = 'VibeForge cannot unlock the key that encrypts saved secrets. Quit VibeForge, open it again and allow access to the system key store when asked.';

export class SecretStoreLockedError extends Error {
  constructor() { super(`The secret was not saved. ${LOCKED_MESSAGE}`); }
}

function holdsSealedValue(file: string) {
  try { return readFileSync(file, 'utf8').includes(PREFIX); } catch { return false; }
}

/**
 * ready: secrets are encrypted. locked: they were encrypted, but the key cannot be unlocked now (the desktop reported
 * it, or one of `files` already holds an encrypted value). none: this server has no key, so secrets are plain text.
 */
export function secretBoxState(files: string[] = []): 'ready' | 'locked' | 'none' {
  if (key()) return 'ready';
  return process.env.VIBEFORGE_SECRET_KEY_LOCKED === '1' || files.some(holdsSealedValue) ? 'locked' : 'none';
}

/** The seal function a store uses to write `file`: a new secret is refused while the key is locked. */
export function sealFor(file: string) {
  const locked = secretBoxState([file]) === 'locked';
  return (text: string | undefined) => {
    if (locked && text && !isSealed(text)) throw new SecretStoreLockedError();
    return seal(text);
  };
}

/** Opens a sealed value, or keeps it sealed when that is impossible, so one locked secret never hides a whole list. */
export function openOrKeep(value: string | undefined): string | undefined {
  try { return open(value); } catch { return value; }
}

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/** Seals `text` when a key is available; otherwise returns it unchanged. Empty values stay empty. */
export function seal(text: string | undefined): string | undefined {
  if (!text || isSealed(text)) return text;
  const secret = key();
  if (!secret) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${PREFIX}${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

/** Opens a sealed value; a legacy plaintext value is returned as is. Throws a readable error without the value. */
export function open(value: string | undefined): string | undefined {
  if (!isSealed(value)) return value;
  const secret = key();
  if (!secret) throw new Error(`A saved secret could not be read. ${LOCKED_MESSAGE}`);
  try {
    const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', secret, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('A saved secret could not be decrypted with this installation\'s key. Enter it again.');
  }
}

/** Writes `content` atomically with owner-only permissions. */
export function writePrivateFile(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Replaces a store file that still holds plaintext secrets with its sealed form: copies it to `<file>.plaintext-backup`,
 * writes the sealed content, reads it back and checks every secret opens to the original, then removes the backup.
 * If verification fails the original is restored from the backup.
 */
export function migrateFile(file: string, sealedContent: string, verify: (written: string) => boolean) {
  const backup = `${file}.plaintext-backup`;
  copyFileSync(file, backup);
  try {
    writePrivateFile(file, sealedContent);
    if (!verify(readFileSync(file, 'utf8'))) throw new Error('verification failed');
    rmSync(backup, { force: true });
  } catch (error) {
    if (existsSync(backup)) renameSync(backup, file);
    throw new Error('Saved secrets could not be encrypted; the file was left unchanged.', { cause: error });
  }
}

/** An environment value that may be sealed (for example NOCODB_API_TOKEN saved by Settings). */
export function envSecret(name: string): string {
  const value = process.env[name] || '';
  if (!isSealed(value)) return value;
  try { return open(value) ?? ''; } catch { return ''; }
}
