/**
 * Model capability detection with five separate dimensions per capability:
 *   1. model      — the model supports it (curated table or the provider's own model metadata);
 *   2. api        — the connected API exposes it (official API docs, or the endpoint's model metadata);
 *   3. adapter    — the VibeForge adapter implements it;
 *   4. permission — the user has authorized it (sending images/files to a cloud provider needs consent);
 *   5. verified   — a real request verified it (the optional, billable "Verify capabilities" action).
 * The status combines them: Supported / Unsupported / Adapter limitation / Permission required / Unknown.
 */
import { CAPABILITY_KEYS, CAPABILITY_LABELS, CAPABILITY_TABLE_VERSION, findCuratedModel, normalizeModelId, type CapabilityKey, type ReasoningControl } from './model-catalog.ts';
import { isLocalEndpoint, OFFICIAL_FAMILIES, wireProtocol, type ProviderFamily } from './protocol.ts';
import { reasoningControlFor } from './reasoning.ts';

export type Tri = 'yes' | 'no' | 'unknown';
export type Dimension = { value: Tri; source: string };
export type PermissionDimension = { value: 'granted' | 'required' | 'not-needed'; note: string };
export type VerifiedDimension = { value: 'verified' | 'failed' | 'not-verified'; at?: string; detail?: string };
export type CapabilityStatus = 'supported' | 'unsupported' | 'adapter-limitation' | 'permission-required' | 'unknown';

export const STATUS_LABELS: Record<CapabilityStatus, string> = {
  supported: 'Supported',
  unsupported: 'Unsupported',
  'adapter-limitation': 'Adapter limitation',
  'permission-required': 'Permission required',
  unknown: 'Unknown — not verified',
};

export type CapabilityRow = { key: CapabilityKey; label: string; model: Dimension; api: Dimension; adapter: Dimension };
export type NumberFact = { value: number; source: string } | null;

/** What the server knows without the user's own consent and verification results. */
export type ModelCapabilityReport = {
  tableVersion: string;
  family: ProviderFamily;
  protocol: string;
  model: string;
  curatedMatch: string | null;
  metadata: { source: string; fetched: boolean; error?: string } | null;
  local: boolean;
  rows: CapabilityRow[];
  contextWindow: NumberFact;
  maxOutputTokens: NumberFact;
  supportedParameters: { values: string[]; source: string } | null;
  reasoningControl: ReasoningControl | null;
};

/** Capabilities read from a provider's model-list metadata. Only fields the API actually returned are set. */
export type ModelMetadata = {
  source: string;
  caps: Partial<Record<CapabilityKey, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportedParameters?: string[];
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {});
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
const positive = (value: unknown) => { const number = Number(value); return Number.isFinite(number) && number > 0 ? number : undefined; };
const supported = (value: unknown) => { const leaf = record(value); return typeof leaf.supported === 'boolean' ? leaf.supported : undefined; };

/** OpenRouter /models entry, and OpenAI-compatible servers that return the same fields (vLLM, LiteLLM, LM Studio). */
export function parseOpenAiStyleModel(item: unknown, source: string): ModelMetadata {
  const data = record(item);
  const params = strings(data.supported_parameters);
  const architecture = record(data.architecture);
  const inputs = strings(architecture.input_modalities) ?? (typeof architecture.modality === 'string' ? architecture.modality.split('->')[0].split('+') : undefined);
  const caps: ModelMetadata['caps'] = {};
  if (params) {
    caps.tools = params.includes('tools');
    caps.reasoning = params.includes('reasoning') || params.includes('include_reasoning');
    caps.structuredOutput = params.includes('structured_outputs') || params.includes('response_format');
    caps.temperature = params.includes('temperature');
  }
  if (inputs) {
    caps.vision = inputs.includes('image');
    caps.files = inputs.includes('file');
  }
  return {
    source, caps, supportedParameters: params,
    contextWindow: positive(data.context_length) ?? positive(data.max_model_len) ?? positive(data.context_window),
    maxOutputTokens: positive(record(data.top_provider).max_completion_tokens) ?? positive(data.max_output_tokens),
  };
}

/** Anthropic GET /v1/models/{id}: max_input_tokens, max_tokens and a capability tree with `supported` leaves. */
export function parseAnthropicModel(item: unknown): ModelMetadata {
  const data = record(item);
  const capabilities = record(data.capabilities);
  const caps: ModelMetadata['caps'] = {};
  const vision = supported(capabilities.image_input);
  if (vision !== undefined) caps.vision = vision;
  const pdf = supported(capabilities.pdf_input);
  if (pdf !== undefined) caps.files = pdf;
  const thinking = supported(capabilities.thinking);
  if (thinking !== undefined) caps.reasoning = thinking;
  const structured = supported(capabilities.structured_outputs);
  if (structured !== undefined) caps.structuredOutput = structured;
  return { source: 'Anthropic GET /v1/models', caps, contextWindow: positive(data.max_input_tokens), maxOutputTokens: positive(data.max_tokens) };
}

