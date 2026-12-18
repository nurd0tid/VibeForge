import path from 'node:path';
import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, projectRoot } from '@/lib/workspace-file-access';
import {
  DebugLaunchError, findDebugSession, flutterDevices, projectSessions, sessionDevTools, sessionRequest, sessionSummary, startSession,
  stopProjectSessions, stopSession, type DebugEventRecord, type Session,
} from '@/lib/debug-session';

// Debugging for the Code Workspace: only the app's own window may use it, and only for programs in the open project.
const root = z.string().min(1).max(4096);
const id = z.string().uuid();
const input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'), root, kind: z.enum(['node', 'dart', 'flutter']), program: z.string().min(1).max(4096),
    args: z.array(z.string().max(4096)).max(64).optional(), deviceId: z.string().max(128).optional(), noDebug: z.boolean().optional(),
    stopOnEntry: z.boolean().optional(), attach: z.string().min(1).max(512).optional(), exceptionFilters: z.array(z.string().max(64)).max(8).optional(),
    breakpoints: z.array(z.object({
      path: z.string().min(1).max(4096), lines: z.array(z.number().int().positive()).max(500),
      // Per-line condition and logpoint message, for the lines that have one.
      details: z.array(z.object({ line: z.number().int().positive(), condition: z.string().max(4096).optional(), hitCondition: z.string().max(64).optional(), logMessage: z.string().max(4096).optional() })).max(500).optional(),
    })).max(200).optional(),
  }),
  z.object({ action: z.literal('request'), root, session: id, command: z.string().max(64), args: z.unknown() }),
  z.object({ action: z.literal('stop'), root, session: id.optional() }),
  z.object({ action: z.literal('devices'), root }),
  z.object({ action: z.literal('devtools'), root, session: id }),
  z.object({ action: z.literal('sessions'), root }),
]);

function failure(error: unknown) {
  if (error instanceof FileAccessError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof DebugLaunchError) return Response.json({ error: error.message, unavailable: true }, { status: 503 });
  return Response.json({ error: error instanceof Error ? error.message : 'The debugger failed.' }, { status: 502 });
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const same = (a: string, b: string) => (caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b);

function owned(real: string, sessionId: string): Session {
  const session = findDebugSession(sessionId);
  if (!session || !same(session.root, real)) throw new FileAccessError('That debug session is not running in this project.', 404);
  return session;
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid debug request.' }, { status: 400 });
  const data = parsed.data;
  try {
    const real = await projectRoot(data.root);
    switch (data.action) {
      case 'start': {
        const { action: _action, root: clientRoot, ...options } = data;
        void _action;
        return Response.json(sessionSummary(await startSession(real, path.resolve(clientRoot), options)));
      }
      case 'request': return Response.json({ result: await sessionRequest(owned(real, data.session), data.command, data.args) });
      case 'stop': {
        if (data.session) { stopSession(owned(real, data.session), 'Stopped by the user.'); return Response.json({ stopped: 1 }); }
        return Response.json({ stopped: stopProjectSessions(real) });
      }
      case 'devices': return Response.json({ devices: await flutterDevices(real) });
      case 'devtools': return Response.json({ url: await sessionDevTools(owned(real, data.session)) });
      case 'sessions': return Response.json({ sessions: projectSessions(real).map(sessionSummary) });
    }
  } catch (error) {
    return failure(error);
  }
}

/** Events of one debug session as NDJSON: those recorded after `since`, then live ones until the session ends. */
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const url = new URL(request.url);
  const sessionId = id.safeParse(url.searchParams.get('session'));
  if (!sessionId.success) return Response.json({ error: 'Unknown debug session.' }, { status: 400 });
  let session: Session;
  try { session = owned(await projectRoot(url.searchParams.get('root')), sessionId.data); } catch (error) { return failure(error); }
  const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
  const encoder = new TextEncoder();
  let listener: ((event: DebugEventRecord) => void) | undefined;
  const heartbeat: { timer?: ReturnType<typeof setInterval> } = {};
  const cleanup = () => {
    if (listener) session.listeners.delete(listener);
    clearInterval(heartbeat.timer);
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => { cleanup(); try { controller.close(); } catch { /* closed */ } };
      const write = (value: unknown) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`)); } catch { cleanup(); }
      };
      session.lastUsed = Date.now();
      for (const event of session.events) if (event.seq > since) write(event);
      if (session.state === 'terminated') { close(); return; }
      listener = (event) => {
        write(event);
        if (event.event === 'vibeforge.ended') close();
      };
      session.listeners.add(listener);
      heartbeat.timer = setInterval(() => { session.lastUsed = Date.now(); write({ seq: 0, event: 'heartbeat' }); }, 25000);
      request.signal.addEventListener('abort', close);
    },
    cancel: cleanup,
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
