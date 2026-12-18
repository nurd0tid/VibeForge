import { createMessageReader } from './language-server.ts';

// Debug Adapter Protocol (DAP) plumbing shared by the Code Workspace debug sessions: message shapes, framing, the
// adapter interface and the list of requests a workspace window may send. DAP uses the same "Content-Length" framing
// as LSP, but its messages carry `seq`/`type` instead of JSON-RPC ids.

export type DapRequest = { seq: number; type: 'request'; command: string; arguments?: unknown };
export type DapResponse = { seq: number; type: 'response'; request_seq: number; success: boolean; command: string; message?: string; body?: unknown };
export type DapEvent = { seq: number; type: 'event'; event: string; body?: unknown };
export type DapMessage = DapRequest | DapResponse | DapEvent;

export type DebugKind = 'node' | 'dart' | 'flutter';

/** A running debug adapter, whatever it is: a child process speaking DAP or the in-process Node.js adapter. */
export interface DebugAdapter {
  /** Sends a DAP request and resolves with the response body; rejects with the adapter's message on failure. */
  request(command: string, args?: unknown, timeout?: number): Promise<unknown>;
  /** Every DAP event the adapter sends. */
  onEvent(listener: (event: { event: string; body?: unknown }) => void): void;
  /** Called once when the adapter process (or connection) is gone. */
  onExit(listener: (reason: string) => void): void;
  /** Ends the adapter and every process it started. */
  dispose(): void;
}

export function encodeDap(message: DapMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

/** Splits a byte stream into DAP messages; throws on a malformed header or an oversized message. */
export function createDapReader(maxMessage = 32 * 1024 * 1024) {
  const read = createMessageReader(maxMessage);
  return (chunk: Buffer) => read(chunk) as unknown as DapMessage[];
}

/**
 * Requests a workspace window may forward to a running adapter. `launch`, `attach`, `initialize`, `disconnect`
 * and `terminate` are sent by the session manager itself, with arguments it builds; nothing here starts a process.
 */
export const CLIENT_COMMANDS = new Set([
  'threads', 'stackTrace', 'scopes', 'variables', 'continue', 'next', 'stepIn', 'stepOut', 'pause', 'evaluate',
  'setBreakpoints', 'setExceptionBreakpoints', 'source', 'loadedSources', 'setVariable',
]);
/** Flutter-only custom requests (flutter_tools' FlutterDebugAdapter.customRequest). */
export const FLUTTER_COMMANDS = new Set(['hotReload', 'hotRestart']);

export function allowedCommand(kind: DebugKind, command: string) {
  return CLIENT_COMMANDS.has(command) || (kind === 'flutter' && FLUTTER_COMMANDS.has(command));
}

/** Device ids as `flutter devices --machine` prints them ("macos", "chrome", UDIDs, emulator-5554). */
export const DEVICE_ID = /^[\w.:-]{1,128}$/;

/**
 * The VM service address of a running app on this computer, as `flutter run` prints it, or null. Only loopback hosts, no
 * user info, query or fragment. Its path is the access token, so the address must not be logged or saved.
 */
export function localVmService(value: string): { ws: string; origin: string; secret: string } | null {
  if (value.length > 512) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (!['ws:', 'http:'].includes(url.protocol) || !url.port || url.username || url.password || url.search || url.hash) return null;
  // `localhost` can be pointed elsewhere by the hosts file, so it is replaced by the loopback address.
  const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname;
  if (host !== '127.0.0.1' && host !== '[::1]') return null;
  const match = /^\/(?:([\w-]{1,128}={0,2})(?:\/(?:ws)?)?)?$/.exec(url.pathname);
  if (!match) return null;
  const secret = match[1] && match[1] !== 'ws' ? match[1] : '';
  return { ws: `ws://${host}:${url.port}/${secret ? `${secret}/` : ''}ws`, origin: `http://${host}:${url.port}/`, secret };
}

/** The DevTools page DDS serves next to a VM service: http://host:port/token=/devtools/?uri=ws://host:port/token=/ws */
export function devToolsUrl(vmServiceUri: string): string | undefined {
  try {
    const url = new URL(vmServiceUri);
    if (!['ws:', 'http:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return undefined;
    const base = url.pathname.replace(/\/ws\/?$/, '/').replace(/\/?$/, '/');
    const ws = `ws://${url.host}${base}ws`;
    return `http://${url.host}${base}devtools/?uri=${encodeURIComponent(ws)}`;
  } catch {
    return undefined;
  }
}
