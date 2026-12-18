import { NextRequest } from 'next/server';
import { spawn } from 'child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { childEnvironment } from '@/lib/child-env';

const RUNNING_PROCESSES = new Map<string, ReturnType<typeof spawn>>();

// Strip ANSI/VT100 escape codes so browser terminal renders clean text
const ANSI_RE = /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g;
const stripAnsi = (str: string) => str.replace(ANSI_RE, '');

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { command, cwd, action, processId } = body;
    const task = action === 'workspaceTask';
    if (task && !isLocalWorkbenchRequest(request)) return localWorkbenchOnly();

    // Handle process kill
    if (action === 'kill' && processId) {
      const proc = RUNNING_PROCESSES.get(processId);
      if (proc) {
        // Kill process tree on Windows/Linux
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', proc.pid!.toString(), '/T', '/F']);
        } else {
          process.kill(-proc.pid!);
        }
        RUNNING_PROCESSES.delete(processId);
        return new Response(JSON.stringify({ ok: true, message: 'Process killed' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Process not found' }), { status: 404 });
    }

    if (typeof command !== 'string' || !command.trim() || command.length > 8192 || (task && (typeof cwd !== 'string' || !isAbsolute(cwd)))) {
      return new Response(JSON.stringify({ error: 'Command is required' }), { status: 400 });
    }

    const pid = randomUUID();
    const encoder = new TextEncoder();
    const stop = () => {
      const child = RUNNING_PROCESSES.get(pid);
      if (!child?.pid) return;
      RUNNING_PROCESSES.delete(pid);
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
    };

    const stream = new ReadableStream({
      start(controller) {
        const emit = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {}
        };

        const isWin = process.platform === 'win32';
        const shell = isWin ? 'powershell.exe' : task && process.platform === 'darwin' ? '/bin/zsh' : 'bash';
        // On Windows use -NoLogo -NonInteractive to reduce PowerShell noise
        const args = isWin
          ? ['-NoLogo', '-NonInteractive', '-Command', command]
          : [task ? '-lc' : '-c', command];

        const childEnv = childEnvironment();

        const child = spawn(shell, args, {
          cwd: cwd && cwd.trim() ? cwd.trim() : undefined,
          env: {
            ...childEnv,
            FORCE_COLOR: '0',
            NO_COLOR: '1',
            TERM: 'dumb',
          },
          detached: !isWin,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        RUNNING_PROCESSES.set(pid, child);
        request.signal.addEventListener('abort', stop, { once: true });
        if (request.signal.aborted) stop();
        emit('pid', { processId: pid });

        child.stdout.setEncoding('utf8').on('data', (data: string) => {
          const text = stripAnsi(data);
          if (text) emit('stdout', { text });
        });

        child.stderr.setEncoding('utf8').on('data', (data: string) => {
          const text = stripAnsi(data);
          if (text) emit('stderr', { text });
        });

        child.on('close', (code) => {
          RUNNING_PROCESSES.delete(pid);
          request.signal.removeEventListener('abort', stop);
          emit('close', { code });
          try { controller.close(); } catch {}
        });

        child.on('error', (err) => {
          RUNNING_PROCESSES.delete(pid);
          request.signal.removeEventListener('abort', stop);
          emit('error', { text: err.message });
          try { controller.close(); } catch {}
        });
      },
      cancel() { stop(); }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
}
