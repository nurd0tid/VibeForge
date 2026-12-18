const assert = require('node:assert/strict');
const test = require('node:test');
const { copyLayers, pasteLayers } = require('./design-clipboard.cjs');

const box = (more) => ({ kind: 'rectangle', name: 'Box', x: 10, y: 20, width: 30, height: 40, ...more });
const source = () => ({
  pages: [{ id: 'p', name: 'P', children: ['f', 'main', 'use'] }],
  nodes: {
    f: box({ kind: 'frame', children: ['r'] }), r: box({ fillStyle: 's', assetId: 'a'.repeat(64), bindings: { fill: 'v' } }),
    main: box({ kind: 'component', children: ['mc'] }), mc: box({}),
    use: box({ kind: 'instance', componentId: 'main', children: ['uc'] }), uc: box({ mainId: 'mc', overrides: ['fill'] }),
  },
  styles: { s: { name: 'S', value: { type: 'paint', fill: '#ff0000' } } },
  variables: { collections: { c: { name: 'C', modes: [{ id: 'm', name: 'M' }] } }, variables: { v: { name: 'V', collectionId: 'c' }, w: { name: 'W', collectionId: 'c' } } },
  assets: { ['a'.repeat(64)]: { mediaType: 'image/png' } },
});
const empty = () => ({ pages: [{ id: 'q', name: 'Q', children: [] }], nodes: {} });

test('a copy brings its content, styles, variables and images with new IDs', () => {
  const { document, ids } = pasteLayers(empty(), copyLayers(source(), ['f', 'r']), { pageId: 'q', positions: [{ x: 1, y: 2 }] });
  assert.equal(ids.length, 1);
  assert.notEqual(ids[0], 'f');
  const frame = document.nodes[ids[0]];
  assert.deepEqual([frame.x, frame.y], [1, 2]);
  const child = document.nodes[frame.children[0]];
  assert.equal(child.fillStyle, 's');
  assert.equal(child.bindings.fill, 'v');
  assert.deepEqual(Object.keys(document.variables.variables).sort(), ['v', 'w']);
  assert.ok(document.styles.s && document.assets['a'.repeat(64)]);
});

test('an instance follows its component in the same design and becomes layers elsewhere', () => {
  const copied = copyLayers(source(), ['use']);
  const same = pasteLayers(source(), copied, { pageId: 'p' });
  assert.equal(same.document.nodes[same.ids[0]].componentId, 'main');
  assert.equal(same.document.nodes[same.document.nodes[same.ids[0]].children[0]].mainId, 'mc');
  const other = pasteLayers(empty(), copied, { pageId: 'q' });
  const root = other.document.nodes[other.ids[0]];
  assert.equal(root.kind, 'frame');
  assert.ok(!root.componentId && !other.document.nodes[root.children[0]].mainId);
  assert.throws(() => copyLayers(source(), ['uc']), /with its instance/);
});

test('paste to replace takes the place of the layer it removes', () => {
  const { document, ids } = pasteLayers(source(), copyLayers(source(), ['r']), { pageId: 'p', index: 0, remove: ['f'] });
  assert.equal(document.pages[0].children[0], ids[0]);
  assert.ok(!document.nodes.f && !document.nodes.r);
  assert.deepEqual(document.pages[0].children.slice(1), ['main', 'use']);
});
