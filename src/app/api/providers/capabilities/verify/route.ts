import { z } from 'zod';
import { readStreamWithEmit, parseToolCalls } from '@/lib/agent-stream';
import { networkMessage, openTurn, ProviderCallError, resolveProviderTarget, type ProviderTarget } from '@/lib/ai/provider-call';
import { reasoningRequestSchema, type ReasoningRequest } from '@/lib/ai/reasoning';
import type { TurnMessage } from '@/lib/ai/wire';

/** A 2x2 red PNG: the smallest image every vision API accepts. */
const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';

const checkSchema = z.enum(['streaming', 'tools', 'vision', 'reasoning']);
const requestSchema = z.object({
  providerId: z.union([z.string(), z.number()]).transform(String).refine((value) => /^-?\d+$/.test(value), 'Provider ID must be numeric.'),
  model: z.string().max(200).optional(),
  checks: z.array(checkSchema).min(1).max(4),
  reasoning: reasoningRequestSchema.optional(),
  /** The user confirmed the disclosure: each check is a small request the provider may bill. */
  confirmBillable: z.literal(true),
});

export type VerifyResult = { check: z.infer<typeof checkSchema>; ok: boolean; detail: string; at: string; skipped?: boolean };

const SYSTEM = 'You are a capability check. Follow the instruction exactly and keep the reply under 20 words.';

async function runCheck(target: ProviderTarget, check: VerifyResult['check'], reasoning: ReasoningRequest | undefined, signal: AbortSignal): Promise<VerifyResult> {
  const at = new Date().toISOString();
  let system = SYSTEM;
  let messages: TurnMessage[] = [{ role: 'user', content: 'Reply with the word OK.' }];
  if (check === 'tools') {
    system = `${SYSTEM}\nTOOLS:\n1. capability_echo [read] — Echo a value.\n   Arguments (JSON schema): {"type":"object","properties":{"value":{"type":"string"}},"required":["value"]}\nTo call a tool, output exactly:\n<tool_use><name>TOOL_NAME</name><args>{"key": "value"}</args></tool_use>`;
    messages = [{ role: 'user', content: 'Call capability_echo with value "vf-check". Output only the tool call.' }];
  } else if (check === 'vision') {
    messages = [{ role: 'user', content: 'What color is this image? Answer with one word.', attachments: [{ id: 'verify-image', kind: 'image', name: 'red.png', mimeType: 'image/png', size: 73, data: RED_PNG, source: 'upload' }] }];
  }
  try {
    const { response, protocol } = await openTurn(target, { system, messages, reasoning: check === 'reasoning' ? reasoning : undefined, signal });
    const result = await readStreamWithEmit(response.body!, () => {}, undefined, { protocol });
    const text = result.fullText.trim();
    if (check === 'tools') {
      const call = parseToolCalls(result.fullText).find((item) => item.name === 'capability_echo');
      return { check, at, ok: Boolean(call), detail: call ? 'The model returned a parseable tool call.' : `No tool call in the reply: ${text.slice(0, 120) || '(empty)'}` };
    }
    if (check === 'reasoning') {
      return { check, at, ok: true, detail: `The endpoint accepted the reasoning setting${result.reasoning ? ' and streamed reasoning text' : ''}.` };
    }
    if (check === 'vision') return { check, at, ok: true, detail: `The endpoint accepted an image. Reply: ${text.slice(0, 60) || '(empty)'}` };
    return { check, at, ok: result.fullText.length > 0 || result.reasoning.length > 0, detail: text ? `Streamed ${result.fullText.length} characters.` : 'The stream ended without text.' };
  } catch (error) {
    if (signal.aborted) throw error;
    return { check, at, ok: false, detail: networkMessage(error, target.baseUrl) };
  }
}

/**
 * Verify capabilities with real requests. Only runs when the user confirmed the billable disclosure in the UI;
 * each check is one small generation request to the provider.
 */
export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const missingConsent = parsed.error.issues.some((issue) => issue.path[0] === 'confirmBillable');
    return Response.json({ error: missingConsent ? 'Verification sends small requests the provider may bill. Confirm it in the Verify capabilities dialog first.' : 'Choose a provider, a model and at least one check.' }, { status: 400 });
  }
  try {
    const base = await resolveProviderTarget(parsed.data.providerId, parsed.data.model || undefined);
    // Small output caps keep each check cheap; a reasoning budget raises the Anthropic cap as the API requires.
    const target: ProviderTarget = { ...base, maxTokens: 256 };
    const results: VerifyResult[] = [];
    for (const check of parsed.data.checks) {
      if (check === 'reasoning' && (!parsed.data.reasoning || parsed.data.reasoning.mode === 'default')) {
        results.push({ check, ok: false, skipped: true, at: new Date().toISOString(), detail: 'Choose a reasoning setting other than Default to verify it.' });
        continue;
      }
      results.push(await runCheck(target, check, parsed.data.reasoning, request.signal));
    }
    return Response.json({ providerId: String(base.id), model: base.model, results });
  } catch (error) {
    const status = error instanceof ProviderCallError ? error.status : 500;
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status });
  }
}
