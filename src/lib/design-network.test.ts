import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorsOf, branchPaths, connect, insertOnNetwork, nearestOnNetwork, removeFromNetwork, toggleOnNetwork, withAnchors, type Network } from './design-network.ts';

const line = (): Network => ({ path: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }], closed: false, branches: [] });
/** The segments as coordinates, whatever the numbering. */
const edges = (network: Network) => [network.closed ? [...network.path, network.path[0]] : network.path, ...branchPaths(network)]
  .flatMap((path) => path.slice(1).map((point, index) => `${path[index].x},${path[index].y}>${point.x},${point.y}`)).sort();
/** Down from the middle, then back to the right end. */
const joined = () => {
  const down = connect(line(), 1, { x: 50, y: 80 })!;
  return connect(down.network, down.anchor, 2)!.network;
};

test('network: a branch starts at an anchor, goes on from its end and joins another anchor', () => {
  const down = connect(line(), 1, { x: 50, y: 80 })!;
  assert.deepEqual([down.anchor, down.network.branches], [3, [{ from: 1, points: [{ x: 50, y: 80 }] }]]);
  const further = connect(down.network, 3, { x: 50, y: 120 })!;
  assert.deepEqual([further.anchor, further.network.branches.length, further.network.branches[0].points.length], [4, 1, 2]);
  assert.deepEqual(joined().branches, [{ from: 1, to: 2, points: [{ x: 50, y: 80 }] }]);
  assert.equal(connect(line(), 1, 1), undefined);
  const longer = connect(joined(), 2, { x: 150, y: 0 })!;
  assert.deepEqual([longer.network.path.length, longer.network.branches[0].from, longer.anchor], [4, 1, 3], 'the open path itself goes on from its end');
  assert.equal(connect(line(), 2, 0)!.network.closed, true);
});

test('network: inserting keeps every connection', () => {
  const network = joined();
  const near = nearestOnNetwork(network, { x: 25, y: 1 })!;
  assert.deepEqual([near.line, near.index], [-1, 0]);
  const onPath = insertOnNetwork(network, near);
  assert.deepEqual([onPath.inserted, onPath.network.branches[0].from, onPath.network.branches[0].to], [1, 2, 3]);
  const onBranch = insertOnNetwork(network, nearestOnNetwork(network, { x: 51, y: 40 })!);
  assert.equal(onBranch.inserted, 3);
  assert.deepEqual(anchorsOf(onBranch.network)[3], { x: 50, y: 40 });
  assert.deepEqual(edges(onBranch.network), ['0,0>50,0', '50,0>100,0', '50,0>50,40', '50,40>50,80', '50,80>100,0'].sort());
  const onJoin = insertOnNetwork(network, nearestOnNetwork(network, { x: 75, y: 41 })!);
  assert.equal(onJoin.inserted, 4);
  assert.equal(onJoin.network.branches[0].to, 2);
});

test('network: moving and smoothing an anchor leaves the others alone, and shared anchors move every segment', () => {
  const network = joined();
  const moved = withAnchors(network, anchorsOf(network).map((anchor, index) => index === 1 ? { x: 60, y: 10 } : anchor));
  assert.deepEqual(edges(moved), ['0,0>60,10', '60,10>100,0', '60,10>50,80', '50,80>100,0'].sort());
  const smooth = toggleOnNetwork(network, 3);
  assert.ok(smooth.branches[0].points[0].handleIn && smooth.branches[0].points[0].handleOut);
  assert.equal(toggleOnNetwork(smooth, 3).branches[0].points[0].handleIn, undefined);
});

test('network: removing an anchor takes the branches that started there and renumbers the rest', () => {
  const network = joined();
  assert.deepEqual(edges(removeFromNetwork(network, 3)!), ['0,0>50,0', '50,0>100,0', '50,0>100,0'].sort());
  assert.deepEqual(removeFromNetwork(network, 0)!.branches, [{ from: 0, to: 1, points: [{ x: 50, y: 80 }] }]);
  assert.deepEqual(removeFromNetwork(network, 2)!.branches, [{ from: 1, points: [{ x: 50, y: 80 }] }]);
  const twig = connect(network, 3, { x: 0, y: 80 })!.network;
  assert.equal(twig.branches.length, 2);
  assert.deepEqual(removeFromNetwork(twig, 1)!.branches, [], 'a branch of a removed branch goes too');
});

test('network: a curved branch keeps its own handles at the anchors it shares', () => {
  const curved: Network = { ...line(), branches: [{ from: 0, to: 2, points: [], fromHandle: [0, 40], toHandle: [0, 40] }] };
  assert.deepEqual(branchPaths(curved)[0], [{ x: 0, y: 0, handleOut: [0, 40] }, { x: 100, y: 0, handleIn: [100, 40] }]);
  const moved = withAnchors(curved, anchorsOf(curved).map((anchor, index) => index === 2 ? { x: 100, y: 10 } : anchor));
  assert.deepEqual(branchPaths(moved)[0][1], { x: 100, y: 10, handleIn: [100, 50] });
  const split = insertOnNetwork(curved, { line: 0, index: 0, t: 0.5 }).network.branches[0];
  assert.deepEqual([split.points.map(({ x, y }) => [x, y]), split.fromHandle, split.toHandle], [[[50, 30]], [0, 20], [0, 20]]);
  assert.deepEqual(removeFromNetwork(curved, 1)!.branches, [{ from: 0, to: 1, points: [], fromHandle: [0, 40], toHandle: [0, 40] }]);
  assert.deepEqual(removeFromNetwork({ ...curved, branches: [{ ...curved.branches[0], points: [{ x: 50, y: 30 }] }] }, 2)!.branches, [{ from: 0, points: [{ x: 50, y: 30 }], fromHandle: [0, 40] }]);
});
