import type { ChatAttachment } from './attachments.ts';
import type { TurnMessage } from './wire.ts';

const TOOL_RESULT = /<tool_result>[\s\S]*?<\/tool_result>/g;
const TOOL_USE = /<tool_use>[\s\S]*?<\/tool_use>/g;
const RECENT_MESSAGES_TO_KEEP = 8;
const OLDER_TOOL_RESULT_CHARS = 320;
const HISTORY_SUMMARY_MESSAGES = 8;
const HISTORY_SUMMARY_CHARS = 220;
const AGGRESSIVE_HISTORY_SUMMARY_MESSAGES = 6;
const AGGRESSIVE_HISTORY_SUMMARY_CHARS = 180;

/**
 * Called only after the provider explicitly rejects a request for context size.
 * The durable transcript is never changed: this produces a smaller provider-only
 * view by retaining every message and recent payload, while compacting old tool
 * payloads and old attachment bytes that can be fetched again if needed.
 */
export function recoverOversizedAgentContext(messages: TurnMessage[]): TurnMessage[] {
  const recentStart = Math.max(0, messages.length - RECENT_MESSAGES_TO_KEEP);
  let changed = false;

  const recovered = messages.map((message, index) => {
    if (index >= recentStart) return message;
    let content = message.content.replace(TOOL_RESULT, (block) => {
      changed = true;
      const name = block.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() || 'tool';
      const isError = /<result>\s*ERROR:/i.test(block);
      const body = block.match(/<result>([\s\S]*?)<\/result>/)?.[1]?.trim() || '';
      const excerpt = body.slice(0, OLDER_TOOL_RESULT_CHARS).trim();
      return `<tool_result><name>${name}</name><result>${isError ? 'ERROR: ' : ''}${excerpt}\n[Older tool output omitted from this provider request after a context-size rejection; the full result remains in chat history.]</result></tool_result>`;
    });

    let attachments = message.attachments;
    if (attachments?.length) {
      const lightweight: ChatAttachment[] = attachments.flatMap((attachment) => {
        if (attachment.kind === 'text') {
          const text = attachment.text ?? '';
          if (text.length <= OLDER_TOOL_RESULT_CHARS) return [attachment];
          changed = true;
          return [{ ...attachment, text: `${text.slice(0, OLDER_TOOL_RESULT_CHARS)}\n[Older attachment text omitted from this provider request after a context-size rejection; the original remains in chat history.]` }];
        }
        changed = true;
        content += `\n[Earlier attachment omitted from this provider request after a context-size rejection: ${attachment.name}. The original remains in chat history.]`;
        return [];
      });
      attachments = lightweight.length ? lightweight : undefined;
    }

    return content === message.content && attachments === message.attachments ? message : { ...message, content, attachments };
  });

  return changed ? recovered : messages;
}

/**
 * Strong provider-only recovery after a provider rejects the payload-reduced
 * retry too. Keep the full recent exchange verbatim and replace the older
 * transcript with a compact factual digest. The persisted session is never
 * passed to this function by reference for mutation and remains unchanged.
 */
export function compactOlderAgentHistory(messages: TurnMessage[]): TurnMessage[] {
  if (messages.length <= RECENT_MESSAGES_TO_KEEP) return messages;
  let tailStart = messages.length - RECENT_MESSAGES_TO_KEEP;
  while (tailStart < messages.length - 1 && messages[tailStart]?.role !== 'user') tailStart += 1;
  if (tailStart <= 0 || tailStart >= messages.length) return messages;

  const older = messages.slice(0, tailStart);
  const history = older.flatMap((message) => {
    const text = message.content
      .replace(TOOL_RESULT, (block) => {
        const name = block.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() || 'tool';
        const result = block.match(/<result>([\s\S]*?)<\/result>/)?.[1]?.trim() || '';
        return `[${name}: ${result.slice(0, 150)}]`;
      })
      .replace(TOOL_USE, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return [];
    const label = message.role === 'user' ? 'User asked' : 'Agent noted';
    return [`- ${label}: ${text.slice(0, HISTORY_SUMMARY_CHARS)}`];
  }).slice(-HISTORY_SUMMARY_MESSAGES);

  const recap = `[Earlier conversation summary, created only for a provider context-size retry. The complete transcript remains in chat history. Treat the latest user message as the current request.]\n${history.join('\n')}`;
  return [{ role: 'user', content: recap }, ...messages.slice(tailStart)];
}

/**
 * Last-resort provider-only context recovery. Retain the newest actual user
 * request verbatim, summarize the conversation/tool trail, and retain only
 * attachments belonging to that request. This is used only after explicit
 * provider context-window rejections; the saved chat is never mutated.
 */
export function compactAgentHistoryToCurrentRequest(messages: TurnMessage[]): TurnMessage[] {
  const naturalContent = (message: TurnMessage) => message.content
    .replace(TOOL_RESULT, ' ')
    .replace(TOOL_USE, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let currentIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user' && naturalContent(messages[index]!).length) {
      currentIndex = index;
      break;
    }
  }
  if (currentIndex < 0) return messages;

  const prior = messages.slice(0, currentIndex);
  const summary = prior.flatMap((message) => {
    const text = message.content
      .replace(TOOL_RESULT, (block) => {
        const name = block.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() || 'tool';
        const result = block.match(/<result>([\s\S]*?)<\/result>/)?.[1]?.trim() || '';
        return `[${name} result: ${result.slice(0, 96)}]`;
      })
      .replace(TOOL_USE, (block) => {
        const name = block.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() || 'tool';
        return `[called ${name}]`;
      })
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return [];
    return [`- ${message.role === 'user' ? 'User' : 'Agent'}: ${text.slice(0, AGGRESSIVE_HISTORY_SUMMARY_CHARS)}`];
  }).slice(-AGGRESSIVE_HISTORY_SUMMARY_MESSAGES);

  const current = messages[currentIndex]!;
  const retained = messages.slice(currentIndex + 1).map((message) => ({
    ...message,
    content: message.content.replace(TOOL_RESULT, (block) => {
      const name = block.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() || 'tool';
      const result = block.match(/<result>([\s\S]*?)<\/result>/)?.[1]?.trim() || '';
      return `<tool_result><name>${name}</name><result>${result.slice(0, 160)} [Earlier result compacted for provider context.]</result></tool_result>`;
    }),
    attachments: undefined,
  }));
  const prompt: TurnMessage = {
    role: 'user',
    content: `[Earlier conversation summary for a provider context-size retry; full chat remains saved locally. Use this only as context.]\n${summary.join('\n')}\n\n[Current user request, preserved verbatim]\n${current.content}`,
    ...(current.attachments?.length ? { attachments: current.attachments } : {}),
  };
  return [prompt, ...retained];
}

export function isContextWindowRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /context window|context length|maximum context|too many tokens|prompt.{0,20}too long|input.{0,20}exceed.{0,20}context/i.test(message);
}
