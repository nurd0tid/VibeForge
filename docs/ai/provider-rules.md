# Provider Rules

This document covers how VibeForge connects to AI models and providers, and the rules for changing that code. It absorbs the former `docs/agent/PROVIDER_CONNECTIONS.md` and `docs/architecture/ai-provider-architecture.md`. The goal is a model-agnostic agent workflow.

---

## 1. Supported Providers

The presets in `src/lib/provider-presets.ts` are the source of truth:

| Group | Presets |
|-------|---------|
| Cloud | OpenAI, Anthropic, Google Gemini, Azure OpenAI, Mistral AI, Groq, Together AI, Fireworks AI, DeepSeek, Moonshot, xAI, Perplexity, Cerebras |
| Aggregators and proxies | OpenRouter, LiteLLM, 9Router, OpenCode, Zen |
| Local and self-hosted | Ollama, LM Studio, vLLM |
| Custom | OpenAI Compatible and Custom: any endpoint that follows the OpenAI chat completions schema |

For a provider without a preset, configure:

| Field | Required | Description |
|-------|----------|-------------|
| **Display Name** | Yes | Human-readable name shown in the UI. If it is missing, the UI falls back to `Provider`. |
| **Base URL** | Yes | Full endpoint URL (for example `https://api.provider.com/v1`) |
| **API Key** | Usually | Credential. Never log or expose it. |
| **Model ID** | Yes | The exact model identifier the API accepts |

---

## 2. Configuration and Keys

- Provider records live in NocoDB when it is connected. Keys never go into NocoDB.
- Local provider configuration, including keys stored on this computer, lives in `providers.local.json`: in the desktop user data folder (`VIBEFORGE_PROVIDER_CONFIG_FILE`) for the desktop app, and in `.vibeforge/providers.local.json` during development. `.gitignore` excludes both `.vibeforge/` and `providers.local.json`.
- `resolveApiKey()` in `src/lib/local-config.ts` resolves the key by mode: `env` (named environment variable, for example in `.env.local`), `direct-local` (stored in the local configuration), `temporary` (supplied for one request), or `none`.
- **Never** store API keys in the database, send them in client-side requests, prefix them with `NEXT_PUBLIC_`, or write them to logs, console output or chat messages.
- When editing provider configuration, use structured editing and change only the affected field.

---

## 3. Connection Testing

- Every provider supports **Test Connection** (`/api/providers/test`); `/api/providers/models` lists available models.
- The test shows three distinct states: **Loading** while the request is in flight; **Success** with the provider's correct display name; **Error** with an actionable message, never `undefined` or `[object Object]`.
- After any provider configuration change, verify it with Test Connection.

---

## 4. Provider Deletion Safety

- Deleting a provider immediately resets the active provider selection in the UI; otherwise the UI renders a broken state.
- Toasts shown during deletion or disconnection display valid, human-readable strings.

---

## 5. Adapter and Workflow Rules

- Model calls go through the server-side routes (`/api/ai/chat`, `/api/ai/agent`), never directly from client components with a key.
- **No model lock-in**: Planning, tasks and coding must not depend on the quirks of one model.
- **Graceful degradation**: When a model has no native tool calling, the agent parses tool calls from text (`<tool_use>` blocks).
- **Reasoning**: For models that return reasoning, keep it separate from the final content in the stream.
- **Errors**: Normalize raw API errors into readable messages (rate limit, authentication, context exceeded, service unavailable).
- **System prompts**: Structure them in Markdown so lower-tier models follow them.

---

## 6. Planned: Fallback Chain (not implemented)

The original product requirements call for a configurable fallback order. The `fallback_order` field exists on provider records, but the chat routes do not switch providers automatically yet. When implemented it must:

1. Record the failure (provider, model, error code, latency) in `agent_logs`.
2. Switch to the next configured provider or model.
3. Record the switch and tell the user through the stream, so the UI does not appear frozen.
4. Stop after at most **2** fallback attempts and surface the failure; never loop.
5. Validate structured output before returning it.

The Providers page should then offer fallback ordering, a connection status indicator and a recent error feed.
