/**
 * Curated, versioned table of documented per-model capabilities. Entries are keyed by model ID patterns, never by
 * provider name: the same model served through a custom proxy still matches, but the proxy's own API support stays a
 * separate dimension (see capabilities.ts). A model that matches no entry is Unknown, never assumed.
 *
 * Bump CAPABILITY_TABLE_VERSION whenever an entry changes; the version is shown in the Providers page.
 */

export const CAPABILITY_TABLE_VERSION = '2026-12-15.1';

export type CapabilityKey = 'tools' | 'vision' | 'files' | 'reasoning' | 'streaming' | 'structuredOutput' | 'temperature';
export const CAPABILITY_KEYS: readonly CapabilityKey[] = ['tools', 'vision', 'files', 'reasoning', 'streaming', 'structuredOutput', 'temperature'];
export const CAPABILITY_LABELS: Record<CapabilityKey, string> = {
  tools: 'Tool calling',
  vision: 'Image input',
  files: 'File attachments (PDF)',
  reasoning: 'Reasoning / thinking',
  streaming: 'Streaming',
  structuredOutput: 'Structured output',
  temperature: 'Temperature',
};

/** How a model's reasoning is configured on its own API. */
export type ReasoningStyle =
  | 'openai-effort'       // reasoning_effort: "minimal" | "low" | ...
  | 'anthropic-budget'    // thinking: { type: "enabled", budget_tokens } (+ output_config.effort where documented)
  | 'anthropic-adaptive'  // thinking: { type: "adaptive" } + output_config.effort
  | 'gemini-budget'       // generationConfig.thinkingConfig.thinkingBudget
  | 'gemini-level'        // generationConfig.thinkingConfig.thinkingLevel
  | 'openrouter'          // reasoning: { effort } | { max_tokens }
  | 'groq'                // reasoning_effort + reasoning_format
  | 'fixed';              // always reasons, nothing to configure

export type ReasoningControl = {
  style: ReasoningStyle;
  /** Named levels the endpoint accepts, in increasing order. */
  levels?: string[];
  /** A token budget the endpoint accepts. */
  budget?: { min: number; max: number; dynamic?: boolean };
  /** How "off" is sent: a level name, an Anthropic thinking type, "omit" (the default is off), or null (cannot be turned off). */
  off: string | null;
  /** Groq: accepted reasoning_format values. */
  formats?: string[];
  note?: string;
};

export type CuratedModel = {
  id: string;
  pattern: RegExp;
  caps: Partial<Record<CapabilityKey, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoning?: ReasoningControl;
  source: string;
};

const OPENAI_DOCS = 'platform.openai.com/docs/models';
const ANTHROPIC_DOCS = 'platform.claude.com/docs/en/about-claude/models';
const GEMINI_DOCS = 'ai.google.dev/gemini-api/docs/models';
const GROQ_DOCS = 'console.groq.com/docs/reasoning';
const DEEPSEEK_DOCS = 'api-docs.deepseek.com/quick_start/pricing';
const XAI_DOCS = 'docs.x.ai/docs/guides/reasoning';

