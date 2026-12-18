import assert from 'node:assert/strict';
import test from 'node:test';
import { moveOnPixels, onPixel } from './design-pixels.ts';

test('snap to pixel grid rounds points, and moves land on whole pixels along the moved directions only', () => {
  assert.deepEqual(onPixel({ x: 10.4, y: -3.6 }), { x: 10, y: -4 });
  const guide = (axis: 'x' | 'y') => ({ axis, at: 0, from: 0, to: 1 });
  const moved = moveOnPixels({ x: 10.25, y: 5.5 }, { x: 4.4, y: 0, guides: [guide('x'), guide('y')] });
  assert.equal(10.25 + moved.x, 15);
  assert.equal(moved.y, 0, 'a layer keeps its place across the move');
  assert.deepEqual(moved.guides.map(({ axis }) => axis), ['y']);
});
