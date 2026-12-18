import path from 'node:path';
import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, projectRoot } from '@/lib/workspace-file-access';
import {
  ensureSession, findSession, LaunchError, sessionInfo, sessionNotify, sessionRequest, stopProject, type ServerEvent,
} from '@/lib/language-server';

// Language intelligence for the Code Workspace: only the app's own window may use it, and only for the open project.
const language = z.enum(['typescript', 'dart']);
const root = z.string().min(1).max(4096);
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), root, language }),
  z.object({ action: z.literal('request'), root, language, method: z.string().max(80), params: z.unknown() }),
  z.object({ action: z.literal('notify'), root, language, method: z.string().max(80), params: z.unknown() }),
  z.object({ action: z.literal('stop'), root }),
]);

function failure(error: unknown) {
  if (error instanceof FileAccessError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof LaunchError) return Response.json({ error: error.message, unavailable: true }, { status: 503 });
  return Response.json({ error: error instanceof Error ? error.message : 'The language server failed.' }, { status: 502 });
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid language server request.' }, { status: 400 });
  const data = parsed.data;
  try {
    const real = await projectRoot(data.root);
    if (data.action === 'stop') return Response.json({ stopped: stopProject(real) });
    const client = path.resolve(data.root);
    if (data.action === 'start') return Response.json(sessionInfo(await ensureSession(real, client, data.language)));
    const session = findSession(real, data.language) ?? await ensureSession(real, client, data.language);
    if (data.action === 'notify') {
      await sessionNotify(session, data.method, data.params);
      return Response.json({ ok: true });
    }
    return Response.json({ result: await sessionRequest(session, data.method, data.params) });
  } catch (error) {
    return failure(error);
  }
}

/** Server notifications (diagnostics, progress, stop) as NDJSON, starting with the diagnostics already known. */
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const url = new URL(request.url);
  const parsedLanguage = language.safeParse(url.searchParams.get('language'));
  if (!parsedLanguage.success) return Response.json({ error: 'Unknown language.' }, { status: 400 });
  let real: string;
  try { real = await projectRoot(url.searchParams.get('root')); } catch (error) { return failure(error); }
  const session = findSession(real, parsedLanguage.data);
  if (!session) return Response.json({ error: 'The language server is not running.' }, { status: 404 });
  const encoder = new TextEncoder();
  let listener: ((event: ServerEvent) => void) | undefined;
  const heartbeat: { timer?: ReturnType<typeof setInterval> } = {};
  const cleanup = () => {
    if (listener) session.listeners.delete(listener);
    clearInterval(heartbeat.timer);
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (value: unknown) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`)); } catch { cleanup(); }
      };
      write({ type: 'ready', ...sessionInfo(session) });
      for (const event of session.diagnostics.values()) write(event);
      listener = (event) => {
        write(event);
        if (event.type === 'stopped') { cleanup(); try { controller.close(); } catch { /* closed */ } }
      };
      session.listeners.add(listener);
      heartbeat.timer = setInterval(() => write({ type: 'heartbeat' }), 25000);
      request.signal.addEventListener('abort', () => { cleanup(); try { controller.close(); } catch { /* closed */ } });
    },
    cancel: cleanup,
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
