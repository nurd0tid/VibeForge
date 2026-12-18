export type ConnectionInput = {
  providerId?: string | number | null; baseUrl?: string; apiKeyMode?: string; apiKeyEnvName?: string; directApiKey?: string;
};
export type SavedConnection = { baseUrl: string; apiKeyMode?: string; apiKeyEnvName?: string };
export type KeyChoice = { use: 'none' } | { use: 'typed'; key: string } | { use: 'saved' } | { use: 'variable'; name: string };

/** The app's own settings. They are never a provider key. */
const APP_VARIABLE = /^(NOCODB_|VIBEFORGE_|NEXT_|NODE_|ELECTRON_)/i;
const originOf = (value: string | undefined) => { try { return new URL(String(value)).origin; } catch { return null; } };

/**
 * Which key a connection test or model list may send. A key typed into the form goes to the address in the form. A saved
 * key only ever goes to the server it was saved for, so changing the address never sends it somewhere new.
 */
export function chooseConnectionKey(input: ConnectionInput, saved: SavedConnection | null): KeyChoice {
  const mode = input.apiKeyMode || saved?.apiKeyMode || 'direct-local';
  if (mode === 'none') return { use: 'none' };
  if (mode !== 'env' && input.directApiKey) {
    if (input.directApiKey.startsWith('vf1:')) throw new Error('Enter the API key itself, not its stored form.');
    return { use: 'typed', key: input.directApiKey };
  }
  if (mode === 'temporary') return { use: 'none' };
  const name = input.apiKeyEnvName || saved?.apiKeyEnvName || '';
  if (mode === 'env') {
    if (!name) return { use: 'none' };
    if (APP_VARIABLE.test(name)) throw new Error(`${name} is a VibeForge setting, not an API key.`);
    if (!saved || name !== saved.apiKeyEnvName) return { use: 'variable', name };
  }
  if (!saved) return { use: 'none' };
  const origin = originOf(saved.baseUrl);
  if (!origin || origin !== originOf(input.baseUrl)) {
    throw new Error(mode === 'env'
      ? 'The address was changed. Save the provider before testing, so its key is not sent to a new server by accident.'
      : 'The address was changed. Enter the API key again to test it, so the saved key is not sent to a new server.');
  }
  return mode === 'env' ? { use: 'variable', name } : { use: 'saved' };
}
