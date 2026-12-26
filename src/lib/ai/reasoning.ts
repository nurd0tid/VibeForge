/**
 * Reasoning / thinking settings: which settings a model accepts on a given API, and the exact request fields each one
 * becomes. A setting the model does not accept is an error, never silently dropped or downgraded.
 */
import { z } from 'zod';
import { findCuratedModel, type ReasoningControl } from './model-catalog.ts';
import type { ProviderFamily } from './protocol.ts';

export type ReasoningSetting =
  | { mode: 'default' }
  | { mode: 'off' }
  | { mode: 'level'; level: string }
  | { mode: 'budget'; tokens: number };

export const reasoningSettingSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('default') }),
  z.object({ mode: z.literal('off') }),
  z.object({ mode: z.literal('level'), level: z.string().min(1).max(20) }),
  z.object({ mode: z.literal('budget'), tokens: z.number().int().min(-1).max(200_000) }),
]);
export const reasoningRequestSchema = reasoningSettingSchema.and(z.object({ format: z.enum(['parsed', 'raw', 'hidden']).optional() }));
export type ReasoningRequest = ReasoningSetting & { format?: 'parsed' | 'raw' | 'hidden' };

export class ReasoningSettingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReasoningSettingError';
  }
}

const OPENROUTER_LEVELS = ['minimal', 'low', 'medium', 'high'];
const OPENAI_EFFORT_FAMILIES: ReadonlySet<ProviderFamily> = new Set(['openai', 'azure-openai', 'xai', 'litellm', 'custom']);

/** User-selected override for an OpenAI-compatible endpoint whose model metadata is unknown. */
export function openAiCompatibleReasoningOverride(): ReasoningControl {
  return {
    style: 'openai-effort',
    levels: ['low', 'medium', 'high'],
    off: null,
    note: 'OpenAI-compatible override: sends reasoning_effort. This endpoint may ignore or reject it; support is unverified.',
  };
}

/**
 * The reasoning control a model has on this API family, or null when VibeForge has no documented way to configure it
 * there. OpenRouter uses its unified `reasoning` object whenever the model (or OpenRouter's own metadata) reasons.
 */
export function reasoningControlFor(family: ProviderFamily, model: string, metadataSaysReasoning?: boolean): ReasoningControl | null {
  const entry = findCuratedModel(model);
  const native = entry?.reasoning;
  if (family === 'openrouter') {
    if (!(metadataSaysReasoning ?? entry?.caps.reasoning)) return null;
    const anthropicOrGemini = native?.style === 'anthropic-budget' || native?.style === 'anthropic-adaptive' || native?.style === 'gemini-budget';
    return {
      style: 'openrouter',
      levels: OPENROUTER_LEVELS,
      budget: anthropicOrGemini ? { min: 1024, max: native?.budget?.max ?? 32_000 } : undefined,
      off: null,
      note: 'Sent as OpenRouter’s unified reasoning object; OpenRouter maps it to the model’s own setting.',
    };
  }
  if (!native) return null;
  switch (native.style) {
    case 'openai-effort': return OPENAI_EFFORT_FAMILIES.has(family) ? native : null;
    case 'anthropic-budget':
    case 'anthropic-adaptive': return family === 'anthropic' ? native : null;
    case 'gemini-budget':
    case 'gemini-level': return family === 'gemini' ? native : null;
    case 'groq': return family === 'groq' ? native : null;
    case 'fixed': return native;
    default: return null;
  }
}

/** Every setting a picker may offer for this control, so the UI never shows a level the endpoint would refuse. */
export function reasoningOptions(control: ReasoningControl | null): { setting: ReasoningSetting; label: string }[] {
  const options: { setting: ReasoningSetting; label: string }[] = [{ setting: { mode: 'default' }, label: 'Default' }];
  if (!control || control.style === 'fixed') return options;
  if (control.off !== null) options.push({ setting: { mode: 'off' }, label: 'Off' });
  for (const level of control.levels ?? []) {
    if (level === control.off) continue;
    options.push({ setting: { mode: 'level', level }, label: control.style === 'anthropic-budget' || control.style === 'anthropic-adaptive' ? `Effort: ${level}` : level[0].toUpperCase() + level.slice(1) });
  }
  if (control.budget) {
    if (control.budget.dynamic) options.push({ setting: { mode: 'budget', tokens: -1 }, label: 'Dynamic budget' });
    for (const tokens of [1024, 4096, 8192, 16384, 32768]) {
      if (tokens >= control.budget.min && tokens <= control.budget.max) options.push({ setting: { mode: 'budget', tokens }, label: `Budget ${tokens.toLocaleString('en-US')} tokens` });
    }
  }
  return options;
}

