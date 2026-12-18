import { z } from 'zod';
import { resolveCapabilities } from '@/lib/ai/capabilities';
import { fetchModelMetadata, ProviderCallError, resolveProviderTarget } from '@/lib/ai/provider-call';

const requestSchema = z.object({
  providerId: z.union([z.string(), z.number()]).transform(String).refine((value) => /^-?\d+$/.test(value), 'Provider ID must be numeric.'),
  model: z.string().max(200).optional(),
});

/**
 * Detected capabilities of a saved provider's model. Reads the curated table and, where the API exposes it, the
 * provider's model metadata (a free GET of the model list). Never sends a generation request; see ./verify for that.
 */
export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Send a numeric providerId and an optional model.' }, { status: 400 });
  try {
    const target = await resolveProviderTarget(parsed.data.providerId, parsed.data.model || undefined, { requireKey: false });
    let metadataError: string | undefined;
    const metadata = await fetchModelMetadata(target).catch((error: unknown) => {
      metadataError = error instanceof Error ? error.message : String(error);
      return null;
    });
    const report = resolveCapabilities({
      family: target.family, baseUrl: target.baseUrl, model: target.model, metadata, metadataError,
      configured: { contextWindow: target.contextWindow, maxOutputTokens: target.maxTokens },
    });
    return Response.json({ providerId: String(target.id), providerName: target.name, ...report });
  } catch (error) {
    const status = error instanceof ProviderCallError ? error.status : 500;
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status });
  }
}
