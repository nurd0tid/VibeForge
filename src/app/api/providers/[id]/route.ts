import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/api-helpers';
import { deleteRecord, NocoDBError, updateRecord } from '@/lib/nocodb';
import { getProviderLocalConfig, setProviderLocalConfig, deleteProviderLocalConfig } from '@/lib/local-config';
import { cloudProviderFields, getProvider, providerCredentials, providerFields } from '@/lib/providers';
import type { ProviderInput } from '@/lib/providers';
import type { Provider } from '@/types';

type RouteContext = { params: Promise<{ id: string }> };

function providerError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unknown error';
  return apiError(message, error instanceof NocoDBError && error.status === 404 ? 404 : 500);
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const id = Number((await params).id);
    const record = await getProvider(id);
    const config = getProviderLocalConfig(id);
    const localConfig = {
      apiKeyMode: config?.apiKeyMode,
      apiKeyEnvName: config?.apiKeyEnvName,
      presetId: config?.presetId,
      hasDirectApiKey: Boolean(config?.directApiKey),
    };
    return NextResponse.json({ ...record, localConfig });
  } catch (error) {
    return providerError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  try {
    const id = Number((await params).id);
    const body: ProviderInput = await request.json();
    const fields = providerFields(body);
    const previous = getProviderLocalConfig(id);
    const credentials = providerCredentials(body, previous);

    if (id > 0) {
      const record = await updateRecord<Provider>('providers', id, cloudProviderFields(fields));
      if (body.apiKeyMode) setProviderLocalConfig(id, credentials);
      return NextResponse.json(record);
    }

    if (!previous?.provider) return apiError('Provider not found.', 404);
    const record = { ...previous.provider, ...fields, UpdatedAt: new Date().toISOString() };
    setProviderLocalConfig(id, { ...credentials, provider: record });
    return NextResponse.json(record);
  } catch (error) {
    return providerError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  try {
    const id = Number((await params).id);
    if (id > 0) await deleteRecord('providers', id);
    else if (!getProviderLocalConfig(id)?.provider) return apiError('Provider not found.', 404);
    deleteProviderLocalConfig(id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return providerError(error);
  }
}