export function sameSetting(a: ReasoningSetting, b: ReasoningSetting) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function describeSetting(setting: ReasoningSetting): string {
  switch (setting.mode) {
    case 'default': return 'provider default';
    case 'off': return 'off';
    case 'level': return setting.level;
    case 'budget': return setting.tokens === -1 ? 'dynamic budget' : `${setting.tokens} token budget`;
  }
}

/** The fields the setting adds to a request body. `maxTokens` is the request's output cap, where the API has one. */
export type ReasoningFields = { fields: Record<string, unknown>; maxTokens?: number; usesCompletionTokens?: boolean };

/**
 * Translate a setting into request fields for the given control. Throws ReasoningSettingError when the model does not
 * accept the setting, including every non-default setting for a model VibeForge cannot configure.
 */
export function reasoningFields(control: ReasoningControl | null, request: ReasoningRequest | undefined, model: string, maxTokens?: number): ReasoningFields {
  const setting = request ?? { mode: 'default' as const };
  const unsupported = (what: string) => new ReasoningSettingError(`${model} does not accept ${what} on this provider. Choose a supported reasoning setting or Default.`);
  if (setting.mode === 'default') {
    // Groq's reasoning_format is independent of the effort level.
    if (control?.style === 'groq' && request?.format) return { fields: { reasoning_format: request.format } };
    return { fields: {}, usesCompletionTokens: control?.style === 'openai-effort' };
  }
  if (!control) throw new ReasoningSettingError(`VibeForge has no documented reasoning setting for ${model} on this provider, so only Default can be sent.`);
  if (control.style === 'fixed') throw new ReasoningSettingError(control.note ?? `${model} reasons on its own; it has no reasoning setting.`);
  if (setting.mode === 'off' && control.off === null) throw unsupported('turning reasoning off');
  if (setting.mode === 'level' && !(control.levels ?? []).includes(setting.level)) throw unsupported(`the reasoning level "${setting.level}"`);
  if (setting.mode === 'budget') {
    if (!control.budget) throw unsupported('a thinking token budget');
    const dynamic = setting.tokens === -1 && control.budget.dynamic;
    if (!dynamic && (setting.tokens < control.budget.min || setting.tokens > control.budget.max)) {
      throw new ReasoningSettingError(`${model} accepts a thinking budget from ${control.budget.min} to ${control.budget.max} tokens; ${setting.tokens} is outside that range.`);
    }
  }

  switch (control.style) {
    case 'openai-effort': {
      const level = setting.mode === 'off' ? control.off! : (setting as { level: string }).level;
      return { fields: { reasoning_effort: level }, usesCompletionTokens: true };
    }
    case 'groq': {
      const level = setting.mode === 'off' ? control.off! : (setting as { level: string }).level;
      return { fields: { reasoning_effort: level, ...(request?.format ? { reasoning_format: request.format } : {}) } };
    }
    case 'openrouter': {
      if (setting.mode === 'level') return { fields: { reasoning: { effort: setting.level } } };
      return { fields: { reasoning: { max_tokens: (setting as { tokens: number }).tokens } } };
    }
    case 'anthropic-budget': {
      if (setting.mode === 'off') return { fields: {} };
      if (setting.mode === 'level') return { fields: { output_config: { effort: setting.level } } };
      const tokens = (setting as { tokens: number }).tokens;
      // budget_tokens must stay below max_tokens; raise the cap to fit the budget plus room for the answer.
      const cap = Math.max(maxTokens ?? 0, tokens + 4096);
      return { fields: { thinking: { type: 'enabled', budget_tokens: tokens } }, maxTokens: cap };
    }
    case 'anthropic-adaptive': {
      if (setting.mode === 'off') return { fields: control.off === 'omit' ? {} : { thinking: { type: control.off } } };
      return { fields: { thinking: { type: 'adaptive' }, output_config: { effort: (setting as { level: string }).level } } };
    }
    case 'gemini-budget': {
      const thinkingBudget = setting.mode === 'off' ? Number(control.off) : (setting as { tokens: number }).tokens;
      return { fields: { thinkingConfig: { thinkingBudget, includeThoughts: thinkingBudget !== 0 } } };
    }
    case 'gemini-level':
      return { fields: { thinkingConfig: { thinkingLevel: (setting as { level: string }).level, includeThoughts: true } } };
  }
}
