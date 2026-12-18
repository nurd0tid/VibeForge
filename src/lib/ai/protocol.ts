/**
 * Which wire protocol and API family a configured provider speaks. The family decides which request fields the
 * endpoint is documented to accept; it comes from the saved preset or type, then from the Base URL host, and never
 * guesses: anything else is "custom" (an OpenAI-compatible endpoint whose support is Unknown).
 */

export type WireProtocol = 'openai-chat' | 'anthropic-messages' | 'gemini-generate';

export type ProviderFamily =
  | 'openai' | 'azure-openai' | 'anthropic' | 'gemini' | 'openrouter' | 'groq' | 'deepseek' | 'xai' | 'mistral'
  | 'together' | 'fireworks' | 'cerebras' | 'perplexity' | 'moonshot' | 'ollama' | 'lm-studio' | 'vllm' | 'litellm' | 'custom';

export type ProviderIdentity = { type?: string; presetId?: string; baseUrl?: string };

const PRESET_FAMILY: Record<string, ProviderFamily> = {
  openai: 'openai', 'azure-openai': 'azure-openai', anthropic: 'anthropic', gemini: 'gemini', openrouter: 'openrouter',
  groq: 'groq', deepseek: 'deepseek', xai: 'xai', mistral: 'mistral', 'together-ai': 'together', 'fireworks-ai': 'fireworks',
  cerebras: 'cerebras', perplexity: 'perplexity', moonshot: 'moonshot', ollama: 'ollama', 'lm-studio': 'lm-studio', vllm: 'vllm', litellm: 'litellm',
};

const HOST_FAMILY: [RegExp, ProviderFamily][] = [
  [/(^|\.)api\.openai\.com$/, 'openai'],
  [/(^|\.)openai\.azure\.com$/, 'azure-openai'],
  [/(^|\.)api\.anthropic\.com$/, 'anthropic'],
  [/(^|\.)generativelanguage\.googleapis\.com$/, 'gemini'],
  [/(^|\.)openrouter\.ai$/, 'openrouter'],
  [/(^|\.)api\.groq\.com$/, 'groq'],
  [/(^|\.)api\.deepseek\.com$/, 'deepseek'],
  [/(^|\.)api\.x\.ai$/, 'xai'],
  [/(^|\.)api\.mistral\.ai$/, 'mistral'],
];

export function providerFamily({ type, presetId, baseUrl }: ProviderIdentity): ProviderFamily {
  const fromPreset = (presetId && PRESET_FAMILY[presetId]) || (type && PRESET_FAMILY[type]);
  if (fromPreset) return fromPreset;
  try {
    const host = new URL(baseUrl ?? '').hostname.toLowerCase();
    const match = HOST_FAMILY.find(([pattern]) => pattern.test(host));
    if (match) return match[1];
  } catch { /* no usable Base URL */ }
  return 'custom';
}

export function wireProtocol(family: ProviderFamily): WireProtocol {
  if (family === 'anthropic') return 'anthropic-messages';
  if (family === 'gemini') return 'gemini-generate';
  return 'openai-chat';
}

/** Families whose official API VibeForge targets directly; a custom or self-hosted endpoint is not one of them. */
export const OFFICIAL_FAMILIES: ReadonlySet<ProviderFamily> = new Set(['openai', 'azure-openai', 'anthropic', 'gemini', 'openrouter', 'groq', 'deepseek', 'xai', 'mistral']);

export function isLocalEndpoint(baseUrl?: string): boolean {
  try {
    const host = new URL(baseUrl ?? '').hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

export const DEFAULT_BASE_URL: Partial<Record<ProviderFamily, string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};
