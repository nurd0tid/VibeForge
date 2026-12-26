/**
 * Server-side provider calls shared by the Code Workspace chat route, the workbench agent route and capability
 * detection. Keys are resolved here and never leave the server.
 */
import { getProviderLocalConfig, resolveApiKey } from '@/lib/local-config';
import { getProvider } from '@/lib/providers';
import { getField } from '@/lib/nocodb-fields';
import { parseToolCalls, readStreamWithEmit, type StreamResult } from '@/lib/agent-stream';
import { hasKind } from './attachments';
import { parseAnthropicModel, parseGeminiModel, parseOpenAiStyleModel, resolveCapabilities, visionBlockReason, type ModelCapabilityReport, type ModelMetadata } from './capabilities';
import { findCuratedModel } from './model-catalog';
import { DEFAULT_BASE_URL, providerFamily, wireProtocol, type ProviderFamily, type WireProtocol } from './protocol';
import { describeSetting, openAiCompatibleReasoningOverride, reasoningControlFor, type ReasoningRequest } from './reasoning';
import { buildTurnRequest, providerErrorMessage, type TurnMessage } from './wire';
import type { Provider } from '@/types';
import type { ToolCatalogEntry } from '@/lib/agent-tools';

export class ProviderCallError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'ProviderCallError';
  }
}

export type ProviderTarget = {
  id: number;
  name: string;
  family: ProviderFamily;
  protocol: WireProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  contextWindow: number;
};

/** Resolve a saved provider and model. Throws ProviderCallError with a readable message. */
export async function resolveProviderTarget(providerId: string | number, model?: string, { requireKey = true } = {}): Promise<ProviderTarget> {
  let provider: Provider;
  try {
    provider = await getProvider(Number(providerId));
  } catch {
    throw new ProviderCallError('Provider not found. Choose a provider or add one in Providers.', 404);
  }
  const record = provider as unknown as Record<string, unknown>;
  const local = getProviderLocalConfig(provider.Id) || {};
  const keyMode = local.apiKeyMode || 'direct-local';
  const apiKey = resolveApiKey(provider.Id, keyMode, local.apiKeyEnvName || '', local.directApiKey);
  if (requireKey && !apiKey && keyMode !== 'none') throw new ProviderCallError('This provider has no API key configured. Add one in Providers.', 401);
  const rawBase = getField(record, 'base_url', 'Base URL');
  const family = providerFamily({ type: String(provider.type ?? ''), presetId: local.presetId, baseUrl: rawBase });
  return {
    id: provider.Id,
    name: getField(record, 'name', 'Name') || 'Provider',
    family,
    protocol: wireProtocol(family),
    baseUrl: (rawBase || DEFAULT_BASE_URL[family] || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    apiKey,
    model: model || getField(record, 'default_model', 'Default Model') || 'gpt-4o',
    maxTokens: Number(getField(record, 'max_output_tokens', 'Max Output Tokens') || -1),
    contextWindow: Number(getField(record, 'context_window', 'Context Window') || 0),
  };
}

/** Capabilities from the curated table alone (no network); used to guard every request. */
export function staticCapabilities(target: ProviderTarget): ModelCapabilityReport {
  return resolveCapabilities({ family: target.family, baseUrl: target.baseUrl, model: target.model, configured: { contextWindow: target.contextWindow, maxOutputTokens: target.maxTokens } });
}

export type TurnInput = { system: string; messages: TurnMessage[]; reasoning?: ReasoningRequest; signal: AbortSignal; stream?: boolean; tools?: ToolCatalogEntry[] };

/** Check attachments against the evidence before anything leaves the app. */
export function assertAttachmentsAllowed(target: ProviderTarget, messages: TurnMessage[]) {
  const attachments = messages.flatMap((message) => message.attachments ?? []);
  if (!attachments.length) return;
  const reason = visionBlockReason(staticCapabilities(target), { image: hasKind(attachments, 'image'), document: hasKind(attachments, 'document') });
  if (reason) throw new ProviderCallError(reason, 400);
}

/** Send one model turn and return the streaming response. Errors become readable ProviderCallErrors. */
export async function openTurn(target: ProviderTarget, input: TurnInput): Promise<{ response: Response; protocol: WireProtocol }> {
  assertAttachmentsAllowed(target, input.messages);
  let built;
  try {
    built = buildTurnRequest({
      family: target.family, baseUrl: target.baseUrl, apiKey: target.apiKey, model: target.model, system: input.system,
      messages: input.messages, maxTokens: target.maxTokens, defaultMaxTokens: Math.min(findCuratedModel(target.model)?.maxOutputTokens ?? 8192, 16_000),
      reasoning: input.reasoning,
      reasoningControl: reasoningControlFor(target.family, target.model) ?? (target.family === 'custom' && input.reasoning?.mode === 'level'
        ? openAiCompatibleReasoningOverride()
        : null),
      stream: input.stream,
      tools: input.tools,
    });
  } catch (error) {
    throw new ProviderCallError(error instanceof Error ? error.message : String(error), 400);
  }
  const response = await fetch(built.url, { method: 'POST', signal: input.signal, headers: built.headers, body: JSON.stringify(built.body) });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new ProviderCallError(providerErrorMessage(response.status, text, {
      reasoningSent: built.reasoningSent,
      reasoningLabel: input.reasoning ? describeSetting(input.reasoning) : undefined,
      attachments: input.messages.reduce((sum, message) => sum + (message.attachments?.length ?? 0), 0),
    }), response.status);
  }
  if (!response.body) throw new ProviderCallError('The provider did not return a response body.', 502);
  return { response, protocol: built.protocol };
}

