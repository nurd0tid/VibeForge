import { mergeUsage, readStreamPayload, type StreamUsage } from './ai/stream.ts';
import type { WireProtocol } from './ai/protocol.ts';

export interface StreamResult {
  fullText: string;
  /** Reasoning or thinking text the provider streamed separately from the answer. */
  reasoning: string;
  usage?: StreamUsage;
  /** Native function calls returned by an OpenAI-compatible provider. */
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
}

export type StreamOptions = {
  /** The provider's streaming format; OpenAI chat completions when omitted. */
  protocol?: WireProtocol;
  onReasoning?: (delta: string) => void;
};

const TOOL_MARKERS = [
  { open: '<tool_use>', close: '</tool_use>' },
  { open: '```tool', close: '```' },
];

const shorthandToolMarker = (text: string) => {
  const match = text.match(/<([a-z][a-z0-9_]*_[a-z0-9_]+)>/i);
  if (!match || /^(tool_use|tool_result)$/i.test(match[1])) return undefined;
  return { open: match[0], close: `</${match[1]}>`, index: match.index ?? -1 };
};

export async function readStreamWithEmit(
  body: ReadableStream<Uint8Array>,
  emitChunk: (delta: string) => void,
  onToolFound?: (tool: string) => Promise<void> | void,
  options: StreamOptions = {},
): Promise<StreamResult> {
  const protocol = options.protocol ?? 'openai-chat';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let reasoning = '';
  let buffer = '';
  let pending = '';
  let usage: StreamUsage | undefined;
  const tools: string[] = [];
  const nativeTools = new Map<number, { name: string; arguments: string }>();

  const emitProse = (final = false) => {
    while (pending) {
      const marker = [...TOOL_MARKERS.map(({ open, close }) => ({ open, close, index: pending.indexOf(open) })), shorthandToolMarker(pending)]
        .filter((candidate): candidate is { open: string; close: string; index: number } => Boolean(candidate))
        .filter(({ index }) => index >= 0)
        .sort((a, b) => a.index - b.index)[0];
      if (marker) {
        if (marker.index > 0) emitChunk(pending.slice(0, marker.index));
        pending = pending.slice(marker.index);
        const end = pending.indexOf(marker.close, marker.open.length);
        if (end < 0) return;
        const limit = end + marker.close.length;
        if (onToolFound) tools.push(pending.slice(0, limit));
        pending = pending.slice(limit);
        continue;
      }
      let keep = 0;
      if (!final) {
        for (const { open } of TOOL_MARKERS) {
          for (let size = 1; size < open.length; size++) {
            if (pending.endsWith(open.slice(0, size))) keep = Math.max(keep, size);
          }
        }
      }
      const text = pending.slice(0, pending.length - keep);
      if (text) emitChunk(text);
      pending = pending.slice(pending.length - keep);
      return;
    }
  };

  const readLine = (line: string) => {
    const data = line.trim();
    if (!data.startsWith('data:')) return;
    const raw = data.slice(5).trim();
    if (!raw || raw === '[DONE]') return;
    let chunk;
    try { chunk = JSON.parse(raw); } catch { return; }
    const piece = readStreamPayload(protocol, chunk);
    if (piece.error) throw new Error(piece.error);
    if (piece.reasoning) {
      reasoning += piece.reasoning;
      options.onReasoning?.(piece.reasoning);
    }
    if (piece.text) {
      fullText += piece.text;
      pending += piece.text;
      emitProse();
    }
    if (piece.usage) usage = mergeUsage(usage, piece.usage);
    for (const delta of piece.toolCalls ?? []) {
      const index = delta.index ?? nativeTools.size;
      const current = nativeTools.get(index) ?? { name: '', arguments: '' };
      if (delta.name) current.name += delta.name;
      if (delta.arguments) current.arguments += delta.arguments;
      nativeTools.set(index, current);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) readLine(line);
    }
    readLine(buffer + decoder.decode());
    emitProse(true);
    for (const tool of tools) await onToolFound?.(tool);
    const toolCalls = [...nativeTools.values()].flatMap((call) => {
      if (!call.name) return [];
      try {
        const args = JSON.parse(call.arguments || '{}');
        return [{ name: call.name, args: args && typeof args === 'object' ? args as Record<string, unknown> : {} }];
      } catch { return []; }
    });
    return { fullText, reasoning, usage, ...(toolCalls.length ? { toolCalls } : {}) };
  } finally {
    reader.releaseLock();
  }
}

export function parseToolCalls(text: string, nativeCalls: Array<{ name: string; args: Record<string, unknown> }> = []): Array<{ name: string; args: Record<string, string> }> {
  const calls: Array<{ name: string; args: Record<string, string> }> = nativeCalls.map((call) => ({ name: call.name, args: call.args as Record<string, string> }));
  const pattern = /<tool_use>\s*<name>([\w_]+)<\/name>\s*<args>([\s\S]*?)<\/args>\s*<\/tool_use>|```tool\s*([\s\S]*?)```/g;
  for (const [, name, args, json] of text.matchAll(pattern)) {
    try {
      const tool = name ? { name, args: JSON.parse(args) } : JSON.parse(json);
      if (typeof tool?.name === 'string') calls.push({ name: tool.name, args: tool.args || {} });
    } catch {
      // Ignore malformed tool calls.
    }
  }
  const shorthand = /<([a-z][a-z0-9_]*_[a-z0-9_]+)>\s*([\s\S]*?)<\/\1>/gi;
  for (const [, name, body] of text.matchAll(shorthand)) {
    if (/^(tool_use|tool_result)$/i.test(name)) continue;
    const trimmed = body.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') { calls.push({ name, args: parsed as Record<string, string> }); continue; }
      } catch { /* parse child tags below */ }
    }
    const args: Record<string, string> = {};
    for (const [, key, value] of body.matchAll(/<([a-z][a-z0-9_]*)>\s*([\s\S]*?)\s*<\/\1>/gi)) args[key] = value.trim();
    if (Object.keys(args).length) calls.push({ name, args });
  }
  return calls;
}
