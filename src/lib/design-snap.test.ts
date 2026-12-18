import assert from 'node:assert/strict';
import test from 'node:test';
import { snapMove } from './design-snap.ts';

const box = (x: number, y: number, width: number, height: number) => ({ minX: x, minY: y, maxX: x + width, maxY: y + height });

test('a moving box snaps its nearest edge or center within the threshold, per axis', () => {
  const target = box(100, 100, 50, 50);
  // Left edge 3 units right of the target's right edge: snaps back; y is 20 away, beyond the threshold of 4.
  const snap = snapMove(box(153, 220, 20, 20), [target], 4);
  assert.equal(snap.dx, -3);
  assert.equal(snap.dy, 0);
  assert.deepEqual(snap.guides, [{ axis: 'x', at: 150, from: 100, to: 240 }]);
  // Centers line up: 125 against a moving center of 127.
  const centers = snapMove(box(117, 300, 20, 10), [target], 4);
  assert.equal(centers.dx, -2);
  assert.ok(centers.guides.some((guide) => guide.axis === 'x' && guide.at === 125));
});

test('no target within the threshold leaves the move unchanged and draws no guide', () => {
  assert.deepEqual(snapMove(box(0, 0, 10, 10), [box(100, 100, 10, 10)], 4), { dx: 0, dy: 0, guides: [] });
});

test('the closest of several candidates wins on each axis', () => {
  const snap = snapMove(box(48, 47, 10, 10), [box(0, 0, 50, 50), box(0, 60, 59, 10)], 4);
  // x: left edge 48 → 50 (+2) versus right edge 58 → 59 (+1): +1 wins. y: center 52 → 50 (−2) beats top 47 → 50 (+3).
  assert.equal(snap.dx, 1);
  assert.equal(snap.dy, -2);
});
