import assert from 'node:assert/strict';
import test from 'node:test';
import { fitPath, insertPoint, mirrored, moveAnchor, moveHandle, nearestOnPath, removeAnchor, toggleSmooth, type PathPoint } from './design-path.ts';

const close = (actual: number, expected: number, epsilon = 0.02) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≠ ${expected}`);

// Mirrors the Rust local transform: translate(x + center) · rotate · flip · translate(-center).
function world(point: { x: number; y: number }, box: { x: number; y: number; width: number; height: number; rotation: number; flipX: boolean; flipY: boolean }) {
  const radians = (box.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const [sx, sy] = [box.flipX ? -1 : 1, box.flipY ? -1 : 1];
  const [px, py] = [point.x - box.width / 2, point.y - box.height / 2];
  return { x: box.x + box.width / 2 + cos * sx * px - sin * sy * py, y: box.y + box.height / 2 + sin * sx * px + cos * sy * py };
}

const curve: PathPoint[] = [
  { x: 0, y: 100, handleOut: [0, 0] },
  { x: 100, y: 100, handleIn: [100, 0] },
];

test('a handle drag on a smooth anchor mirrors the opposite handle; Alt moves one handle alone', () => {
  const smooth: PathPoint[] = [{ x: 0, y: 0 }, { x: 50, y: 50, handleIn: [30, 50], handleOut: [70, 50] }, { x: 100, y: 0 }];
  assert.equal(mirrored(smooth[1]), true);
  const angle = moveHandle(smooth, 1, 'out', { x: 50, y: 20 });
  assert.deepEqual(angle[1].handleOut, [50, 20]);
  // Angle mirrored, the other handle's own length (20) kept.
  assert.deepEqual(angle[1].handleIn, [50, 70]);
  const both = moveHandle(smooth, 1, 'out', { x: 50, y: 20 }, { lengths: true });
  assert.deepEqual(both[1].handleIn, [50, 80]);
  const broken = moveHandle(smooth, 1, 'out', { x: 50, y: 20 }, { independent: true });
  assert.deepEqual(broken[1].handleIn, [30, 50]);
  assert.equal(mirrored(broken[1]), false);
  // Once broken, the handles stay independent.
  assert.deepEqual(moveHandle(broken, 1, 'in', { x: 0, y: 0 })[1].handleOut, [50, 20]);
});

test('moving an anchor carries its handles', () => {
  const moved = moveAnchor(curve, 1, 10, -5);
  assert.deepEqual(moved[1], { x: 110, y: 95, handleIn: [110, -5] });
  assert.deepEqual(moved[0], curve[0]);
});

test('inserting a point splits a curve without changing its shape', () => {
  const near = nearestOnPath(curve, false, { x: 50, y: 20 })!;
  assert.equal(near.index, 0);
  close(near.t, 0.5, 0.01);
  close(near.point.x, 50);
  close(near.point.y, 25);
  const { path, inserted } = insertPoint(curve, near.index, near.t);
  assert.equal(inserted, 1);
  assert.equal(path.length, 3);
  close(path[1].x, 50);
  close(path[1].y, 25);
  // De Casteljau at t = 0.5 for (0,100) (0,0) (100,0) (100,100).
  assert.deepEqual(path[0].handleOut, [0, 50]);
  assert.deepEqual(path[1].handleIn, [25, 25]);
  assert.deepEqual(path[1].handleOut, [75, 25]);
  assert.deepEqual(path[2].handleIn, [100, 50]);
  assert.equal(mirrored(path[1]), true);
  // A straight segment gets a corner anchor; the closing segment's anchor goes last.
  const square: PathPoint[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const closing = nearestOnPath(square, true, { x: -2, y: 40 })!;
  assert.equal(closing.index, 3);
  const split = insertPoint(square, closing.index, closing.t);
  assert.equal(split.inserted, 4);
  assert.deepEqual(split.path[4], { x: 0, y: 40 });
});

test('double-click toggles an anchor between corner and smooth', () => {
  const corner: PathPoint[] = [{ x: 0, y: 0 }, { x: 60, y: 30 }, { x: 120, y: 0 }];
  const smooth = toggleSmooth(corner, false, 1);
  assert.equal(mirrored(smooth[1]), true);
  assert.deepEqual(smooth[1].handleIn, [37.64, 30]);
  assert.deepEqual(smooth[1].handleOut, [82.36, 30]);
  assert.deepEqual(toggleSmooth(smooth, false, 1)[1], { x: 60, y: 30 });
});

test('removing an anchor keeps at least two, and a closed path with two anchors opens', () => {
  const triangle: PathPoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
  assert.deepEqual(removeAnchor(triangle, true, 2), { path: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false });
  assert.equal(removeAnchor(triangle.slice(0, 2), false, 0), undefined);
});

test('fitting the box to edited anchors keeps the path in place, rotated and flipped', () => {
  for (const turn of [{ rotation: 0, flipX: false, flipY: false }, { rotation: 30, flipX: false, flipY: false }, { rotation: -75, flipX: true, flipY: false }, { rotation: 120, flipX: false, flipY: true }]) {
    const box = { x: 40, y: 60, width: 100, height: 50, ...turn };
    // An anchor dragged out of the box, above and to the left.
    const edited: PathPoint[] = [{ x: -20, y: -10, handleOut: [-30, 40] }, { x: 100, y: 50 }, { x: 30, y: 20 }];
    const fit = fitPath(edited, box);
    assert.equal(fit.width, 120);
    assert.equal(fit.height, 60);
    assert.deepEqual(fit.path[0], { x: 0, y: 0, handleOut: [-10, 50] });
    const next = { ...box, x: box.x + fit.dx, y: box.y + fit.dy, width: fit.width, height: fit.height };
    for (let index = 0; index < edited.length; index++) {
      const before = world(edited[index], box);
      const after = world(fit.path[index], next);
      close(after.x, before.x);
      close(after.y, before.y);
    }
  }
});
