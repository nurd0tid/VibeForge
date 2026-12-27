import { parseToolCalls, readStreamWithEmit } from '@/lib/agent-stream';
import { agentTurnSchema, buildAgentSystemPrompt, proseOf } from '@/lib/agent-tools';
import { networkMessage, openTurn, ProviderCallError, resolveProviderTarget, type ProviderTarget } from '@/lib/ai/provider-call';
import { compactAgentHistoryToCurrentRequest, compactOlderAgentHistory, isContextWindowRejection, recoverOversizedAgentContext } from '@/lib/ai/context-recovery';

/**
 * One model turn of a workbench agent. The dock runs the loop: it sends the conversation, this route resolves the
 * same provider configuration Code Workspace uses (keys never reach the renderer), sends the turn in the provider's
 * own format (images and reasoning settings included), streams the reply, and returns the tool calls it found.
 * Tools then run in the renderer through each workbench's own validated commands.
 */
export async function POST(req: Request) {
  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ error: 'The request body is not JSON.' }, { status: 400 }); }
  const parsed = agentTurnSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: `Invalid agent request: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}` }, { status: 400 });
  }
  const turn = parsed.data;

  let target: ProviderTarget;
  try {
    target = await resolveProviderTarget(turn.providerId, turn.model);
  } catch (error) {
    const status = error instanceof ProviderCallError ? error.status : 500;
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status });
  }

  const system = buildAgentSystemPrompt({
    workbench: turn.workbench, context: turn.context, tools: turn.tools, chatMode: turn.chatMode, approvalMode: turn.approvalMode,
    finalAnswerOnly: turn.finalAnswerOnly, handoffContinuation: turn.handoffContinuation, handoffContext: turn.handoffContext,
  });
  const messages = turn.messages.filter((message) => message.content.trim() || message.attachments?.length);

  const signal = req.signal;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const emit = (event: string, data: unknown) => {
        if (closed || signal.aborted) return;
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { closed = true; }
      };
      try {
        emit('model', { provider: target.name, model: target.model });
        const requestStats = (requestSystem: string, requestMessages: typeof messages) => ({
          systemChars: requestSystem.length,
          messageCount: requestMessages.length,
          messageChars: requestMessages.reduce((total, message) => total + message.content.length, 0),
          attachmentChars: requestMessages.reduce((total, message) => total + (message.attachments ?? []).reduce((sum, item) => sum + (item.kind === 'text' ? (item.text?.length ?? 0) : (item.data?.length ?? 0)), 0), 0),
          toolSchemaChars: JSON.stringify(turn.tools).length,
        });
        if (process.env.NODE_ENV !== 'production') console.info('[agent-context] initial provider request', requestStats(system, messages));
        let opened: Awaited<ReturnType<typeof openTurn>> | undefined;
        try {
          opened = await openTurn(target, { system, messages, reasoning: turn.reasoning, signal, tools: turn.tools });
        } catch (error) {
          if (!isContextWindowRejection(error)) throw error;
          const payloadRecovered = recoverOversizedAgentContext(messages);
          emit('context', { text: 'Provider menolak ukuran riwayat. Saya mencoba ulang dengan riwayat lama yang diringkas khusus untuk request ini; seluruh chat tetap tersimpan.' });
          const retry = (retryMessages: typeof messages) => openTurn(target, {
            system, messages: retryMessages, reasoning: turn.reasoning, signal, tools: turn.tools,
          });
          const candidates = [
            payloadRecovered,
            compactOlderAgentHistory(payloadRecovered),
            compactAgentHistoryToCurrentRequest(payloadRecovered),
          ];
          let lastRejection: unknown = error;
          const attempted = new Set<typeof messages>();
          for (const [index, candidate] of candidates.entries()) {
            if (candidate === messages || attempted.has(candidate)) continue;
            attempted.add(candidate);
            if (process.env.NODE_ENV !== 'production') console.info(`[agent-context] retry ${index + 1}`, requestStats(system, candidate));
            if (index > 0) {
              emit('context', { text: index === 1
                ? 'Riwayat masih melewati batas provider. Saya ringkas percakapan lama untuk request retry; chat lengkap tetap tersimpan.'
                : 'Provider masih menolak ukuran konteks. Saya mempertahankan permintaan terbaru secara utuh dan meringkas konteks percakapan lama; chat lengkap tetap tersimpan.' });
            }
            try {
              opened = await retry(candidate);
              lastRejection = undefined;
              break;
            } catch (retryError) {
              if (!isContextWindowRejection(retryError)) throw retryError;
              lastRejection = retryError;
            }
          }
          if (lastRejection) {
            emit('context', { text: 'Riwayat sudah diringkas tetapi provider masih menolak ukuran request. Saya mencoba sekali lagi dengan konteks aktif yang akan dibaca ulang lewat tools; chat lengkap tetap tersimpan.' });
            const recoverySystem = buildAgentSystemPrompt({
              workbench: turn.workbench,
              context: { note: 'The provider rejected the full context. The complete design/project context and transcript remain available locally. Use the listed workbench tools to read the relevant current design and project facts before making changes.' },
              tools: turn.tools,
              chatMode: turn.chatMode,
              approvalMode: turn.approvalMode,
              finalAnswerOnly: turn.finalAnswerOnly,
              handoffContinuation: turn.handoffContinuation,
            });
            const finalMessages = compactAgentHistoryToCurrentRequest(payloadRecovered);
            if (process.env.NODE_ENV !== 'production') console.info('[agent-context] final tool-backed retry', requestStats(recoverySystem, finalMessages));
            try {
              opened = await openTurn(target, { system: recoverySystem, messages: finalMessages, reasoning: turn.reasoning, signal, tools: turn.tools });
              lastRejection = undefined;
            } catch (finalError) {
              if (!isContextWindowRejection(finalError)) throw finalError;
              lastRejection = finalError;
            }
          }
          if (lastRejection) throw lastRejection;
        }
        if (!opened) throw new ProviderCallError('Provider context recovery did not produce a request.', 400);
        const { response, protocol } = opened;
        const result = await readStreamWithEmit(response.body!, (delta) => emit('delta', { text: delta }), undefined, {
          protocol, onReasoning: (delta) => emit('reasoning', { text: delta }),
        });
        signal.throwIfAborted();
        emit('turn', { text: proseOf(result.fullText), raw: result.fullText, reasoning: result.reasoning, toolCalls: parseToolCalls(result.fullText, result.toolCalls), usage: result.usage ?? null });
      } catch (error) {
        if (signal.aborted) return;
        emit('error', { message: networkMessage(error, target.baseUrl) });
      } finally {
        closed = true;
        try { controller.close(); } catch {}
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' } });
}
