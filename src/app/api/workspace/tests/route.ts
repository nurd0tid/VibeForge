import path from 'node:path';
import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, insideProject, projectRoot } from '@/lib/workspace-file-access';
import { cancelRun, claimRun, discoverTests, runTests, type RunEvent } from '@/lib/test-runner';

// Tests for the Code Workspace: discover (static), run (NDJSON progress stream) and cancel. Only the app's own window
// may use it, and only for the open project folder.

export const dynamic = 'force-dynamic';

const root = z.string().min(1).max(4096);
const framework = z.enum(['node', 'vitest', 'jest', 'flutter', 'dart']);
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('discover'), root }),
  z.object({
    action: z.literal('run'), root, framework: framework.optional(), file: z.string().max(4096).optional(),
    name: z.array(z.string().max(1000)).max(50).optional(), kind: z.enum(['suite', 'test']).optional(),
  }),
  z.object({ action: z.literal('cancel'), root }),
]);

function failure(error: unknown) {
  if (error instanceof FileAccessError) return Response.json({ error: error.message }, { status: error.status });
  return Response.json({ error: error instanceof Error ? error.message : 'The tests could not be read.' }, { status: 500 });
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid test request.' }, { status: 400 });
  const data = parsed.data;
  let real: string;
  try { real = await projectRoot(data.root); } catch (error) { return failure(error); }
  const clientRoot = path.resolve(data.root);
  if (data.action === 'cancel') return Response.json({ cancelled: cancelRun(real) });
  if (data.action === 'discover') {
    try { return Response.json(await discoverTests(real, clientRoot)); } catch (error) { return failure(error); }
  }

  let file: string | undefined;
  if (data.file) {
    // The client names files under the folder it opened; confine them to the real project folder.
    const relative = path.relative(clientRoot, path.resolve(clientRoot, data.file));
    try { file = await insideProject(real, relative); } catch (error) { return failure(error); }
  }
  if (data.name?.length && !data.framework) return Response.json({ error: 'Choose the framework of the test to run.' }, { status: 400 });
  const claim = claimRun(real);
  if (!claim) return Response.json({ error: 'Tests are already running in this project. Cancel them first.' }, { status: 409 });

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const write = (event: RunEvent) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { open = false; }
      };
      // Closing the panel or the window stops the run instead of leaving the tool running unseen.
      const stop = () => cancelRun(real);
      request.signal.addEventListener('abort', stop);
      try {
        await runTests(real, clientRoot, { framework: data.framework, file, path: data.name, kind: data.kind }, write, claim.signal);
      } finally {
        request.signal.removeEventListener('abort', stop);
        claim.release();
        open = false;
        try { controller.close(); } catch { /* already closed */ }
      }
    },
    cancel() { cancelRun(real); },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
