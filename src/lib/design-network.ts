// Vector networks: a path plus branches that start at one of its anchors and may end at another. Anchors are
// numbered through the path first, then through each branch's points, as the visual engine numbers them.
import { insertPoint, nearestOnPath, removeAnchor, toggleSmooth, type PathPoint } from './design-path.ts';

type Point = { x: number; y: number };
/** `fromHandle` and `toHandle` curve the branch at the anchors it shares, as offsets from them, so they follow when those move. */
export type Branch = { from: number; to?: number; points: PathPoint[]; fromHandle?: [number, number]; toHandle?: [number, number] };
export type Network = { path: PathPoint[]; closed: boolean; branches: Branch[] };

export const networkOf = (node: { path?: PathPoint[]; closed: boolean; branches?: (Omit<Branch, 'points'> & { points?: PathPoint[] })[] }): Network =>
  ({ path: node.path ?? [], closed: node.closed, branches: (node.branches ?? []).map((branch) => ({ ...branch, points: branch.points ?? [] })) });

/** Every anchor once, in number order. */
export const anchorsOf = (network: Network): PathPoint[] => [...network.path, ...network.branches.flatMap((branch) => branch.points)];

/** The same network with its anchors replaced, one for one. */
export function withAnchors(network: Network, anchors: PathPoint[]): Network {
  let at = network.path.length;
  return { ...network, path: anchors.slice(0, at), branches: network.branches.map((branch) => ({ ...branch, points: anchors.slice(at, at += branch.points.length) })) };
}

/** Each branch as an open path with the anchors it shares. Their own handles belong to the path they are part of; the branch brings its own. */
export function branchPaths(network: Network): PathPoint[][] {
  const anchors = anchorsOf(network);
  const shared = (index: number | undefined, which: 'handleIn' | 'handleOut', handle?: [number, number]): PathPoint[] => {
    const anchor = index === undefined ? undefined : anchors[index];
    return anchor ? [{ x: anchor.x, y: anchor.y, ...(handle ? { [which]: [anchor.x + handle[0], anchor.y + handle[1]] } : {}) }] : [];
  };
  return network.branches.map((branch) => [...shared(branch.from, 'handleOut', branch.fromHandle), ...branch.points, ...shared(branch.to, 'handleIn', branch.toHandle)]);
}

/** The nearest place on the network: on the path (`line` -1) or on a branch. */
export function nearestOnNetwork(network: Network, target: Point) {
  let best: { line: number; index: number; t: number; distance: number } | undefined;
  [network.path, ...branchPaths(network)].forEach((path, at) => {
    const found = nearestOnPath(path, at === 0 && network.closed, target);
    if (found && (!best || found.distance < best.distance)) best = { line: at - 1, index: found.index, t: found.t, distance: found.distance };
  });
  return best;
}

const firstOf = (network: Network, line: number) => network.path.length + network.branches.slice(0, line).reduce((sum, branch) => sum + branch.points.length, 0);
/** Move every anchor number at or after `at` by `by`. */
const shifted = (network: Network, at: number, by: number): Network => {
  const move = (index: number) => index >= at ? index + by : index;
  return { ...network, branches: network.branches.map((branch) => ({ ...branch, from: move(branch.from), ...(branch.to === undefined ? {} : { to: move(branch.to) }) })) };
};

/** Add an anchor on a segment without changing its shape. */
export function insertOnNetwork(network: Network, near: { line: number; index: number; t: number }): { network: Network; inserted: number } {
  if (near.line < 0) {
    const { path, inserted } = insertPoint(network.path, near.index, near.t);
    return { network: { ...shifted(network, inserted, 1), path }, inserted };
  }
  const path = branchPaths(network)[near.line];
  const result = insertPoint(path, near.index, near.t);
  const inserted = firstOf(network, near.line) + result.inserted - 1;
  const next = shifted(network, inserted, 1);
  const ends = network.branches[near.line].to === undefined ? undefined : -1;
  // Splitting the first or last segment shortens the handle at the shared anchor there.
  const offset = (point: PathPoint, handle?: [number, number]): [number, number] | undefined => handle && [handle[0] - point.x, handle[1] - point.y];
  const [first, last] = [result.path[0], result.path.at(-1)!];
  const fromHandle = offset(first, first.handleOut);
  const toHandle = ends === undefined ? undefined : offset(last, last.handleIn);
  return { network: { ...next, branches: next.branches.map((branch, at) => at === near.line
    ? { from: branch.from, ...(branch.to === undefined ? {} : { to: branch.to }), points: result.path.slice(1, ends), ...(fromHandle ? { fromHandle } : {}), ...(toHandle ? { toHandle } : {}) } : branch) }, inserted };
}

