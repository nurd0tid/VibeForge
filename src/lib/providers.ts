import { isQuietListError } from '@/lib/api-helpers';
import { createLocalProvider, getLocalConfig, getProviderLocalConfig, setProviderLocalConfig } from '@/lib/local-config';
import type { LocalProviderConfig } from '@/lib/local-config';
import { createRecord, deleteRecord, getRecord, isNocoDBConfigured, listRecords, NocoDBError } from '@/lib/nocodb';
import { PROVIDER_FIELD_MAP, toNocoDBFields } from '@/lib/nocodb-fields';
import type { BaseRecord, NocoDBListResponse, Provider } from '@/types';

type ProviderFields = Omit<Provider, keyof BaseRecord | 'config'>;
export type ProviderInput = Partial<ProviderFields> & Pick<LocalProviderConfig, 'apiKeyMode' | 'apiKeyEnvName' | 'directApiKey' | 'presetId'>;

export function providerFields(input: ProviderInput): Partial<ProviderFields> {
  const { name, type, base_url, default_model, is_active, supports_reasoning, supports_tools, context_window, max_output_tokens } = input;
  return Object.fromEntries(Object.entries({
    name, type, base_url, default_model, is_active, supports_reasoning, supports_tools, context_window, max_output_tokens,
  }).filter(([, value]) => value !== undefined));
}

export function providerCredentials(input: ProviderInput, previous?: LocalProviderConfig | null): LocalProviderConfig {
  const apiKeyMode = input.apiKeyMode ?? previous?.apiKeyMode;
  return {
    apiKeyMode,
    apiKeyEnvName: input.apiKeyEnvName ?? previous?.apiKeyEnvName,
    presetId: input.presetId ?? previous?.presetId,
    directApiKey: (apiKeyMode ?? 'direct-local') === 'direct-local'
      ? input.directApiKey || previous?.directApiKey
      : undefined,
  };
}

export function cloudProviderFields(fields: Partial<ProviderFields>) {
  return toNocoDBFields(fields, PROVIDER_FIELD_MAP) as Partial<Provider>;
}

export async function listProviders(limit: number, offset: number): Promise<NocoDBListResponse<Provider>> {
  const local = Object.values(getLocalConfig())
    .flatMap(({ provider }) => provider ? [provider] : [])
    .sort((a, b) => a.Id - b.Id);
  const list = local.slice(offset, offset + limit);
  let totalRows = local.length;

  if (isNocoDBConfigured()) {
    try {
      const remaining = limit - list.length;
      const cloud = await listRecords<Provider>('providers', {
        limit: Math.max(remaining, 1),
        offset: Math.max(0, offset - local.length),
      });
      list.push(...cloud.list.slice(0, remaining));
      totalRows += cloud.pageInfo.totalRows;
    } catch (error) {
      if (!local.length && !isQuietListError(error)) throw error;
    }
  }

  return {
    list,
    pageInfo: {
      totalRows,
      page: Math.floor(offset / limit) + 1,
      pageSize: limit,
      isFirstPage: offset === 0,
      isLastPage: offset + limit >= totalRows,
    },
  };
}

export async function getProvider(id: number): Promise<Provider> {
  if (id > 0) return getRecord<Provider>('providers', id);
  const provider = getProviderLocalConfig(id)?.provider;
  if (!provider) throw new NocoDBError('Provider not found.', 404);
  return provider;
}

export async function createProvider(input: ProviderInput & { name: string; type: string }): Promise<Provider> {
  const fields = {
    is_active: true,
    supports_reasoning: false,
    supports_tools: false,
    ...providerFields(input),
    name: input.name,
    type: input.type,
  };
  const credentials = providerCredentials(input);
  if (!isNocoDBConfigured()) return createLocalProvider(fields, credentials);

  let record: Provider;
  try {
    record = await createRecord<Provider>('providers', cloudProviderFields(fields));
  } catch (error) {
    if (isQuietListError(error)) return createLocalProvider(fields, credentials);
    throw error;
  }
  try {
    setProviderLocalConfig(record.Id, credentials);
  } catch (error) {
    await deleteRecord('providers', record.Id).catch(() => {});
    throw error;
  }
  return record;
}
