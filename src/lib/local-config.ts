import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type { ApiKeyMode, BaseRecord, Provider } from '@/types';
import { isSealed, migrateFile, open, openOrKeep, seal, sealFor, secretBoxAvailable, SecretStoreLockedError } from './secret-box.ts';

const LEGACY_CONFIG_FILE = path.join(/* turbopackIgnore: true */ process.cwd(), '.vibeforge', 'providers.local.json');
export const CONFIG_FILE = process.env.VIBEFORGE_PROVIDER_CONFIG_FILE || LEGACY_CONFIG_FILE;

export interface LocalProviderConfig {
  directApiKey?: string;
  apiKeyMode?: ApiKeyMode;
  apiKeyEnvName?: string;
  presetId?: string;
  provider?: Provider;
}

type LocalConfigMap = Record<string, LocalProviderConfig>;

// P0-SEC-0002: direct API keys are sealed at rest (see secret-box.ts); legacy plaintext keys are migrated on read.
const mapKeys = (config: LocalConfigMap, change: (value: string | undefined) => string | undefined): LocalConfigMap =>
  Object.fromEntries(Object.entries(config).map(([id, entry]) => [id, entry?.directApiKey ? { ...entry, directApiKey: change(entry.directApiKey) } : entry]));

function readConfig(file: string): LocalConfigMap | undefined {
  let stored: LocalConfigMap;
  try {
    stored = JSON.parse(fs.readFileSync(file, 'utf-8')) as LocalConfigMap;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Could not read the local provider configuration.', { cause: error });
  }
  const plain = mapKeys(stored, openOrKeep);
  if (file === CONFIG_FILE && secretBoxAvailable() && Object.values(stored).some((entry) => entry?.directApiKey && !isSealed(entry.directApiKey))) {
    migrateFile(file, JSON.stringify(mapKeys(plain, seal), null, 2), (written) => JSON.stringify(mapKeys(JSON.parse(written) as LocalConfigMap, openOrKeep)) === JSON.stringify(plain));
  }
  return plain;
}

export function getLocalConfig(): LocalConfigMap {
  const current = readConfig(CONFIG_FILE);
  if (current) return current;
  if (CONFIG_FILE === LEGACY_CONFIG_FILE) return {};
  const legacy = readConfig(LEGACY_CONFIG_FILE);
  if (legacy) saveLocalConfig(legacy);
  return legacy || {};
}

function saveLocalConfig(config: LocalConfigMap): void {
  const temporaryFile = `${CONFIG_FILE}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temporaryFile, JSON.stringify(mapKeys(config, sealFor(CONFIG_FILE)), null, 2), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporaryFile, CONFIG_FILE);
  } catch (error) {
    try { fs.unlinkSync(temporaryFile); } catch {}
    if (error instanceof SecretStoreLockedError) throw error;
    throw new Error('Could not save the local provider configuration.', { cause: error });
  }
}

export function getProviderLocalConfig(providerId: string | number): LocalProviderConfig | null {
  const config = getLocalConfig();
  return config[String(providerId)] || null;
}

export function setProviderLocalConfig(providerId: string | number, data: LocalProviderConfig): void {
  const config = getLocalConfig();
  config[String(providerId)] = {
    ...config[String(providerId)],
    ...data,
  };
  saveLocalConfig(config);
}

export function createLocalProvider(fields: Omit<Provider, keyof BaseRecord>, credentials: LocalProviderConfig): Provider {
  const config = getLocalConfig();
  const now = new Date();
  // NocoDB assigns positive record IDs. Local IDs share the same numeric API.
  let id = -now.getTime();
  while (config[id]) id -= 1;
  const timestamp = now.toISOString();
  const provider = { ...fields, Id: id, CreatedAt: timestamp, UpdatedAt: timestamp };
  config[id] = { ...credentials, provider };
  saveLocalConfig(config);
  return provider;
}

export function deleteProviderLocalConfig(providerId: string | number): void {
  const config = getLocalConfig();
  if (!config[String(providerId)]) return;
  delete config[String(providerId)];
  saveLocalConfig(config);
}

export function resolveApiKey(
  providerId: string | number,
  mode?: ApiKeyMode,
  envName?: string,
  directKey?: string
): string {
  const local = getProviderLocalConfig(providerId);
  const effectiveMode = mode || local?.apiKeyMode || 'direct-local';
  if (effectiveMode === 'env') {
    const name = envName ?? local?.apiKeyEnvName;
    return name ? process.env[name] || '' : '';
  }
  if (effectiveMode === 'direct-local') {
    // Opened only here: a key that cannot be unlocked is reported, never sent to the provider in its sealed form.
    return open(directKey || local?.directApiKey) || '';
  }
  if (effectiveMode === 'temporary') {
    return directKey || '';
  }
  return '';
}