/** Draw one segment from an anchor to a new point, or to another anchor. Returns the anchor it ends at. */
export function connect(network: Network, from: number, to: Point | number): { network: Network; anchor: number } | undefined {
  if (to === from) return undefined;
  const last = network.path.length - 1;
  // An open path goes on from its last anchor, and closes at its first.
  if (from === last && !network.closed) {
    if (typeof to !== 'number') return { network: { ...shifted(network, last + 1, 1), path: [...network.path, { x: to.x, y: to.y }] }, anchor: last + 1 };
    if (to === 0 && last >= 2) return { network: { ...network, closed: true }, anchor: 0 };
  }
  const open = network.branches.findIndex((branch, line) => branch.to === undefined && branch.points.length > 0 && from === firstOf(network, line) + branch.points.length - 1);
  if (open >= 0) {
    if (typeof to === 'number') return { network: { ...network, branches: network.branches.map((branch, line) => line === open ? { ...branch, to } : branch) }, anchor: to };
    const next = shifted(network, from + 1, 1);
    return { network: { ...next, branches: next.branches.map((branch, line) => line === open ? { ...branch, points: [...branch.points, { x: to.x, y: to.y }] } : branch) }, anchor: from + 1 };
  }
  if (typeof to === 'number') return { network: { ...network, branches: [...network.branches, { from, to, points: [] }] }, anchor: to };
  return { network: { ...network, branches: [...network.branches, { from, points: [{ x: to.x, y: to.y }] }] }, anchor: anchorsOf(network).length };
}

/** Remove an anchor: its path or branch closes the gap, and branches that met there end before it or go with it. */
export function removeFromNetwork(network: Network, anchor: number): Network | undefined {
  let { path, closed } = network;
  if (anchor < path.length) {
    const result = removeAnchor(path, closed, anchor);
    if (!result) return undefined;
    ({ path, closed } = result);
  }
  // Work with one stable key per anchor, so numbers can be given out again at the end.
  const line = network.branches.map((branch, at) => ({ ...branch, points: branch.points.map((point, index) => ({ key: firstOf(network, at) + index, point })) }));
  const gone = new Set([anchor]);
  let kept = line.map((branch) => ({ ...branch, points: branch.points.filter((entry) => entry.key !== anchor) }));
  for (let before = -1; before !== kept.length;) {
    before = kept.length;
    kept = kept.flatMap((branch) => {
      const to = branch.to !== undefined && gone.has(branch.to) ? undefined : branch.to;
      if (gone.has(branch.from) || (!branch.points.length && (to === undefined || to === branch.from))) { for (const entry of branch.points) gone.add(entry.key); return []; }
      return [{ ...branch, to }];
    });
  }
  const numbers = new Map<number, number>();
  network.path.forEach((_, key) => { if (key !== anchor) numbers.set(key, numbers.size); });
  for (const branch of kept) for (const entry of branch.points) numbers.set(entry.key, numbers.size);
  return { path, closed, branches: kept.map((branch) => ({ from: numbers.get(branch.from)!, ...(branch.to === undefined ? {} : { to: numbers.get(branch.to)! }), points: branch.points.map((entry) => entry.point),
    ...(branch.fromHandle ? { fromHandle: branch.fromHandle } : {}), ...(branch.toHandle && branch.to !== undefined ? { toHandle: branch.toHandle } : {}) })) };
}

/** Switch an anchor between corner and smooth, along the path or branch it is part of. */
export function toggleOnNetwork(network: Network, anchor: number): Network {
  if (anchor < network.path.length) return { ...network, path: toggleSmooth(network.path, network.closed, anchor) };
  const line = network.branches.findIndex((branch, at) => anchor < firstOf(network, at) + branch.points.length);
  const path = toggleSmooth(branchPaths(network)[line], false, anchor - firstOf(network, line) + 1);
  return { ...network, branches: network.branches.map((branch, at) => at === line ? { ...branch, points: path.slice(1, 1 + branch.points.length) } : branch) };
}
