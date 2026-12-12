import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/api-helpers';
import { createProvider, listProviders } from '@/lib/providers';
import type { ProviderInput } from '@/lib/providers';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const limit = Number(searchParams.get('limit') ?? 25);
    const offset = Number(searchParams.get('offset') ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
      return apiError('Provider pagination requires a positive limit and a nonnegative offset.', 400);
    }
    return NextResponse.json(await listProviders(limit, offset));
  } catch (error) {
    return apiError(error instanceof Error ? error.message : 'Unknown error');
  }
}

export async function POST(request: NextRequest) {
  try {
    const body: ProviderInput = await request.json();
    if (typeof body?.name !== 'string' || !body.name.trim() || typeof body.type !== 'string' || !body.type.trim()) {
      return apiError('Provider name and type are required.', 400);
    }
    const record = await createProvider({ ...body, name: body.name.trim(), type: body.type.trim() });
    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    return apiError(error instanceof Error ? error.message : 'Unknown error');
  }
}
