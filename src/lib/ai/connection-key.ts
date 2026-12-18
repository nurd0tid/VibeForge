import { getProviderLocalConfig, resolveApiKey } from '@/lib/local-config';
import { getField } from '@/lib/nocodb-fields';
import { getProvider } from '@/lib/providers';
import { chooseConnectionKey, type ConnectionInput } from './connection-key-rule';

/** The key for testing a connection or listing models; the rule is in connection-key-rule.ts. */
export async function connectionKey(input: ConnectionInput): Promise<string> {
  const { providerId } = input;
  const local = providerId ? getProviderLocalConfig(providerId) : null;
  const provider = local && (local.provider ?? await getProvider(Number(providerId)));
  const choice = chooseConnectionKey(input, local && {
    baseUrl: getField(provider as unknown as Record<string, unknown>, 'base_url', 'Base URL'),
    apiKeyMode: local.apiKeyMode, apiKeyEnvName: local.apiKeyEnvName,
  });
  if (choice.use === 'typed') return choice.key;
  if (choice.use === 'variable') return process.env[choice.name] || '';
  return choice.use === 'saved' && providerId ? resolveApiKey(providerId, 'direct-local') : '';
}
