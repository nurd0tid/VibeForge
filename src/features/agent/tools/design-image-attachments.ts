import { ATTACHMENT_LIMITS, type ChatAttachment } from '../../../lib/ai/attachments.ts';

type DesignImageAsset = { id: string; name: string; mediaType: string; data: string };

const byteLengthOfBase64 = (value: string) => Math.floor(value.length * 3 / 4) - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);

async function compressImage(data: string, mediaType: string): Promise<{ data: string; mediaType: string; size: number }> {
  if (typeof createImageBitmap !== 'function') throw new Error('This image is larger than the provider attachment limit and cannot be resized in this desktop runtime.');
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mediaType }));
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare this design image for visual inspection.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.72, 0.58, 0.44]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob) continue;
      if (blob.size <= ATTACHMENT_LIMITS.imageBytes) {
        const encoded = await blob.arrayBuffer();
        const view = new Uint8Array(encoded);
        let binaryResult = '';
        for (let start = 0; start < view.length; start += 0x8000) binaryResult += String.fromCharCode(...view.subarray(start, start + 0x8000));
        return { data: btoa(binaryResult), mediaType: 'image/webp', size: blob.size };
      }
    }
    throw new Error('This design image is still larger than the 5 MB provider attachment limit after resizing.');
  } finally {
    bitmap.close();
  }
}

/** Preserve small source assets exactly; resize only when the provider attachment limit requires it. */
export async function designImageAttachment(asset: DesignImageAsset): Promise<ChatAttachment> {
  let data = asset.data;
  let mimeType = asset.mediaType;
  let size = byteLengthOfBase64(data);
  if (size > ATTACHMENT_LIMITS.imageBytes) ({ data, mediaType: mimeType, size } = await compressImage(data, mimeType));
  const extension = mimeType === 'image/webp' ? '.webp' : mimeType === 'image/png' ? '.png' : mimeType === 'image/gif' ? '.gif' : '.jpg';
  const stem = asset.name.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 160) || 'Figma image';
  return { id: `design-${asset.id}`, kind: 'image', name: `${stem}${stem.toLowerCase().endsWith(extension) ? '' : extension}`, mimeType, size, data, source: 'design' };
}
