import assert from 'node:assert/strict';
import test from 'node:test';
import { heldDesign, sizingDesign } from './flutter-builder-design-sizing.fixture.ts';
import { convertFrame, type ConversionChoices } from './flutter-builder/from-design.ts';
import { generate } from './flutter-builder/dart.ts';
import { applyOperations, createDocument } from './flutter-builder/model.ts';

const convert = (nodes: ReturnType<typeof sizingDesign>, layout: ConversionChoices['layout']) => {
  let next = 0;
  const newId = () => `w${++next}`;
  const result = convertFrame({ nodes, frameId: nodes[0].id }, { route: '/screen', assets: new Map(), newId, choices: { layout } });
  const document = applyOperations(createDocument('Sizes', newId), result.operations);
  const entries = Object.entries(document.widgets);
  const id = (name: string) => entries.find(([, widget]) => widget.name === name)![0];
  const parentOf = (child: string) => entries.find(([, widget]) => widget.children.includes(child))![0];
  return { ...result, document, id, at: (name: string) => document.widgets[id(name)], parent: (name: string) => document.widgets[parentOf(id(name))], holder: (child: string) => document.widgets[parentOf(child)], parentOf };
};

test('a child that fills a frame sized by its content keeps its design size instead of failing in a scroll view', () => {
  const { document, at, parent, notes } = convert(sizingDesign(), 'responsive');
  assert.deepEqual([parent('Filler').type, parent('Filler').props.mainAxisSize, at('Filler').props.height], ['Column', 'min', 90]);
  assert.deepEqual([parent('Word').type, parent('Word').props.mainAxisSize, at('Word').props.width], ['Row', 'min', 102]);
  assert.ok(notes.some((note) => note === 'Card takes the size of its content, so Filler keeps the design height instead of filling it.'), notes.join('\n'));
  assert.ok(notes.some((note) => note === 'Chip takes the size of its content, so Word keeps the design width instead of filling it.'));
  assert.ok(!Object.values(document.widgets).some((widget) => /Export/.test(widget.name ?? '')), 'a slice is an export area, not a layer to draw');
  assert.doesNotThrow(() => generate(document));
});

test('corners that differ keep their own radii, equal ones one radius', () => {
  const { at } = convert(sizingDesign(), 'responsive');
  const { borderRadius, borderRadiusTopLeft, borderRadiusTopRight, borderRadiusBottomRight, borderRadiusBottomLeft } = at('Card').props;
  assert.deepEqual([borderRadius, borderRadiusTopLeft, borderRadiusTopRight, borderRadiusBottomRight, borderRadiusBottomLeft], [0, 24, 24, 4, 0]);
  assert.equal(at('Chip').props.borderRadius, 8);
});

test('text as wide as its words is not held to its design width', () => {
  const { at } = convert(sizingDesign(), 'responsive');
  assert.equal(at('TitleBox').props.width, null);
  assert.equal(at('LeftLabelBox').props.width, 72);
  assert.equal(at('RightValueBox').props.width, 84);
});

test('resize constraints decide which edges a free layer holds to, and the report names what Flutter cannot hold', () => {
  const fixed = convert(heldDesign(), 'fixed');
  const place = (name: string) => { const { left, right, top, bottom, width, height } = fixed.parent(name).props; return { left, right, top, bottom, width, height }; };
  assert.deepEqual(place('Corner'), { left: 10, right: null, top: 10, bottom: null, width: 250, height: 20 });
  assert.deepEqual(place('Far'), { left: null, right: 220, top: null, bottom: 20, width: 60, height: 30 });
  assert.deepEqual(place('Both'), { left: 30, right: 230, top: 40, bottom: 60, width: null, height: null });
  assert.equal(fixed.parent('Middle').type, 'Align');
  assert.ok(fixed.notes.some((note) => note.startsWith('Share: when Held is resized the design keeps its share of the width and its share of the height.')));
  assert.ok(fixed.notes.some((note) => note.startsWith('Off: when Held is resized the design keeps its distance to the middle and its distance to the middle of the height.')));
  const flowing = convert(heldDesign(), 'responsive');
  assert.ok(flowing.notes.some((note) => note.startsWith('Far, Both, Share, Off: held to the bottom')), flowing.notes.join('\n'));
});

test('a turned ellipse keeps its turn', () => {
  const [screen] = heldDesign();
  const oval = { ...screen, id: 'Oval', name: 'Oval', kind: 'ellipse' as const, parentId: screen.id, width: 80, height: 40, fill: '#ff0000', matrix: [0, 1, -1, 0, 120, 60] as typeof screen.matrix };
  const { at, notes } = convert([screen, oval], 'fixed');
  // A quarter turn swaps the sides of the drawn shape.
  assert.deepEqual([at('Oval').props.width, at('Oval').props.height], [40, 80]);
  assert.match(String(at('Oval').props.pathData), /^M20 80 /);
  assert.deepEqual(notes.filter((note) => note.startsWith('Oval')), []);
});
