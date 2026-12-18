const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const isKey = (value) => /^[0-9a-f]{64}$/i.test(value ?? '');

/**
 * P0-SEC-0002: the data key the local server seals saved secrets with (secret-box.ts). A random 32-byte key kept in
 * user data, encrypted by safeStorage (OS-held key). Tests pass VIBEFORGE_E2E_SECRET_KEY and never reach the OS store.
 */
function makeServerSecretKey({ getSafeStorage, getUserData, env = process.env }) {
  const file = () => path.join(getUserData(), 'server-secret-key.enc');
  const osStore = () => {
    if (isKey(env.VIBEFORGE_E2E_SECRET_KEY) || env.VIBEFORGE_DISABLE_OS_SECRET_STORE === '1') return null;
    const safeStorage = getSafeStorage();
    return safeStorage.isEncryptionAvailable() ? safeStorage : null;
  };
  const unlock = (safeStorage, from) => {
    try {
      const hex = safeStorage.decryptString(fs.readFileSync(from));
      return isKey(hex) ? hex : null;
    } catch { return null; }
  };
  let prepared = null;
  let replaced = false;

  /** The key, created on first use; null when it cannot be unlocked or the OS offers no encryption. */
  function read() {
    if (isKey(env.VIBEFORGE_E2E_SECRET_KEY)) return env.VIBEFORGE_E2E_SECRET_KEY;
    const safeStorage = osStore();
    if (!safeStorage) return null;
    if (fs.existsSync(file())) return unlock(safeStorage, file());
    try {
      const hex = randomBytes(32).toString('hex');
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), safeStorage.encryptString(hex), { mode: 0o600, flag: 'wx' });
      return hex;
    } catch { return null; }
  }

  /** True when this installation already encrypts secrets but the key could not be unlocked; the server then refuses to save plaintext. */
  const locked = (key) => !key && fs.existsSync(file());

  /**
   * Replaces a key that can no longer be unlocked, in two steps so nothing is given up before a new key is known to
   * work. `prepare` writes the new key beside the old one and reads it back. `commit` renames the old key file to a
   * backup and puts the new one in its place. No file is deleted except an unused prepared key.
   */
  function reset(step) {
    if (replaced) return { error: 'The key was already reset. Quit VibeForge and open it again to finish.' };
    if (step === 'prepare') {
      const safeStorage = osStore();
      if (!safeStorage) return { error: 'The system key store is not available to VibeForge, so a new key could not be protected. Nothing was changed.' };
      if (fs.existsSync(file()) && unlock(safeStorage, file())) return { error: 'The existing key can be unlocked again, so nothing needs to be reset. Quit VibeForge and open it again.' };
      const next = `${file()}.new`;
      try {
        const hex = randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(next), { recursive: true });
        fs.rmSync(next, { force: true });
        fs.writeFileSync(next, safeStorage.encryptString(hex), { mode: 0o600, flag: 'wx' });
        if (unlock(safeStorage, next) !== hex) throw new Error('read back');
      } catch {
        fs.rmSync(next, { force: true });
        return { error: 'The system key store did not accept a new key. Nothing was changed.' };
      }
      prepared = next;
      return { ok: true };
    }
    if (step !== 'commit' || !prepared) return { error: 'Start the reset again.' };
    const backup = `${file()}.locked-${new Date().toISOString().replace(/[-:.]/g, '')}`;
    const had = fs.existsSync(file());
    try {
      if (had) fs.renameSync(file(), backup);
      try { fs.renameSync(prepared, file()); } catch (error) { if (had) fs.renameSync(backup, file()); throw error; }
    } catch { return { error: 'The new key could not be put in place. The old key file was kept.' }; }
    prepared = null;
    replaced = true;
    return { ok: true, backup: had ? path.basename(backup) : null };
  }

  return { read, locked, reset };
}

module.exports = { makeServerSecretKey };
