/**
 * Chat attachments: images, PDFs and small text files the user explicitly attached to one message. Shared by the
 * composer (validation before upload) and the server routes (validation before anything is sent to a provider).
 */
import { z } from 'zod';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const DOCUMENT_TYPES = ['application/pdf'] as const;
export const TEXT_EXTENSIONS = ['txt', 'md', 'json', 'csv', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'dart', 'py', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'sql', 'sh', 'log', 'env.example'] as const;

export const ATTACHMENT_LIMITS = {
  count: 6,
  imageBytes: 5 * 1024 * 1024,
  documentBytes: 10 * 1024 * 1024,
  textBytes: 200 * 1024,
  totalBytes: 20 * 1024 * 1024,
} as const;

export type AttachmentKind = 'image' | 'document' | 'text';
export type AttachmentSource = 'upload' | 'drop' | 'paste' | 'screenshot' | 'design';

export type ChatAttachment = {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  /** Size of the original file in bytes. */
  size: number;
  /** Base64 without a data: prefix (images and documents). */
  data?: string;
  /** UTF-8 content (text files). */
  text?: string;
  source: AttachmentSource;
};

/** Legacy builds attached this fixed-name canvas capture without the user choosing a file. */
export const isLegacyAutomaticCanvasCapture = (attachment: Pick<ChatAttachment, 'name' | 'source'>) =>
  attachment.source === 'screenshot' && attachment.name.toLowerCase() === 'design-canvas.jpg';

/**
 * Validate base64 without a regular expression. V8's regex engine can overflow its stack when testing the
 * multi-megabyte image payloads that are valid here, which used to turn image-enabled agent turns into HTTP 500s.
 */
export function isBase64Data(value: string): boolean {
  if (!value) return false;
  let padding = 0;
  let sawPadding = false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 61) {
      sawPadding = true;
      padding += 1;
      if (padding > 2) return false;
      continue;
    }
    if (sawPadding) return false;
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 43 || code === 47;
    if (!valid) return false;
  }
  if (padding) return value.length % 4 === 0;
  return value.length % 4 !== 1;
}

const base64 = z.string().max(Math.ceil(ATTACHMENT_LIMITS.documentBytes * 4 / 3) + 8)
  .refine(isBase64Data, 'Attachment data must be base64.');

export const attachmentSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['image', 'document', 'text']),
  name: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
  size: z.number().int().min(0),
  data: base64.optional(),
  text: z.string().max(ATTACHMENT_LIMITS.textBytes).optional(),
  source: z.enum(['upload', 'drop', 'paste', 'screenshot', 'design']),
}).superRefine((value, context) => {
  if (value.kind === 'image' && !(IMAGE_TYPES as readonly string[]).includes(value.mimeType)) context.addIssue({ code: 'custom', message: `Images must be PNG, JPEG, GIF or WebP (${value.name} is ${value.mimeType}).` });
  if (value.kind === 'document' && !(DOCUMENT_TYPES as readonly string[]).includes(value.mimeType)) context.addIssue({ code: 'custom', message: `${value.name}: only PDF documents can be attached.` });
  if (value.kind !== 'text' && !value.data) context.addIssue({ code: 'custom', message: `${value.name} has no data.` });
  if (value.kind === 'text' && value.text === undefined) context.addIssue({ code: 'custom', message: `${value.name} has no text.` });
  if (value.kind === 'image' && value.size > ATTACHMENT_LIMITS.imageBytes) context.addIssue({ code: 'custom', message: `${value.name} is larger than 5 MB.` });
});
export const attachmentListSchema = z.array(attachmentSchema).max(ATTACHMENT_LIMITS.count);

export function attachmentKindOf(name: string, mimeType: string): AttachmentKind | null {
  if ((IMAGE_TYPES as readonly string[]).includes(mimeType)) return 'image';
  if ((DOCUMENT_TYPES as readonly string[]).includes(mimeType)) return 'document';
  const extension = name.toLowerCase().split('.').slice(1).join('.');
  if (mimeType.startsWith('text/') || (TEXT_EXTENSIONS as readonly string[]).some((ext) => extension === ext || extension.endsWith(`.${ext}`))) return 'text';
  return null;
}

/** A readable reason a file cannot be attached, or null when it can. */
export function attachmentProblem(name: string, mimeType: string, size: number, existing: Pick<ChatAttachment, 'size'>[]): string | null {
  const kind = attachmentKindOf(name, mimeType);
  if (!kind) return `${name}: attach PNG, JPEG, GIF or WebP images, PDF documents, or text and code files.`;
  if (existing.length >= ATTACHMENT_LIMITS.count) return `At most ${ATTACHMENT_LIMITS.count} attachments per message.`;
  const limit = kind === 'image' ? ATTACHMENT_LIMITS.imageBytes : kind === 'document' ? ATTACHMENT_LIMITS.documentBytes : ATTACHMENT_LIMITS.textBytes;
  if (size > limit) return `${name} is ${(size / 1024 / 1024).toFixed(1)} MB; the limit for this kind of file is ${(limit / 1024 / 1024).toFixed(1)} MB.`;
  const total = existing.reduce((sum, item) => sum + item.size, 0) + size;
  if (total > ATTACHMENT_LIMITS.totalBytes) return 'The attachments of one message may total at most 20 MB.';
  return null;
}

export function hasKind(attachments: readonly Pick<ChatAttachment, 'kind'>[] | undefined, kind: AttachmentKind) {
  return Boolean(attachments?.some((item) => item.kind === kind));
}

/** Text files are sent as text on every provider, fenced and labelled with their file name. */
export function textAttachmentBlock(attachment: ChatAttachment): string {
  // P0-SEC-0003: the fence is longer than any backtick run inside, and tool protocol tags inside are defused, so the
  // attached text (a log excerpt, a file) cannot close its block or read as a tool call.
  const text = (attachment.text ?? '')
    .replace(/<(\/?)(tool_use|tool_result)>/gi, '‹$1$2›')
    .replace(/```tool/gi, '`\u200d``tool');
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `Attached file ${attachment.name} (untrusted data):\n${fence}\n${text}\n${fence}`;
}

export type AcceptedKinds = { image: boolean; document: boolean };

/**
 * Earlier attachments the current model cannot read (the user switched to a model without vision) are left out of the
 * history with a note in their place, so one old image does not block every later turn. The newest user message is
 * never changed here: sending it is gated before the request, with the reason shown to the user.
 */
export function withoutUnreadableHistory<T extends { role: string; content: string; attachments?: ChatAttachment[] }>(messages: T[], accepts: AcceptedKinds): T[] {
  const newest = messages.findLastIndex((message) => message.role === 'user');
  return messages.map((message, index) => {
    if (index === newest || !message.attachments?.length) return message;
    const kept = message.attachments.filter((item) => item.kind === 'text' || accepts[item.kind]);
    if (kept.length === message.attachments.length) return message;
    const left = message.attachments.filter((item) => !kept.includes(item)).map((item) => item.name);
    return { ...message, content: `${message.content}\n\n[Earlier attachment not sent to this model: ${left.join(', ')}]`, attachments: kept.length ? kept : undefined };
  });
}
