import assert from 'node:assert/strict';
import test from 'node:test';
import { designImageAttachment } from '../features/agent/tools/design-image-attachments.ts';
import { attachmentSchema, isBase64Data, isLegacyAutomaticCanvasCapture } from './ai/attachments.ts';

test('design image attachments preserve small source image bytes and use the layer name', async () => {
  const attachment = await designImageAttachment({ id: 'abc123', name: 'Hero / Dish', mediaType: 'image/png', data: 'YQ==' });
  assert.equal(attachment.id, 'design-abc123');
  assert.equal(attachment.name, 'Hero - Dish.png');
  assert.equal(attachment.mimeType, 'image/png');
  assert.equal(attachment.size, 1);
  assert.equal(attachment.data, 'YQ==');
  assert.equal(attachment.source, 'design');
});

test('oversized design images fail clearly when the runtime cannot resize them', async () => {
  const oversized = 'A'.repeat(7 * 1024 * 1024);
  await assert.rejects(
    designImageAttachment({ id: 'large', name: 'Large image', mediaType: 'image/png', data: oversized }),
    /larger than the provider attachment limit/,
  );
});

test('only the legacy implicit canvas capture is recognized for purge', () => {
  assert.equal(isLegacyAutomaticCanvasCapture({ source: 'screenshot', name: 'design-canvas.jpg' }), true);
  assert.equal(isLegacyAutomaticCanvasCapture({ source: 'upload', name: 'design-canvas.jpg' }), false);
  assert.equal(isLegacyAutomaticCanvasCapture({ source: 'screenshot', name: 'reference.jpg' }), false);
});

test('attachment validation accepts multi-megabyte base64 without regex stack overflow', () => {
  const data = 'A'.repeat(Math.ceil(5 * 1024 * 1024 * 4 / 3));
  assert.equal(isBase64Data(data), true);
  assert.equal(attachmentSchema.safeParse({
    id: 'design-large', kind: 'image', name: 'large.jpg', mimeType: 'image/jpeg', size: 5 * 1024 * 1024, data, source: 'design',
  }).success, true);
});

test('attachment validation rejects malformed base64 data', () => {
  assert.equal(isBase64Data('a?=='), false);
  assert.equal(isBase64Data('ab=c'), false);
  assert.equal(isBase64Data('a'), false);
  assert.equal(isBase64Data('YQ=='), true);
});