/** Gemini models.get: inputTokenLimit, outputTokenLimit, thinking and supportedGenerationMethods. */
export function parseGeminiModel(item: unknown): ModelMetadata {
  const data = record(item);
  const caps: ModelMetadata['caps'] = {};
  if (typeof data.thinking === 'boolean') caps.reasoning = data.thinking;
  const methods = strings(data.supportedGenerationMethods);
  if (methods) caps.streaming = methods.includes('streamGenerateContent');
  return { source: 'Gemini models.get', caps, contextWindow: positive(data.inputTokenLimit), maxOutputTokens: positive(data.outputTokenLimit) };
}

/** What the connected API itself is documented to expose, independent of the model. */
const OFFICIAL_API: Partial<Record<ProviderFamily, Partial<Record<CapabilityKey, boolean>>>> = {
  openai: { tools: true, vision: true, files: true, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  'azure-openai': { tools: true, vision: true, files: true, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  anthropic: { tools: true, vision: true, files: true, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  gemini: { tools: true, vision: true, files: true, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  openrouter: { streaming: true },
  groq: { tools: true, vision: true, files: false, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  deepseek: { tools: true, vision: false, files: false, reasoning: true, streaming: true, temperature: true },
  xai: { tools: true, vision: true, files: false, reasoning: true, streaming: true, structuredOutput: true, temperature: true },
  mistral: { tools: true, vision: true, files: false, streaming: true, structuredOutput: true, temperature: true },
};

const API_SOURCES: Partial<Record<ProviderFamily, string>> = {
  openai: 'OpenAI Chat Completions API docs', 'azure-openai': 'Azure OpenAI Chat Completions docs', anthropic: 'Anthropic Messages API docs',
  gemini: 'Gemini generateContent API docs', groq: 'Groq OpenAI-compatible API docs', deepseek: 'DeepSeek API docs', xai: 'xAI API docs', mistral: 'Mistral API docs',
};

/** What this VibeForge adapter implements for each capability, on each wire protocol. */
function adapterDimension(key: CapabilityKey, family: ProviderFamily, control: ReasoningControl | null): Dimension {
  switch (key) {
    case 'tools': return { value: 'yes', source: 'Text tool protocol (<tool_use> blocks) on every model; native function calling is not used.' };
    case 'vision': return { value: 'yes', source: `Images sent as ${family === 'anthropic' ? 'Anthropic image blocks' : family === 'gemini' ? 'Gemini inline_data parts' : 'OpenAI image_url parts'}.` };
    case 'files': return { value: 'yes', source: `PDFs sent as ${family === 'anthropic' ? 'Anthropic document blocks' : family === 'gemini' ? 'Gemini inline_data parts' : 'OpenAI file parts'}; text files are inlined.` };
    case 'reasoning': return control
      ? { value: 'yes', source: control.style === 'fixed' ? 'Reasoning is streamed separately; the model has no setting to change.' : `Reasoning settings mapped to ${control.style}; reasoning streamed separately from the answer.` }
      : { value: 'no', source: 'VibeForge has no documented reasoning setting for this model on this API.' };
    case 'streaming': return { value: 'yes', source: 'Server-sent events read for every wire protocol.' };
    case 'structuredOutput': return { value: 'no', source: 'The agent does not send response_format / output schemas yet.' };
    case 'temperature': return { value: 'no', source: 'The agent does not send sampling parameters; the provider default applies.' };
  }
}

export type ResolveInput = {
  family: ProviderFamily;
  baseUrl?: string;
  model: string;
  metadata?: ModelMetadata | null;
  metadataError?: string;
  /** Values saved on the provider record (context_window, max_output_tokens) are user configuration, not detection. */
  configured?: { contextWindow?: number; maxOutputTokens?: number };
};

export function resolveCapabilities({ family, baseUrl, model, metadata, metadataError, configured }: ResolveInput): ModelCapabilityReport {
  const curated = findCuratedModel(model);
  const control = reasoningControlFor(family, model, metadata?.caps.reasoning);
  const official = OFFICIAL_FAMILIES.has(family);
  const rows: CapabilityRow[] = CAPABILITY_KEYS.map((key) => {
    const fromMetadata = metadata?.caps[key];
    const fromTable = curated?.caps[key];
    const modelDimension: Dimension = fromMetadata !== undefined
      ? { value: fromMetadata ? 'yes' : 'no', source: metadata!.source }
      : fromTable !== undefined
        ? { value: fromTable ? 'yes' : 'no', source: `VibeForge table ${CAPABILITY_TABLE_VERSION} (${curated!.id}, ${curated!.source})` }
        : { value: 'unknown', source: curated ? `Not documented for ${curated.id}` : `No metadata or table entry for ${normalizeModelId(model) || 'this model'}` };
    let api: Dimension;
    if (fromMetadata !== undefined && !official) api = { value: fromMetadata ? 'yes' : 'no', source: `${metadata!.source} (this endpoint)` };
    else if (family === 'openrouter' && fromMetadata !== undefined) api = { value: fromMetadata ? 'yes' : 'no', source: metadata!.source };
    else if (official && OFFICIAL_API[family]?.[key] !== undefined) api = { value: OFFICIAL_API[family]![key] ? 'yes' : 'no', source: API_SOURCES[family] ?? metadata?.source ?? 'Official API docs' };
    else api = { value: 'unknown', source: official ? 'Not documented for this API' : 'Custom endpoint: unknown unless its model metadata says otherwise' };
    return { key, label: CAPABILITY_LABELS[key], model: modelDimension, api, adapter: adapterDimension(key, family, control) };
  });

  const number = (fromMetadata: number | undefined, fromTable: number | undefined, fromConfig: number | undefined): NumberFact =>
    fromMetadata ? { value: fromMetadata, source: metadata!.source }
      : fromConfig && fromConfig > 0 ? { value: fromConfig, source: 'Provider settings' }
        : fromTable ? { value: fromTable, source: `VibeForge table ${CAPABILITY_TABLE_VERSION}` } : null;

  return {
    tableVersion: CAPABILITY_TABLE_VERSION,
    family,
    protocol: wireProtocol(family),
    model,
    curatedMatch: curated?.id ?? null,
    metadata: metadata ? { source: metadata.source, fetched: true } : metadataError ? { source: 'model list', fetched: false, error: metadataError } : null,
    local: isLocalEndpoint(baseUrl),
    rows,
    contextWindow: number(metadata?.contextWindow, curated?.contextWindow, configured?.contextWindow),
    maxOutputTokens: number(metadata?.maxOutputTokens, curated?.maxOutputTokens, configured?.maxOutputTokens),
    supportedParameters: metadata?.supportedParameters ? { values: metadata.supportedParameters, source: metadata.source } : null,
    reasoningControl: control,
  };
}

/** Sending images or files to a provider that is not on this computer needs the user's consent, once per provider. */
export function permissionFor(key: CapabilityKey, local: boolean, mediaConsent: boolean): PermissionDimension {
  if (key === 'vision' || key === 'files') {
    if (local) return { value: 'not-needed', note: 'This provider runs on this computer.' };
    return mediaConsent
      ? { value: 'granted', note: 'You allowed sending attachments to this provider. Each attachment is still your explicit choice.' }
      : { value: 'required', note: 'Allow sending images and files to this provider before the first attachment.' };
  }
  if (key === 'tools') return { value: 'not-needed', note: 'Reads run directly; writes follow the approval mode; destructive actions always ask.' };
  return { value: 'not-needed', note: 'No extra permission.' };
}

export function capabilityStatus(row: Pick<CapabilityRow, 'model' | 'api' | 'adapter'>, permission: PermissionDimension, verified: VerifiedDimension): CapabilityStatus {
  if (verified.value === 'failed') return 'unsupported';
  if (row.model.value === 'no' || row.api.value === 'no') return 'unsupported';
  if (row.adapter.value === 'no') return 'adapter-limitation';
  const known = verified.value === 'verified' || (row.model.value === 'yes' && row.api.value === 'yes');
  if (!known) return 'unknown';
  if (permission.value === 'required') return 'permission-required';
  return 'supported';
}

/** Server-side guard: refuse to send images to a model the evidence says cannot read them, instead of dropping them. */
export function visionBlockReason(report: Pick<ModelCapabilityReport, 'rows' | 'model'>, kinds: { image: boolean; document: boolean }): string | null {
  const check = (key: CapabilityKey, what: string) => {
    const row = report.rows.find((item) => item.key === key);
    if (!row) return null;
    if (row.model.value === 'no') return `${report.model} does not accept ${what} (${row.model.source}). Remove the attachment or choose a model with ${key === 'vision' ? 'image input' : 'PDF input'}.`;
    if (row.api.value === 'no') return `This provider's API does not accept ${what} (${row.api.source}). Remove the attachment or choose another provider.`;
    return null;
  };
  return (kinds.image ? check('vision', 'images') : null) ?? (kinds.document ? check('files', 'PDF files') : null);
}
