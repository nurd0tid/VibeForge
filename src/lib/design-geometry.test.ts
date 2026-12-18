import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, identity, localDelta, normalizeDegrees, resize, rotate, type Matrix } from './design-geometry.ts';

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

// Mirrors the Rust local transform: translate(center) · rotate · flip · translate(-center).
function matrixOf(x: number, y: number, width: number, height: number, degrees: number, flipX = false): Matrix {
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const sx = flipX ? -1 : 1;
  const [a, b, c, d] = [cos * sx, sin * sx, -sin, cos];
  const [cx, cy] = [width / 2, height / 2];
  return [a, b, c, d, x + cx - (a * cx + c * cy), y + cy - (b * cx + d * cy)];
}

test('resizing an unrotated layer keeps the opposite edge', () => {
  const layer = { matrix: matrixOf(10, 20, 100, 50, 0), width: 100, height: 50 };
  assert.deepEqual(resize(layer, identity, { hx: 1, hy: 0 }, { x: 130, y: 0 }), { x: 10, y: 20, width: 130, height: 50 });
  assert.deepEqual(resize(layer, identity, { hx: -1, hy: -1 }, { x: 20, y: 10 }), { x: 30, y: 30, width: 80, height: 40 });
  // Dragging past the anchor clamps to the 1 px minimum instead of inverting.
  assert.deepEqual(resize(layer, identity, { hx: 1, hy: 0 }, { x: -40, y: 0 }), { x: 10, y: 20, width: 1, height: 50 });
});

test('corner resize can preserve the aspect ratio', () => {
  const layer = { matrix: matrixOf(0, 0, 100, 50, 0), width: 100, height: 50 };
  assert.deepEqual(resize(layer, identity, { hx: 1, hy: 1 }, { x: 200, y: 60 }, true), { x: 0, y: 0, width: 200, height: 100 });
});

test('resizing a rotated layer keeps its opposite edge fixed in world space', () => {
  const before = matrixOf(100, 100, 80, 40, 90);
  const anchor = apply(before, { x: 0, y: 20 });
  const next = resize({ matrix: before, width: 80, height: 40 }, identity, { hx: 1, hy: 0 }, { x: 120, y: 20 });
  assert.ok(next);
  close(next.width, 120);
  const after = matrixOf(next.x, next.y, next.width, next.height, 90);
  const moved = apply(after, { x: 0, y: 20 });
  close(moved.x, anchor.x);
  close(moved.y, anchor.y);
});

test('resizing inside a rotated parent returns parent-relative geometry', () => {
  const parent = matrixOf(0, 0, 200, 200, 90);
  const local = matrixOf(10, 10, 50, 50, 0);
  const world: Matrix = [parent[0] * local[0] + parent[2] * local[1], parent[1] * local[0] + parent[3] * local[1],
    parent[0] * local[2] + parent[2] * local[3], parent[1] * local[2] + parent[3] * local[3],
    parent[0] * local[4] + parent[2] * local[5] + parent[4], parent[1] * local[4] + parent[3] * local[5] + parent[5]];
  const next = resize({ matrix: world, width: 50, height: 50 }, parent, { hx: 1, hy: 0 }, { x: 70, y: 0 });
  assert.ok(next);
  close(next.x, 10);
  close(next.y, 10);
  close(next.width, 70);
  const delta = localDelta(parent, { x: 0, y: 10 });
  close(delta.x, 10);
  close(delta.y, 0);
});

test('rotation follows the pointer, snaps and reverses inside a mirrored parent', () => {
  const center = { x: 0, y: 0 };
  assert.equal(rotate(0, center, { x: 10, y: 0 }, { x: 0, y: 10 }, identity), 90);
  assert.equal(rotate(170, center, { x: 10, y: 0 }, { x: 0, y: 10 }, identity), -100);
  assert.equal(rotate(0, center, { x: 10, y: 0 }, { x: 10, y: 3 }, identity, true), 15);
  assert.equal(rotate(0, center, { x: 10, y: 0 }, { x: 0, y: 10 }, matrixOf(0, 0, 10, 10, 0, true)), -90);
  assert.equal(normalizeDegrees(540), 180);
  assert.equal(normalizeDegrees(-190), 170);
});
