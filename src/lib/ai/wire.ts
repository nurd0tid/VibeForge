/**
 * Build the exact HTTP request for one model turn in each provider's own format: OpenAI chat completions (OpenAI,
 * OpenRouter, Groq, DeepSeek, xAI and OpenAI-compatible endpoints), the Anthropic Messages API and the Gemini
 * generateContent API. Pure: no network, no secrets in logs, unit-tested field by field.
 */
import { textAttachmentBlock, type ChatAttachment } from './attachments.ts';
import type { ToolCatalogEntry } from '../agent-tools.ts';
import { DEFAULT_BASE_URL, wireProtocol, type ProviderFamily, type WireProtocol } from './protocol.ts';
import { reasoningFields, type ReasoningRequest } from './reasoning.ts';
import type { ReasoningControl } from './model-catalog.ts';

export type TurnMessage = { role: 'user' | 'assistant'; content: string; attachments?: ChatAttachment[] };

export type TurnRequest = {
  family: ProviderFamily;
  baseUrl: string;
  apiKey?: string;
  model: string;
  system: string;
  messages: TurnMessage[];
  /** The provider's configured output cap; <= 0 means the provider default. */
  maxTokens?: number;
  /** Used when the API requires an output cap (Anthropic) and none is configured. */
  defaultMaxTokens?: number;
  reasoning?: ReasoningRequest;
  reasoningControl: ReasoningControl | null;
  stream?: boolean;
  /** Optional native function tools for OpenAI-compatible agent providers. */
  tools?: ToolCatalogEntry[];
};

export type BuiltRequest = { protocol: WireProtocol; url: string; headers: Record<string, string>; body: Record<string, unknown>; reasoningSent: boolean };

const trimSlash = (value: string) => value.replace(/\/+$/, '');
const dataUrl = (attachment: ChatAttachment) => `data:${attachment.mimeType};base64,${attachment.data}`;

/** Some custom OpenAI-compatible endpoints reject function descriptions over 600 chars. */
export function customProviderToolDescription(description: string, max = 600) {
  if (description.length <= max) return description;
  const firstSentenceEnd = description.search(/[.!?](?:\s|$)/);
  if (firstSentenceEnd >= 0 && firstSentenceEnd + 1 <= max) return description.slice(0, firstSentenceEnd + 1);
  const prefix = description.slice(0, max - 1);
  const wordEnd = prefix.lastIndexOf(' ');
  return `${prefix.slice(0, wordEnd > max * 0.6 ? wordEnd : prefix.length).trimEnd()}…`;
}

function openAiContent(message: TurnMessage) {
  const attachments = message.attachments ?? [];
  if (!attachments.length) return message.content;
  const parts: Record<string, unknown>[] = [];
  const text = [message.content, ...attachments.filter((item) => item.kind === 'text').map(textAttachmentBlock)].filter(Boolean).join('\n\n');
  if (text) parts.push({ type: 'text', text });
  for (const item of attachments) {
    if (item.kind === 'image') parts.push({ type: 'image_url', image_url: { url: dataUrl(item) } });
    if (item.kind === 'document') parts.push({ type: 'file', file: { filename: item.name, file_data: dataUrl(item) } });
  }
  return parts;
}

function anthropicContent(message: TurnMessage) {
  const attachments = message.attachments ?? [];
  if (!attachments.length) return message.content;
  const parts: Record<string, unknown>[] = [];
  // Images and documents come before the question, as the Messages API recommends.
  for (const item of attachments) {
    if (item.kind === 'image') parts.push({ type: 'image', source: { type: 'base64', media_type: item.mimeType, data: item.data } });
    if (item.kind === 'document') parts.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: item.data }, title: item.name });
  }
  const text = [...attachments.filter((item) => item.kind === 'text').map(textAttachmentBlock), message.content].filter(Boolean).join('\n\n');
  if (text) parts.push({ type: 'text', text });
  return parts;
}

function geminiParts(message: TurnMessage) {
  const parts: Record<string, unknown>[] = [];
  for (const item of message.attachments ?? []) {
    if (item.kind === 'image' || item.kind === 'document') parts.push({ inline_data: { mime_type: item.mimeType, data: item.data } });
  }
  const text = [...(message.attachments ?? []).filter((item) => item.kind === 'text').map(textAttachmentBlock), message.content].filter(Boolean).join('\n\n');
  if (text) parts.push({ text });
  return parts;
}

/** Anthropic and Gemini expect alternating turns; consecutive messages of one role are merged in order. */
function mergeRoles<T extends { role: string }>(items: T[], merge: (into: T, next: T) => void): T[] {
  const merged: T[] = [];
  for (const item of items) {
    const last = merged.at(-1);
    if (last && last.role === item.role) merge(last, item);
    else merged.push({ ...item });
  }
  return merged;
}

