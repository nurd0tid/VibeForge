import assert from 'node:assert/strict';
import test from 'node:test';
import { flattenPath, nearestStart, placeOnPath } from './design-text-path.ts';

const close = (actual: number, expected: number, tolerance = 0.01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const letters = (count: number, width = 10) => Array.from({ length: count }, (_, index) => ({ text: String(index), width }));
const corner = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
const square = [...corner, { x: 0, y: 100 }];
// A circle of radius 50 as four curves.
const k = 50 * 0.5522847498;
const circle = [
  { x: 100, y: 50, handleIn: [100, 50 - k] as [number, number], handleOut: [100, 50 + k] as [number, number] }, { x: 50, y: 100, handleIn: [50 + k, 100] as [number, number], handleOut: [50 - k, 100] as [number, number] },
  { x: 0, y: 50, handleIn: [0, 50 + k] as [number, number], handleOut: [0, 50 - k] as [number, number] }, { x: 50, y: 0, handleIn: [50 - k, 0] as [number, number], handleOut: [50 + k, 0] as [number, number] },
];

test('text path: pieces follow the path and turn with it', () => {
  const placed = placeOnPath(letters(15), corner, false);
  assert.equal(placed.length, 15);
  assert.deepEqual([placed[0].x, placed[0].y, placed[0].angle], [0, 0, 0]);
  close(placed[12].x, 100);
  close(placed[12].y, 20);
  close(placed[12].angle, Math.PI / 2);
  assert.equal(placeOnPath(letters(30), corner, false).length, 20, 'text past the end of an open path is left out');
});

test('text path: start, alignment, the other side, and closed paths that wrap around', () => {
  close(placeOnPath(letters(2), corner, false, { start: 0.25 })[0].x, 50);
  close(placeOnPath(letters(2), corner, false, { align: 'center' })[0].x, 90);
  const right = placeOnPath(letters(2), corner, false, { align: 'right' });
  close(right[1].y, 90);
  const flipped = placeOnPath(letters(1), corner, false, { flip: true })[0];
  close(flipped.y, 100);
  close(flipped.angle, -Math.PI / 2);
  const around = placeOnPath(letters(40), square, true, { start: 0.75 });
  assert.equal(around.length, 40, 'a closed path holds its whole length from any start');
  close(around[10].x, 0);
  close(around[10].y, 0);
  assert.deepEqual(placeOnPath(letters(1), [{ x: 1, y: 1 }, { x: 1, y: 1 }], false), []);
});

test('text path: curves are measured along their length', () => {
  close(flattenPath(circle, true).length, 2 * Math.PI * 50, 0.2);
  close(nearestStart(circle, true, { x: 50, y: 120 }), 0.25, 0.002);
  close(nearestStart(corner, false, { x: 100, y: 50 }), 0.75);
});
