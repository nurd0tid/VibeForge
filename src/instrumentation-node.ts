import { primeSecretBox } from './lib/secret-box.ts';

/**
 * The packaged server starts while Electron is still initialising, before the OS key store can be used, so it asks the
 * desktop main process for the secret-store key over their private channel. Next.js holds requests until this resolves.
 */
async function receiveDesktopKey() {
  const requested = process.env.VIBEFORGE_SECRET_KEY_CHANNEL === '1';
  delete process.env.VIBEFORGE_SECRET_KEY_CHANNEL;
  if (!requested || !process.send) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      process.off('message', onMessage);
      resolve();
    };
    const onMessage = (message: { type?: string; key?: string | null; locked?: boolean }) => {
      if (message?.type !== 'secret-key') return;
      if (message.key) process.env.VIBEFORGE_SECRET_KEY = message.key;
      if (message.locked) process.env.VIBEFORGE_SECRET_KEY_LOCKED = '1';
      finish();
    };
    // No answer usually means the OS is still asking the user for access: treat the key as locked, not as absent.
    const timer = setTimeout(() => {
      process.env.VIBEFORGE_SECRET_KEY_LOCKED = '1';
      finish();
    }, 40_000);
    process.on('message', onMessage);
    process.send!({ type: 'secret-key:request' });
  });
}

export async function registerNode() {
  await receiveDesktopKey();
  // P0-SEC-0002: take the secret-store key out of the environment before terminals or builds are started.
  primeSecretBox();
}
