export interface StreamResult {
  fullText: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/** Stream LLM response — emit prose AND detect tool calls. Tool execution is done separately. */
export async function readStreamWithEmit(
  body: ReadableStream<Uint8Array>,
  emitChunk: (delta: string) => void,
  onToolFound?: (toolXml: string) => Promise<void> | void
): Promise<StreamResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let buffer = '';
  let usage: StreamResult['usage'] = undefined;
  let pending = '';
  let insideToolPhase = false;
  const toolXmlList: string[] = [];

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data: ')) continue;
      const raw = t.slice(6).trim();
      if (raw === '[DONE]') continue;
      try {
        const chunk = JSON.parse(raw);
        const delta = chunk.choices?.[0]?.delta?.content || '';
        if (delta) {
          fullText += delta;
          pending += delta;

          if (pending.includes('<tool_use>')) {
            insideToolPhase = true;
          }

          while (pending.includes('<tool_use>') && pending.includes('</tool_use>')) {
            const startIdx = pending.indexOf('<tool_use>');
            const endIdx = pending.indexOf('</tool_use>') + '</tool_use>'.length;

            const before = pending.slice(0, startIdx).trim();
            if (before) emitChunk(before);

            const toolXml = pending.slice(startIdx, endIdx);
            toolXmlList.push(toolXml);

            pending = pending.slice(endIdx);
            insideToolPhase = pending.includes('<tool_use>') || pending.includes('<');
          }

          if (!insideToolPhase && !pending.includes('<tool_use>') && !pending.includes('<tool')) {
            const safeEnd = pending.lastIndexOf('<');
            if (safeEnd <= 0) {
              if (pending && !pending.includes('<')) {
                emitChunk(pending);
                pending = '';
              }
            } else {
              const safe = pending.slice(0, safeEnd);
              if (safe.trim()) emitChunk(safe);
              pending = pending.slice(safeEnd);
            }
          }
        }
        if (chunk.usage) {
          usage = chunk.usage;
        }
      } catch {
        // ignore partial JSON
      }
    }
  }

  for (const toolXml of toolXmlList) {
    if (onToolFound) {
      try {
        emitChunk('');
        await onToolFound(toolXml);
      } catch {}
    }
  }

  if (pending) {
    const clean = pending.replace(/<tool_use>[\s\S]*?<\/tool_use>/g, '').replace(/<[^>]*>/g, '').trim();
    if (clean) emitChunk(clean);
  }
  return { fullText, usage };
}

/** Parse tool calls from LLM response (prompt-based, XML-like format) */
export function parseToolCalls(text: string): Array<{ name: string; args: Record<string, string> }> {
  const calls: Array<{ name: string; args: Record<string, string> }> = [];
  const toolPattern = /<tool_use>\s*<name>([\w_]+)<\/name>\s*<args>([\s\S]*?)<\/args>\s*<\/tool_use>/g;
  let match;
  while ((match = toolPattern.exec(text)) !== null) {
    try {
      calls.push({ name: match[1], args: JSON.parse(match[2]) });
    } catch {
      // try args as plain text key=value
    }
  }

  const jsonPattern = /```tool\n?([\s\S]*?)\n?```/g;
  while ((match = jsonPattern.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed.name) calls.push({ name: parsed.name, args: parsed.args || {} });
    } catch {}
  }

  return calls;
}