/** Run one complete streamed turn: answer deltas, reasoning deltas, the full text and parsed tool calls. */
export async function streamTurn(target: ProviderTarget, input: TurnInput, onDelta: (text: string) => void, onReasoning?: (text: string) => void): Promise<StreamResult & { toolCalls: ReturnType<typeof parseToolCalls> }> {
  const { response, protocol } = await openTurn(target, input);
  const result = await readStreamWithEmit(response.body!, onDelta, undefined, { protocol, onReasoning });
  return { ...result, toolCalls: parseToolCalls(result.fullText) };
}

export function networkMessage(error: unknown, baseUrl: string) {
  const message = error instanceof Error ? error.message : String(error);
  return message === 'fetch failed' || /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/.test(message)
    ? `Cannot reach the provider at ${baseUrl}. Check its Base URL and that it is running.`
    : message;
}

// ---------- model metadata (free GET requests; never billable generations) ----------

const metadataCache = new Map<string, { at: number; value: ModelMetadata | null }>();
const METADATA_TTL = 10 * 60 * 1000;

async function getJson(url: string, headers: Record<string, string>) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`The model list returned ${response.status}.`);
  return response.json() as Promise<unknown>;
}

export async function fetchModelMetadata(target: ProviderTarget): Promise<ModelMetadata | null> {
  const key = `${target.id}:${target.baseUrl}:${target.model}`;
  const cached = metadataCache.get(key);
  if (cached && Date.now() - cached.at < METADATA_TTL) return cached.value;
  const bearer: Record<string, string> = target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {};
  let value: ModelMetadata | null = null;
  const model = target.model.replace(/^models\//, '');
  if (!target.apiKey && target.family !== 'ollama' && target.family !== 'custom' && target.family !== 'lm-studio' && target.family !== 'vllm') {
    throw new Error('No API key is configured, so the model list was not read.');
  }
  if (target.family === 'anthropic') {
    value = parseAnthropicModel(await getJson(`${target.baseUrl}/models/${encodeURIComponent(model)}`, { 'x-api-key': target.apiKey, 'anthropic-version': '2023-06-01' }));
  } else if (target.family === 'gemini') {
    value = parseGeminiModel(await getJson(`${target.baseUrl}/models/${encodeURIComponent(model)}`, target.apiKey ? { 'x-goog-api-key': target.apiKey } : {}));
  } else if (target.family !== 'ollama') {
    const list = await getJson(`${target.baseUrl}/models`, bearer) as { data?: unknown[] };
    const item = (Array.isArray(list?.data) ? list.data : []).find((entry) => (entry as { id?: string })?.id === target.model);
    if (item) {
      const parsed = parseOpenAiStyleModel(item, target.family === 'openrouter' ? 'OpenRouter GET /models' : 'This endpoint’s GET /models');
      value = Object.keys(parsed.caps).length || parsed.contextWindow || parsed.maxOutputTokens ? parsed : null;
    }
  }
  metadataCache.set(key, { at: Date.now(), value });
  return value;
}
