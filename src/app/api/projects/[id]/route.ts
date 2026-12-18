import { NextRequest, NextResponse } from 'next/server';
import { deleteProjectWithRecords, getRecord, updateRecord, storageErrorStatus } from '@/lib/nocodb';
import { fromNocoDBFields, PROJECT_FIELD_MAP, toNocoDBFields } from '@/lib/nocodb-fields';
import type { Project } from '@/types';

const TABLE = 'projects';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const record = await getRecord<Record<string, unknown>>(TABLE, Number(id));
    return NextResponse.json(fromNocoDBFields<Project>(record, PROJECT_FIELD_MAP));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: storageErrorStatus(error) });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = await request.json();
    // Title-case keys are what NocoDB columns accept; snake_case alone was ignored there.
    const record = await updateRecord<Record<string, unknown>>(TABLE, Number(id), toNocoDBFields(body, PROJECT_FIELD_MAP));
    return NextResponse.json(fromNocoDBFields<Project>(record, PROJECT_FIELD_MAP));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: storageErrorStatus(error) });
  }
}

/** Deletes the project with its own tasks, plans, schedules, logs and agent runs; answers what was removed. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const removed = await deleteProjectWithRecords(Number(id));
    return NextResponse.json({ removed });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: storageErrorStatus(error) });
  }
}
