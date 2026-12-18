import { NextRequest, NextResponse } from 'next/server';
import { connectionKey } from '@/lib/ai/connection-key';

/** One entry of a provider's model list (OpenAI-style `data`, Gemini `models`, Ollama `models`, Anthropic `data`). */
type ModelListItem = { id?: string; name?: string; displayName?: string; display_name?: string; model?: string; [key: string]: unknown };

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { providerId, type, baseUrl, apiKeyMode, apiKeyEnvName, directApiKey } = body;

    const apiKey = await connectionKey({ providerId, baseUrl, apiKeyMode, apiKeyEnvName, directApiKey });

    if (type === 'openai' || type === 'openai-compatible' || type === 'openrouter' || type === 'azure-openai' || type === 'groq' || type === 'mistral' || type === '9router') {
      const url = baseUrl.endsWith('/v1') ? baseUrl + '/models' : baseUrl.endsWith('/') ? baseUrl + 'models' : baseUrl + '/models';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const res = await fetch(url, { headers, method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        return NextResponse.json({ error: `API returned ${res.status}: ${res.statusText}` }, { status: res.status });
      }
      const data = await res.json();
      const list = data.data || [];
      const models = list.map((item: ModelListItem) => ({
        id: item.id,
        name: item.id,
      }));
      return NextResponse.json({ models });
    }

    if (type === 'anthropic') {
      const url = baseUrl.endsWith('/') ? baseUrl + 'models' : baseUrl + '/models';
      const headers: Record<string, string> = {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      };
      const res = await fetch(url, { headers, method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        return NextResponse.json({ error: `API returned ${res.status}: ${res.statusText}` }, { status: res.status });
      }
      const data = await res.json();
      const list = data.data || [];
      const models = list.map((item: ModelListItem) => ({
        id: item.id,
        name: item.display_name || item.id,
      }));
      return NextResponse.json({ models });
    }

    if (type === 'gemini') {
      // The key goes in a header, never in the URL, so it cannot end up in logs.
      const url = `${baseUrl}/models`;
      const res = await fetch(url, { method: 'GET', redirect: 'error', headers: apiKey ? { 'x-goog-api-key': apiKey } : {}, signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        return NextResponse.json({ error: `API returned ${res.status}: ${res.statusText}` }, { status: res.status });
      }
      const data = await res.json();
      const list = data.models || [];
      const models = list.map((item: ModelListItem) => {
        // gemini model name usually looks like "models/gemini-1.5-pro"
        const cleanName = (item.name ?? '').replace('models/', '');
        return {
          id: cleanName,
          name: item.displayName || cleanName,
        };
      });
      return NextResponse.json({ models });
    }

    if (type === 'ollama') {
      const url = baseUrl.endsWith('/api') ? baseUrl + '/tags' : baseUrl.endsWith('/') ? baseUrl + 'api/tags' : baseUrl + '/api/tags';
      const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        return NextResponse.json({ error: `API returned ${res.status}: ${res.statusText}` }, { status: res.status });
      }
      const data = await res.json();
      const list = data.models || [];
      const models = list.map((item: ModelListItem) => ({
        id: item.name,
        name: item.name,
      }));
      return NextResponse.json({ models });
    }

    return NextResponse.json({ models: [] });

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
