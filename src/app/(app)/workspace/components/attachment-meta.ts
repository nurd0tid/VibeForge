'use client';

import type { ChatAttachment } from '@/lib/ai/attachments';
import type { AiAttachmentMeta } from '@/stores/workspace.store';

const THUMBNAIL = 96;
const MAX_THUMBNAILS = 6;

/** A small JPEG preview (at most 96 px) of an image attachment, as a data URL of a few kilobytes. */
async function thumbnail(attachment: ChatAttachment): Promise<string | undefined> {
  if (attachment.kind !== 'image' || !attachment.data || typeof document === 'undefined') return undefined;
  try {
    const image = new Image();
    image.src = `data:${attachment.mimeType};base64,${attachment.data}`;
    await image.decode();
    const scale = Math.min(1, THUMBNAIL / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.7);
    return url.length <= 24 * 1024 ? url : undefined;
  } catch {
    return undefined;
  }
}

/** What the chat transcript keeps of sent attachments: names, types, sizes and image thumbnails, never the bytes. */
export async function attachmentMeta(attachments: ChatAttachment[]): Promise<AiAttachmentMeta[]> {
  let thumbnails = 0;
  const out: AiAttachmentMeta[] = [];
  for (const item of attachments) {
    const thumb = thumbnails < MAX_THUMBNAILS ? await thumbnail(item) : undefined;
    if (thumb) thumbnails++;
    out.push({ id: item.id, name: item.name, mimeType: item.mimeType, kind: item.kind, size: item.size, ...(thumb ? { thumbnail: thumb } : {}) });
  }
  return out;
}

/** The "[Attached: …]" note the sent text carries for the model; the transcript shows the attachments instead. */
export function withoutAttachedNote(content: string) {
  return content.replace(/\n\n\[Attached: [^\]]*\]$/, '');
}
