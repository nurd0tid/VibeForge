// Encryption for secrets VibeForge stores on disk (API Workbench secret variables, Docker registry sign-ins).
// Normally Electron safeStorage, whose key is held by the OS (macOS Keychain, Windows DPAPI, libsecret).
// Tests must never reach an OS credential store, so two explicit switches exist:
// - VIBEFORGE_E2E_SECRET_KEY (64 hex chars): AES-256-GCM with that key in this process; persistence still works.
// - VIBEFORGE_DISABLE_OS_SECRET_STORE=1: no encryption, so callers keep secrets for the session only.
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');

function makeSecretCipher(safeStorage) {
  const testKey = () => {
    const hex = process.env.VIBEFORGE_E2E_SECRET_KEY;
    return hex && /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
  };
  const kind = () => {
    if (testKey()) return 'test-key';
    if (process.env.VIBEFORGE_DISABLE_OS_SECRET_STORE === '1') return 'none';
    return safeStorage?.isEncryptionAvailable?.() ? 'os' : 'none';
  };
  return {
    kind,
    available: () => kind() !== 'none',
    encrypt(text) {
      const key = testKey();
      if (key) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
        return `t1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
      }
      if (kind() !== 'os') throw new Error('Secret encryption is not available.');
      return safeStorage.encryptString(String(text)).toString('base64');
    },
    decrypt(value) {
      const text = String(value);
      if (text.startsWith('t1:')) {
        const key = testKey();
        if (!key) throw new Error('This secret was written with a test key.');
        const raw = Buffer.from(text.slice(3), 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
      }
      if (kind() !== 'os') throw new Error('Secret encryption is not available.');
      return safeStorage.decryptString(Buffer.from(text, 'base64'));
    },
  };
}

module.exports = { makeSecretCipher };
