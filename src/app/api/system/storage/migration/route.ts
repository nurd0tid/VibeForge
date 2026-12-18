import { NextResponse } from 'next/server';
import { storageErrorStatus } from '@/lib/nocodb';
import { cancelMigration, finalizeMigration, latestRun, previewMigration, startMigration, type Direction, type FinalChoice } from '@/lib/storage-migration';

export const dynamic = 'force-dynamic';

const DIRECTIONS: Direction[] = ['local-to-nocodb', 'nocodb-to-local'];
const fail = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: storageErrorStatus(error) });

/** The latest migration run, for progress polling. */
export function GET() {
  try { return NextResponse.json({ run: latestRun() }); } catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { action?: string; direction?: Direction; runId?: number; choice?: FinalChoice; confirm?: string };
  try {
    const direction = body.direction;
    switch (body.action) {
      case 'preview':
        if (!direction || !DIRECTIONS.includes(direction)) return NextResponse.json({ error: 'Choose a direction.' }, { status: 400 });
        return NextResponse.json({ preview: await previewMigration(direction) });
      case 'start':
        if (!direction || !DIRECTIONS.includes(direction)) return NextResponse.json({ error: 'Choose a direction.' }, { status: 400 });
        return NextResponse.json({ run: startMigration(direction) }, { status: 202 });
      case 'resume': {
        const run = latestRun();
        if (!run || run.id !== Number(body.runId)) return NextResponse.json({ error: 'Only the latest run can be resumed.' }, { status: 409 });
        return NextResponse.json({ run: startMigration(run.direction, { resume: run.id }) }, { status: 202 });
      }
      case 'finalize':
        if (!body.choice) return NextResponse.json({ error: 'Choose what to do with the data.' }, { status: 400 });
        return NextResponse.json(await finalizeMigration(Number(body.runId), body.choice, body.confirm));
      case 'cancel':
        return NextResponse.json({ run: cancelMigration(Number(body.runId)) });
      default:
        return NextResponse.json({ error: `Unknown action ${body.action ?? '(none)'}.` }, { status: 400 });
    }
  } catch (error) {
    return fail(error);
  }
}
