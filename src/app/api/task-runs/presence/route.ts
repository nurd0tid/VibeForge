import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { ownerConnected } from '@/lib/task-run-server';

// Held open by the window that works on a task run. When the window closes, reloads or crashes, the connection ends and
// the run is marked interrupted (src/lib/task-run-server.ts).
export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const owner = new URL(request.url).searchParams.get('owner') ?? '';
  if (!/^[\w-]{8,64}$/.test(owner)) return Response.json({ error: 'Invalid window ID.' }, { status: 400 });
  let end = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const left = ownerConnected(owner);
      const beat = setInterval(() => { try { controller.enqueue(new TextEncoder().encode('.')); } catch { end(); } }, 15_000);
      let ended = false;
      end = () => {
        if (ended) return;
        ended = true;
        clearInterval(beat);
        left();
        try { controller.close(); } catch {}
      };
      controller.enqueue(new TextEncoder().encode('.'));
      if (request.signal.aborted) end();
      else request.signal.addEventListener('abort', end, { once: true });
    },
    cancel() { end(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
