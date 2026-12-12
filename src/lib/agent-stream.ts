export interface StreamResult {
  fullText: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

const TOOL_MARKERS = [
  { open: '<tool_use>', close: '</tool_use>' },
  { open: '```tool', close: '```' },
];

export async function readStreamWithEmit(
  body: ReadableStream<Uint8Array>,
  emitChunk: (delta: string) => void,
  onToolFound?: (tool: string) => Promise<void> | void,
): Promise<StreamResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let buffer = '';
  let pending = '';
  let usage: StreamResult['usage'];
  const tools: string[] = [];

  const emitProse = (final = false) => {
    while (pending) {
      const marker = TOOL_MARKERS.map(({ open, close }) => ({ open, close, index: pending.indexOf(open) }))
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
    const delta = chunk.choices?.[0]?.delta?.content;
    if (typeof delta === 'string') {
      fullText += delta;
      pending += delta;
      emitProse();
    }
    if (chunk.usage) usage = chunk.usage;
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
    return { fullText, usage };
  } finally {
    reader.releaseLock();
  }
}

export function parseToolCalls(text: string): Array<{ name: string; args: Record<string, string> }> {
  const calls: Array<{ name: string; args: Record<string, string> }> = [];
  const pattern = /<tool_use>\s*<name>([\w_]+)<\/name>\s*<args>([\s\S]*?)<\/args>\s*<\/tool_use>|```tool\s*([\s\S]*?)```/g;
  for (const [, name, args, json] of text.matchAll(pattern)) {
    try {
      const tool = name ? { name, args: JSON.parse(args) } : JSON.parse(json);
      if (typeof tool?.name === 'string') calls.push({ name: tool.name, args: tool.args || {} });
    } catch {
      // Ignore malformed tool calls.
    }
  }
  return calls;
}
