import assert from 'node:assert/strict';
import test from 'node:test';
import { canStandIn, reuse } from './design-scene-view.ts';

const size = { width: 1000, height: 500 };
const at = (x: number, y: number, scale: number) => ({ x, y, scale });

test('the same view needs nothing painted, and a pan only the strips it opens', () => {
  assert.deepEqual(reuse(at(20, 30, 1), at(20, 30, 1), size), { x: 0, y: 0, zoom: 1, areas: [], open: 0 });
  const pan = reuse(at(0, 0, 2), at(100, -50, 2), size);
  assert.deepEqual([pan.x, pan.y, pan.zoom], [100, -50, 1]);
  assert.deepEqual(pan.areas, [{ x: 0, y: 450, width: 1000, height: 50 }, { x: 0, y: 0, width: 100, height: 450 }]);
  assert.ok(canStandIn(pan));
  assert.ok(!canStandIn(reuse(at(0, 0, 1), at(400, 0, 1), size)), 'a far pan paints the scene again');
});

test('zooming keeps scene points in place, and stops standing in before it shrinks too far', () => {
  const [taken, now] = [at(-300, 40, 0.5), at(-350, 60, 0.6)];
  const result = reuse(taken, now, size);
  const point = { x: 900, y: 400 };
  assert.ok(Math.abs(result.x + (taken.x + point.x * taken.scale) * result.zoom - (now.x + point.x * now.scale)) < 1e-9);
  const out = reuse(at(0, 0, 1), at(50, 25, 0.9), size);
  assert.equal(out.areas.length, 4);
  assert.ok(Math.abs(out.open - 0.19) < 1e-9, `${out.open}`);
  assert.ok(!canStandIn(reuse(at(0, 0, 1), at(0, 0, 0.3), size)));
  assert.ok(reuse(at(0, 0, 1), at(5000, 0, 1), size).open === 1);
});
