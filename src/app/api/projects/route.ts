import { NextRequest, NextResponse } from 'next/server';
import { listRecords, createRecord } from '@/lib/nocodb';
import { EMPTY_LIST_RESPONSE, isQuietListError, apiError } from '@/lib/api-helpers';
import { toNocoDBFields, fromNocoDBFields, PROJECT_FIELD_MAP } from '@/lib/nocodb-fields';
import type { Project } from '@/types';

const TABLE = 'projects';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 25;
    const offset = searchParams.get('offset') ? Number(searchParams.get('offset')) : 0;
    const data = await listRecords<Record<string, unknown>>(TABLE, { limit, offset });
    return NextResponse.json({
      ...data,
      list: data.list.map((record) => fromNocoDBFields<Project>(record, PROJECT_FIELD_MAP)),
    });
  } catch (error) {
    if (isQuietListError(error)) {
      return NextResponse.json(EMPTY_LIST_RESPONSE<Project>());
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(message);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const mappedBody = toNocoDBFields(body, PROJECT_FIELD_MAP);
    const record = await createRecord<Record<string, unknown>>(TABLE, mappedBody);
    return NextResponse.json(fromNocoDBFields<Project>(record, PROJECT_FIELD_MAP), { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return apiError(message);
  }
}
