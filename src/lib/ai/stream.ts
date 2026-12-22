/**
 * Read one server-sent event payload in each provider's streaming format and return the answer text, the reasoning
 * text and the token usage it carries. Reasoning stays separate from the answer, as docs/ai/provider-rules.md requires.
 */
import type { WireProtocol } from './protocol.ts';

export type StreamUsage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };
export type NativeToolCallDelta = { index?: number; id?: string; name?: string; arguments?: string };
export type StreamPiece = { text?: string; reasoning?: string; usage?: Partial<StreamUsage>; error?: string; toolCalls?: NativeToolCallDelta[] };

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' ? value as Json : {});

export function readStreamPayload(protocol: WireProtocol, chunk: unknown): StreamPiece {
  const data = record(chunk);
  if (protocol === 'anthropic-messages') {
    switch (data.type) {
      case 'content_block_delta': {
        const delta = record(data.delta);
        if (delta.type === 'text_delta' && typeof delta.text === 'string') return { text: delta.text };
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') return { reasoning: delta.thinking };
        return {};
      }
      case 'message_start': {
        const usage = record(record(data.message).usage);
        return { usage: { prompt_tokens: Number(usage.input_tokens ?? 0) + Number(usage.cache_read_input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0) } };
      }
      case 'message_delta': {
        const usage = record(data.usage);
        return usage.output_tokens !== undefined ? { usage: { completion_tokens: Number(usage.output_tokens) } } : {};
      }
      case 'error': return { error: String(record(data.error).message ?? 'The provider reported an error.') };
      default: return {};
    }
  }
  if (protocol === 'gemini-generate') {
    if (data.error) return { error: String(record(data.error).message ?? 'The provider reported an error.') };
    const piece: StreamPiece = {};
    const parts = record(record((data.candidates as unknown[] | undefined)?.[0]).content).parts as Json[] | undefined;
    for (const part of parts ?? []) {
      if (typeof part.text !== 'string') continue;
      if (part.thought === true) piece.reasoning = (piece.reasoning ?? '') + part.text;
      else piece.text = (piece.text ?? '') + part.text;
    }
    const usage = record(data.usageMetadata);
    if (usage.totalTokenCount !== undefined) {
      piece.usage = { prompt_tokens: Number(usage.promptTokenCount ?? 0), completion_tokens: Number(usage.candidatesTokenCount ?? 0) + Number(usage.thoughtsTokenCount ?? 0), total_tokens: Number(usage.totalTokenCount) };
    }
    return piece;
  }
  if (data.error) return { error: String(record(data.error).message ?? data.error) };
  const delta = record(record((data.choices as unknown[] | undefined)?.[0]).delta);
  const piece: StreamPiece = {};
  if (typeof delta.content === 'string') piece.text = delta.content;
  if (Array.isArray(delta.tool_calls)) {
    piece.toolCalls = delta.tool_calls.map((item) => {
      const call = record(item);
      const fn = record(call.function);
      return {
        index: typeof call.index === 'number' ? call.index : undefined,
        id: typeof call.id === 'string' ? call.id : undefined,
        name: typeof fn.name === 'string' ? fn.name : undefined,
        arguments: typeof fn.arguments === 'string' ? fn.arguments : undefined,
      };
    });
  }
  // DeepSeek and Groq stream reasoning_content; OpenRouter and Groq (parsed) stream reasoning.
  const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : undefined;
  if (reasoning) piece.reasoning = reasoning;
  if (data.usage) piece.usage = record(data.usage) as Partial<StreamUsage>;
  return piece;
}

/** Combine usage that arrives in parts (Anthropic sends input in message_start and output in message_delta). */
export function mergeUsage(current: StreamUsage | undefined, next: Partial<StreamUsage>): StreamUsage {
  const prompt = next.prompt_tokens ?? current?.prompt_tokens ?? 0;
  const completion = next.completion_tokens ?? current?.completion_tokens ?? 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: next.total_tokens ?? prompt + completion };
}