const usable = (messages: TurnMessage[]) => messages.filter((message) => message.content.trim() || message.attachments?.length);

export function buildTurnRequest(turn: TurnRequest): BuiltRequest {
  const protocol = wireProtocol(turn.family);
  const baseUrl = trimSlash(turn.baseUrl || DEFAULT_BASE_URL[turn.family] || DEFAULT_BASE_URL.openai!);
  const stream = turn.stream !== false;
  const configured = turn.maxTokens && turn.maxTokens > 0 ? turn.maxTokens : undefined;
  const reasoning = reasoningFields(turn.reasoningControl, turn.reasoning, turn.model, configured ?? (protocol === 'anthropic-messages' ? turn.defaultMaxTokens ?? 8192 : undefined));
  const reasoningSent = Object.keys(reasoning.fields).length > 0;
  const messages = usable(turn.messages);

  if (protocol === 'anthropic-messages') {
    const body: Record<string, unknown> = {
      model: turn.model,
      max_tokens: reasoning.maxTokens ?? configured ?? turn.defaultMaxTokens ?? 8192,
      system: turn.system,
      messages: mergeRoles(messages.map((message) => ({ role: message.role, content: anthropicContent(message) as unknown })), (into, next) => {
        const asBlocks = (content: unknown) => typeof content === 'string' ? [{ type: 'text', text: content }] : content as unknown[];
        into.content = [...asBlocks(into.content), ...asBlocks(next.content)];
      }),
      stream,
      ...reasoning.fields,
    };
    return {
      protocol, url: `${baseUrl}/messages`, body, reasoningSent,
      headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', ...(turn.apiKey ? { 'x-api-key': turn.apiKey } : {}) },
    };
  }

  if (protocol === 'gemini-generate') {
    const generationConfig: Record<string, unknown> = { ...reasoning.fields };
    if (configured) generationConfig.maxOutputTokens = configured;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: turn.system }] },
      contents: mergeRoles(messages.map((message) => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: geminiParts(message) })), (into, next) => {
        into.parts = [...into.parts, ...next.parts];
      }),
      ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
    };
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return {
      protocol, url: `${baseUrl}/models/${encodeURIComponent(turn.model.replace(/^models\//, ''))}:${method}`, body, reasoningSent,
      headers: { 'Content-Type': 'application/json', ...(turn.apiKey ? { 'x-goog-api-key': turn.apiKey } : {}) },
    };
  }

  const body: Record<string, unknown> = {
    model: turn.model,
    stream,
    messages: [{ role: 'system', content: turn.system }, ...messages.map((message) => ({ role: message.role, content: openAiContent(message) }))],
    ...reasoning.fields,
  };
  if (turn.tools?.length) {
    body.tools = turn.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: turn.family === 'custom' ? customProviderToolDescription(tool.description) : tool.description,
        parameters: tool.schema,
      },
    }));
    body.tool_choice = 'auto';
  }
  if (configured) {
    // OpenAI reasoning models take max_completion_tokens; max_tokens is rejected there.
    if (reasoning.usesCompletionTokens && (turn.family === 'openai' || turn.family === 'azure-openai')) body.max_completion_tokens = configured;
    else body.max_tokens = configured;
  }
  return {
    protocol, url: `${baseUrl}/chat/completions`, body, reasoningSent,
    headers: { 'Content-Type': 'application/json', ...(turn.apiKey ? { Authorization: `Bearer ${turn.apiKey}` } : {}) },
  };
}

/**
 * A readable message for a rejected request. When the request carried a reasoning setting or attachments and the
 * endpoint answered 400/422, the message says so, so the user knows which setting to change.
 */
export function providerErrorMessage(status: number, text: string, context: { reasoningSent: boolean; reasoningLabel?: string; attachments: number }): string {
  let detail = text.slice(0, 400);
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    detail = (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ?? parsed.message ?? detail;
  } catch { /* not JSON */ }
  if (status === 429) return 'The provider is rate limiting requests. Wait a moment and try again.';
  if (status === 401 || status === 403) return `The provider refused the API key (${status}). Check the key in Providers.`;
  if (status === 400 || status === 422) {
    if (context.reasoningSent && /reason|think|effort|budget/i.test(detail)) {
      return `The provider rejected the reasoning setting${context.reasoningLabel ? ` "${context.reasoningLabel}"` : ''}: ${detail}. Choose another reasoning setting (or Default) next to the model picker.`;
    }
    if (context.attachments && /image|vision|file|document|pdf|content|multimodal|media/i.test(detail)) {
      return `The provider rejected the attachments: ${detail}. Remove them, or choose a model that accepts this kind of file.`;
    }
  }
  return `Provider error ${status}: ${detail}`;
}
