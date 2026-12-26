import type { ChatAttachment } from '../../../lib/ai/attachments.ts';

type DesignImageAsset = { id: string; name: string; mediaType: string; data: string };

const byteLengthOfBase64 = (value: string) => Math.floor(value.length * 3 / 4) - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);

/** Preserve the embedded source asset exactly. Provider-specific payload errors are surfaced by the provider call. */
export async function designImageAttachment(asset: DesignImageAsset): Promise<ChatAttachment> {
  const data = asset.data;
  const mimeType = asset.mediaType;
  const size = byteLengthOfBase64(data);
  const extension = mimeType === 'image/webp' ? '.webp' : mimeType === 'image/png' ? '.png' : mimeType === 'image/gif' ? '.gif' : '.jpg';
  const stem = asset.name.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 160) || 'Figma image';
  return { id: `design-${asset.id}`, kind: 'image', name: `${stem}${stem.toLowerCase().endsWith(extension) ? '' : extension}`, mimeType, size, data, source: 'design' };
}
