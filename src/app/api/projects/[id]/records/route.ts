import { NextRequest, NextResponse } from 'next/server';
import { projectRecordIds, storageErrorStatus } from '@/lib/nocodb';

/** How many tasks, plans, schedules, logs and agent runs belong to a project: shown before it is deleted. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const owned = await projectRecordIds(Number(id));
    return NextResponse.json({ counts: Object.fromEntries(Object.entries(owned).map(([table, ids]) => [table, ids.length])) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: storageErrorStatus(error) });
  }
}
