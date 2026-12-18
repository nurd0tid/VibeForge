import assert from 'node:assert/strict';
import test from 'node:test';
import { batchRename, copyProperties, pasteProperties } from './design-properties.ts';

const card = {
  kind: 'rectangle', fill: '#112233', stroke: '#ffffff', strokeWidth: 2, strokeAlign: 'inside', dash: [4, 2], opacity: 0.5, blendMode: 'multiply',
  blur: 3, shadows: [{ x: 0, y: 2, blur: 4, color: '#00000040' }, { x: 0, y: 1, blur: 1, color: '#ffffff40', inner: true }], cornerRadius: 12,
};

test('pasting a rectangle style onto an ellipse carries paint, stroke and effects but no corner radius', () => {
  const patch = pasteProperties(copyProperties(card), { kind: 'ellipse' });
  assert.equal(patch.fill, '#112233');
  assert.equal(patch.gradient, null);
  assert.equal(patch.strokeAlign, 'inside');
  assert.deepEqual(patch.dash, [4, 2]);
  assert.equal(patch.blendMode, 'multiply');
  assert.equal((patch.shadows as unknown[]).length, 2);
  assert.equal('cornerRadius' in patch, false);
  assert.equal(pasteProperties(copyProperties(card), { kind: 'frame' }).cornerRadius, 12);
});

test('lines get strokes and drop shadows only; groups get opacity and blend mode only', () => {
  const line = pasteProperties(copyProperties(card), { kind: 'line' });
  assert.equal('fill' in line, false);
  assert.equal('strokeAlign' in line, false);
  assert.deepEqual(line.shadows, [card.shadows[0]]);
  assert.deepEqual(pasteProperties(copyProperties(card), { kind: 'group' }), { opacity: 0.5, blendMode: 'multiply' });
});

test('a text style reaches text only, and absent values clear the target', () => {
  const heading = { kind: 'text', fill: '#ff0000', strokeWidth: 0, opacity: 1, cornerRadius: 0, fontFamily: 'Inter', fontSize: 24, fontWeight: 700, letterSpacing: -0.5 };
  const toText = pasteProperties(copyProperties(heading), { kind: 'text' });
  assert.equal(toText.fontSize, 24);
  assert.equal(toText.letterSpacing, -0.5);
  assert.equal(toText.lineHeight, null);
  assert.equal(toText.fill, '#ff0000');
  const toRect = pasteProperties(copyProperties(heading), { kind: 'rectangle' });
  assert.equal('fontSize' in toRect, false);
  assert.equal(toRect.stroke, null);
  assert.deepEqual(toRect.shadows, []);
  // Rectangle style onto text: only its color, opacity, blend and blur.
  assert.deepEqual(pasteProperties(copyProperties(card), { kind: 'text' }), { opacity: 0.5, blendMode: 'multiply', blur: 3, fill: '#112233' });
});

test('an image fill is only pasted where image fills are allowed', () => {
  const image = { ...card, assetId: 'a'.repeat(64) };
  assert.equal(pasteProperties(copyProperties(image), { kind: 'vector', closed: false }).assetId, null);
  assert.equal(pasteProperties(copyProperties(image), { kind: 'polygon' }).assetId, 'a'.repeat(64));
});

test('batch rename numbers, keeps current names and replaces matches', () => {
  const names = ['Card', 'Card copy', 'Icon'];
  assert.deepEqual(batchRename(names, { renameTo: 'Item $n' }), ['Item 1', 'Item 2', 'Item 3']);
  assert.deepEqual(batchRename(names, { renameTo: '$& / $N', start: 5 }), ['Card / 7', 'Card copy / 6', 'Icon / 5']);
  assert.deepEqual(batchRename(names, { renameTo: 'Tile', match: 'Card' }), ['Tile', 'Tile copy', 'Icon']);
  assert.deepEqual(batchRename(names, { renameTo: '   ' }), names);
  assert.equal(batchRename(['x'], { renameTo: 'y'.repeat(200) })[0].length, 128);
});