const full = { tools: true, vision: true, files: true, streaming: true, structuredOutput: true } as const;
const effort = (levels: string[], off: string | null = null): ReasoningControl => ({ style: 'openai-effort', levels, off });
const adaptive = (levels: string[], off: string | null): ReasoningControl => ({ style: 'anthropic-adaptive', levels, off });
const budget = (max: number, levels?: string[]): ReasoningControl => ({ style: 'anthropic-budget', budget: { min: 1024, max }, levels, off: 'omit' });
const fixed = (note: string): ReasoningControl => ({ style: 'fixed', off: null, note });
const FIVE = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Order matters: the first matching pattern wins, so specific IDs come before their families. */
export const CURATED_MODELS: CuratedModel[] = [
  // ---- OpenAI ----
  { id: 'gpt-5.2', pattern: /gpt-5-2/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 400_000, maxOutputTokens: 128_000, reasoning: effort(['none', 'low', 'medium', 'high', 'xhigh'], 'none'), source: OPENAI_DOCS },
  { id: 'gpt-5.1-codex-max', pattern: /gpt-5-1-codex-max/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 400_000, maxOutputTokens: 128_000, reasoning: effort(['low', 'medium', 'high', 'xhigh']), source: OPENAI_DOCS },
  { id: 'gpt-5.1', pattern: /gpt-5-1/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 400_000, maxOutputTokens: 128_000, reasoning: effort(['none', 'low', 'medium', 'high'], 'none'), source: OPENAI_DOCS },
  { id: 'gpt-5-chat', pattern: /gpt-5-chat/, caps: { ...full, reasoning: false }, contextWindow: 128_000, maxOutputTokens: 16_384, source: OPENAI_DOCS },
  { id: 'gpt-5', pattern: /gpt-5(-|$)/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 400_000, maxOutputTokens: 128_000, reasoning: effort(['minimal', 'low', 'medium', 'high']), source: OPENAI_DOCS },
  { id: 'gpt-4.1', pattern: /gpt-4-1/, caps: { ...full, reasoning: false, temperature: true }, contextWindow: 1_047_576, maxOutputTokens: 32_768, source: OPENAI_DOCS },
  { id: 'gpt-4o', pattern: /(gpt-4o|chatgpt-4o)/, caps: { ...full, reasoning: false, temperature: true }, contextWindow: 128_000, maxOutputTokens: 16_384, source: OPENAI_DOCS },
  { id: 'gpt-4-turbo', pattern: /gpt-4-turbo/, caps: { tools: true, vision: true, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 128_000, maxOutputTokens: 4_096, source: OPENAI_DOCS },
  { id: 'gpt-4', pattern: /gpt-4(-\d{4})?$/, caps: { tools: true, vision: false, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 8_192, maxOutputTokens: 8_192, source: OPENAI_DOCS },
  { id: 'gpt-3.5-turbo', pattern: /gpt-3-5-turbo/, caps: { tools: true, vision: false, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 16_385, maxOutputTokens: 4_096, source: OPENAI_DOCS },
  { id: 'o1-mini', pattern: /(^|-)o1-mini/, caps: { tools: false, vision: false, files: false, reasoning: true, streaming: true, structuredOutput: false, temperature: false }, contextWindow: 128_000, maxOutputTokens: 65_536, reasoning: fixed('o1-mini does not accept reasoning_effort.'), source: OPENAI_DOCS },
  { id: 'o1-preview', pattern: /(^|-)o1-preview/, caps: { tools: false, vision: false, files: false, reasoning: true, streaming: true, structuredOutput: false, temperature: false }, contextWindow: 128_000, maxOutputTokens: 32_768, reasoning: fixed('o1-preview does not accept reasoning_effort.'), source: OPENAI_DOCS },
  { id: 'o3-mini', pattern: /(^|-)o3-mini/, caps: { tools: true, vision: false, files: false, reasoning: true, streaming: true, structuredOutput: true, temperature: false }, contextWindow: 200_000, maxOutputTokens: 100_000, reasoning: effort(['low', 'medium', 'high']), source: OPENAI_DOCS },
  { id: 'o-series', pattern: /(^|-)(o1|o3|o3-pro|o4-mini)(-|$)/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 200_000, maxOutputTokens: 100_000, reasoning: effort(['low', 'medium', 'high']), source: OPENAI_DOCS },

  // ---- Anthropic (Claude) ----
  { id: 'claude-opus-5.5', pattern: /claude-opus-5-5/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, null), source: ANTHROPIC_DOCS },
  { id: 'claude-sonnet-5.5', pattern: /claude-sonnet-5-5/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, 'between_tools'), source: ANTHROPIC_DOCS },
  { id: 'claude-fable/mythos-5', pattern: /claude-(fable|mythos)-5/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, null), source: ANTHROPIC_DOCS },
  { id: 'claude-haiku-5.5', pattern: /claude-haiku-5-5/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, 'disabled'), source: ANTHROPIC_DOCS },
  { id: 'claude-opus/sonnet-5', pattern: /claude-(opus|sonnet)-5(-|$)/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, 'disabled'), source: ANTHROPIC_DOCS },
  { id: 'claude-opus-4.7/4.8', pattern: /claude-opus-4-[78]/, caps: { ...full, reasoning: true, temperature: false }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(FIVE, 'omit'), source: ANTHROPIC_DOCS },
  { id: 'claude-4.6', pattern: /claude-(opus|sonnet)-4-6/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_000_000, maxOutputTokens: 128_000, reasoning: adaptive(['low', 'medium', 'high', 'max'], 'omit'), source: ANTHROPIC_DOCS },
  { id: 'claude-opus-4.5', pattern: /claude-opus-4-5/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 200_000, maxOutputTokens: 64_000, reasoning: budget(63_000, ['low', 'medium', 'high']), source: ANTHROPIC_DOCS },
  { id: 'claude-4.5', pattern: /claude-(sonnet|haiku)-4-5/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 200_000, maxOutputTokens: 64_000, reasoning: budget(63_000), source: ANTHROPIC_DOCS },
  { id: 'claude-opus-4/4.1', pattern: /claude-opus-4(-1)?(-\d{8})?$/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 200_000, maxOutputTokens: 32_000, reasoning: budget(31_000), source: ANTHROPIC_DOCS },
  { id: 'claude-sonnet-4', pattern: /claude-sonnet-4(-\d{8})?$/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 200_000, maxOutputTokens: 64_000, reasoning: budget(63_000), source: ANTHROPIC_DOCS },
  { id: 'claude-3.7-sonnet', pattern: /claude-3-7-sonnet/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 200_000, maxOutputTokens: 64_000, reasoning: budget(63_000), source: ANTHROPIC_DOCS },
  { id: 'claude-3.5', pattern: /claude-3-5-(sonnet|haiku)/, caps: { ...full, reasoning: false, structuredOutput: false, temperature: true }, contextWindow: 200_000, maxOutputTokens: 8_192, source: ANTHROPIC_DOCS },
  { id: 'claude-3', pattern: /claude-3-(opus|sonnet|haiku)/, caps: { tools: true, vision: true, files: false, reasoning: false, streaming: true, structuredOutput: false, temperature: true }, contextWindow: 200_000, maxOutputTokens: 4_096, source: ANTHROPIC_DOCS },

  // ---- Google Gemini ----
  { id: 'gemini-3-pro', pattern: /gemini-3(-\d+)?-pro/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 65_536, reasoning: { style: 'gemini-level', levels: ['low', 'high'], off: null }, source: GEMINI_DOCS },
  { id: 'gemini-3-flash', pattern: /gemini-3(-\d+)?-flash/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 65_536, reasoning: { style: 'gemini-level', levels: ['minimal', 'low', 'medium', 'high'], off: null }, source: GEMINI_DOCS },
  { id: 'gemini-2.5-pro', pattern: /gemini-2-5-pro/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 65_536, reasoning: { style: 'gemini-budget', budget: { min: 128, max: 32_768, dynamic: true }, off: null }, source: GEMINI_DOCS },
  { id: 'gemini-2.5-flash-lite', pattern: /gemini-2-5-flash-lite/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 65_536, reasoning: { style: 'gemini-budget', budget: { min: 512, max: 24_576, dynamic: true }, off: '0' }, source: GEMINI_DOCS },
  { id: 'gemini-2.5-flash', pattern: /gemini-2-5-flash/, caps: { ...full, reasoning: true, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 65_536, reasoning: { style: 'gemini-budget', budget: { min: 1, max: 24_576, dynamic: true }, off: '0' }, source: GEMINI_DOCS },
  { id: 'gemini-2.0-flash', pattern: /gemini-2-0-flash/, caps: { ...full, reasoning: false, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 8_192, source: GEMINI_DOCS },
  { id: 'gemini-1.5', pattern: /gemini-1-5-(pro|flash)/, caps: { ...full, reasoning: false, temperature: true }, contextWindow: 1_048_576, maxOutputTokens: 8_192, source: GEMINI_DOCS },

  // ---- DeepSeek ----
  { id: 'deepseek-reasoner', pattern: /deepseek-(reasoner|r1)/, caps: { vision: false, files: false, reasoning: true, streaming: true, temperature: false }, contextWindow: 128_000, maxOutputTokens: 64_000, reasoning: fixed('deepseek-reasoner always reasons; the API has no reasoning setting.'), source: DEEPSEEK_DOCS },
  { id: 'deepseek-chat', pattern: /deepseek-(chat|v3)/, caps: { tools: true, vision: false, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 128_000, maxOutputTokens: 8_192, source: DEEPSEEK_DOCS },

  // ---- Open-weight models commonly served by Groq, Together, Ollama and others ----
  { id: 'gpt-oss', pattern: /gpt-oss-(20b|120b)/, caps: { tools: true, vision: false, files: false, reasoning: true, streaming: true, temperature: true }, contextWindow: 131_072, maxOutputTokens: 65_536, reasoning: { style: 'groq', levels: ['low', 'medium', 'high'], off: null, formats: ['parsed', 'raw', 'hidden'] }, source: GROQ_DOCS },
  { id: 'qwen3', pattern: /qwen3-(32b|\d+b)/, caps: { tools: true, vision: false, files: false, reasoning: true, streaming: true, temperature: true }, contextWindow: 131_072, maxOutputTokens: 40_960, reasoning: { style: 'groq', levels: ['default'], off: 'none', formats: ['parsed', 'raw', 'hidden'] }, source: GROQ_DOCS },
  { id: 'llama-4', pattern: /llama-4-(scout|maverick)/, caps: { tools: true, vision: true, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 131_072, maxOutputTokens: 8_192, source: GROQ_DOCS },
  { id: 'llama-3.x', pattern: /llama-?3(-\d)?(-\d+b)?/, caps: { vision: false, files: false, reasoning: false, streaming: true, temperature: true }, source: 'llama.com/docs/model-cards-and-prompt-formats' },

  // ---- xAI ----
  { id: 'grok-3-mini', pattern: /grok-3-mini/, caps: { tools: true, vision: false, files: false, reasoning: true, streaming: true, temperature: true }, contextWindow: 131_072, reasoning: effort(['low', 'high']), source: XAI_DOCS },
  { id: 'grok-4', pattern: /grok-4/, caps: { tools: true, vision: true, files: false, reasoning: true, streaming: true, structuredOutput: true, temperature: true }, contextWindow: 256_000, reasoning: fixed('Grok 4 always reasons; reasoning_effort is not accepted.'), source: XAI_DOCS },
  { id: 'grok-2-vision', pattern: /grok-2-vision/, caps: { tools: true, vision: true, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 32_768, source: XAI_DOCS },
  { id: 'grok-2', pattern: /grok-2/, caps: { tools: true, vision: false, files: false, reasoning: false, streaming: true, temperature: true }, contextWindow: 131_072, source: XAI_DOCS },
];

/** One spelling for IDs from every provider: "anthropic/claude-sonnet-4.5" and "claude-sonnet-4-5" match the same entry. */
export function normalizeModelId(model: string): string {
  return model.trim().toLowerCase().replace(/^models\//, '').split('/').pop()!.split(':')[0].replace(/[._\s]+/g, '-');
}

export function findCuratedModel(model: string): CuratedModel | undefined {
  if (!model.trim()) return undefined;
  const id = normalizeModelId(model);
  return CURATED_MODELS.find((entry) => entry.pattern.test(id));
}
