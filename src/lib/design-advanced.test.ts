import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode } from '../features/design/client';
import { addCollection, addMode, addVariable, applyVariables, bindableProperties, fits, modesFor, removeMode, removeVariable, resolve, setValue, type VariableSet } from './design-variables.ts';
import { easeAt, easingCurve, instanceOf, reactionFor, runActions, smartAnimate, start, swapInstances, transitionFrames } from './design-prototype.ts';
import { cssFor, flutterFor, measure, tokensFor } from './design-handoff.ts';

const node = (fields: Partial<DesignNode> & Pick<DesignNode, 'id'>): DesignNode => ({
  pageId: 'p', kind: 'rectangle', name: fields.id, x: 0, y: 0, width: 10, height: 10, visible: true, locked: false, opacity: 1, rotation: 0,
  flipX: false, flipY: false, cornerRadius: 0, clipsContent: false, strokeWidth: 0, endArrow: false, closed: false, strokeAlign: 'center',
  matrix: [1, 0, 0, 1, fields.x ?? 0, fields.y ?? 0], alpha: 1, interactive: true, ...fields,
} as DesignNode);

function themed(): VariableSet {
  let set: VariableSet = { collections: {}, variables: {} };
  set = addCollection(set, 'theme', 'Theme', 'light');
  set = addMode(set, 'theme', 'dark', 'Dark');
  set = addVariable(set, 'bg', 'theme', 'color', 'surface');
  set = setValue(set, 'bg', 'light', '#ffffff');
  set = setValue(set, 'bg', 'dark', '#000000');
  set = addVariable(set, 'alias', 'theme', 'color', 'card');
  set = setValue(set, 'alias', 'light', { alias: 'bg' });
  set = setValue(set, 'alias', 'dark', { alias: 'bg' });
  return set;
}

test('variables resolve by mode, through aliases, and modes copy values', () => {
  const set = themed();
  assert.equal(resolve(set, 'alias', {}), '#ffffff');
  assert.equal(resolve(set, 'alias', { theme: 'dark' }), '#000000');
  const third = addMode(set, 'theme', 'dim', 'Dim');
  assert.equal(third.variables.bg.values.dim, '#ffffff', 'a new mode starts from the first mode');
  assert.equal(removeMode(third, 'theme', 'dim').variables.bg.values.dim, undefined);
  assert.equal(removeMode(addCollection(set, 'one', 'One', 'm'), 'one', 'm').collections.one.modes.length, 1, 'the last mode stays');
  const removed = removeVariable(set, 'bg');
  assert.equal(removed.variables.alias.values.light, '#ffffff', 'aliases to a removed variable keep its value');
});

test('bindings respect kinds, scopes and layer kinds', () => {
  const set = themed();
  assert.ok(fits(set.variables.bg, 'fill'));
  assert.ok(!fits(set.variables.bg, 'width'));
  assert.ok(!fits({ ...set.variables.bg, scopes: ['stroke'] }, 'fill'));
  assert.ok(bindableProperties({ kind: 'text' }).includes('text'));
  assert.ok(!bindableProperties({ kind: 'rectangle' }).includes('text'));
  assert.ok(!bindableProperties({ kind: 'frame' }).includes('gap'));
  assert.ok(bindableProperties({ kind: 'frame', layout: { direction: 'vertical', gap: 0, padding: [0, 0, 0, 0], primaryAlign: 'start', counterAlign: 'start' } }).includes('gap'));
});

test('presenting with changed variables repaints bound layers and hides children', () => {
  let set = themed();
  set = addVariable(set, 'show', 'theme', 'boolean', 'show');
  const nodes = [
    node({ id: 'frame', kind: 'frame', bindings: { fill: 'bg' }, variableModes: { theme: 'dark' } }),
    node({ id: 'group', kind: 'group', parentId: 'frame', bindings: { visible: 'show' } }),
    node({ id: 'leaf', parentId: 'group' }),
  ];
  const byId = new Map(nodes.map((item) => [item.id, item]));
  assert.deepEqual(modesFor(byId, 'leaf', { theme: 'light' }), { theme: 'dark' });
  const changed = applyVariables(nodes, set, {}, { show: false, bg: '#123456' });
  assert.equal(changed[0].fill, '#123456');
  assert.equal(changed[1].visible, false);
  assert.equal(changed[2].alpha, 0);
  assert.equal(applyVariables(nodes, set, {}, {}), nodes);
});

test('prototype actions navigate, go back, open overlays and branch on variables', () => {
  const nodes = [
    node({ id: 'home', kind: 'frame' }),
    node({ id: 'button', parentId: 'home', reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'navigate', destination: 'detail', transition: { kind: 'push', duration: 300, easing: 'easeOut', direction: 'left' } }] }] }),
    node({ id: 'label', kind: 'text', parentId: 'button' }),
  ];
  const hit = reactionFor(nodes, 'label', 'click');
  assert.equal(hit?.node.id, 'button', 'the interaction of the nearest ancestor runs');
  assert.equal(reactionFor(nodes, 'label', 'hover'), undefined);
  const screens = new Set(['home', 'detail', 'sheet']);
  const valueOf = (id: string, values: Record<string, unknown>) => values[id] as never ?? (id === 'flag' ? false : undefined);
  let { state, effects } = runActions(start('home'), hit!.reaction.actions, valueOf, (id) => screens.has(id));
  assert.deepEqual(state.history, ['home', 'detail']);
  assert.equal(effects[0].kind, 'show');
  ({ state, effects } = runActions(state, [{ type: 'openOverlay', destination: 'sheet' }], valueOf, (id) => screens.has(id)));
  assert.equal(state.overlays.length, 1);
  ({ state } = runActions(state, [{ type: 'back' }], valueOf, (id) => screens.has(id)));
  assert.equal(state.overlays.length, 0, 'back closes the overlay first');
  ({ state, effects } = runActions(state, [{ type: 'back' }], valueOf, (id) => screens.has(id)));
  assert.deepEqual(state.history, ['home']);
  assert.equal(effects[0].kind === 'show' && effects[0].back, true);
  ({ state, effects } = runActions(state, [
    { type: 'setVariable', variableId: 'flag', value: true },
    { type: 'conditional', variableId: 'flag', equals: true, then: [{ type: 'openUrl', url: 'https://example.com' }], otherwise: [{ type: 'back' }] },
  ], valueOf, (id) => screens.has(id)));
  assert.deepEqual(effects, [{ kind: 'url', url: 'https://example.com' }]);
  assert.equal(state.variables.flag, true);
});

test('transitions and easings map to animations', () => {
  const push = transitionFrames({ kind: 'push', duration: 300, easing: 'linear', direction: 'left' });
  assert.equal(push.incoming[0].transform, 'translate(100%, 0%)');
  assert.equal(push.outgoing?.[1].transform, 'translate(-100%, 0%)');
  assert.equal(transitionFrames({ kind: 'push', duration: 300, easing: 'linear', direction: 'left' }, true).incoming[0].transform, 'translate(-100%, 0%)');
  assert.deepEqual(transitionFrames({ kind: 'instant', duration: 0, easing: 'linear' }).incoming, []);
  assert.equal(easingCurve('easeInOut'), 'cubic-bezier(0.42, 0, 0.58, 1)');
  assert.equal(easeAt('linear', 0.25).toFixed(3), '0.250');
  assert.ok(easeAt('easeOut', 0.5) > 0.5 && easeAt('easeIn', 0.5) < 0.5);
  assert.equal(easeAt('easeInOut', 1), 1);
  assert.ok(easeAt('easeOutBack', 0.7) > 1, 'back easings overshoot');
});

test('smart animate tweens layers matched by name; new layers fade in and missing ones fade out', () => {
  const from = [
    node({ id: 'a', kind: 'frame', width: 100, height: 100 }),
    node({ id: 'a-card', parentId: 'a', name: 'Card', x: 0, y: 0, width: 20, height: 20, fill: '#000000', cornerRadius: 0 }),
    node({ id: 'a-old', parentId: 'a', name: 'Old', x: 50, y: 50 }),
  ];
  const to = [
    node({ id: 'b', kind: 'frame', x: 500, width: 100, height: 100 }),
    node({ id: 'b-card', parentId: 'b', name: 'Card', x: 540, y: 40, width: 60, height: 40, fill: '#ffffff', cornerRadius: 8 }),
    node({ id: 'b-new', parentId: 'b', name: 'New', x: 510, y: 10 }),
  ];
  const half = smartAnimate(from, 'a', to, 'b', 0.5);
  const card = half.find((item) => item.id === 'b-card')!;
  // The card starts at the same place in its screen (500, 0) and moves halfway to (540, 40).
  assert.deepEqual(card.matrix.slice(4), [520, 20]);
  assert.deepEqual([card.width, card.height, card.cornerRadius, card.fill], [40, 30, 4, '#808080']);
  assert.equal(half.find((item) => item.id === 'b-new')!.alpha, 0.5);
  const leaving = half.find((item) => item.id === 'leaving::a-old')!;
  assert.deepEqual([leaving.parentId, leaving.alpha, leaving.matrix[4]], ['b', 0.5, 550]);
  const done = smartAnimate(from, 'a', to, 'b', 1);
  assert.deepEqual(done.find((item) => item.id === 'b-card')!.matrix, to[1].matrix);
});

test('change to swaps an instance for another variant in place, with that variant\'s interactions', () => {
  const nodes = [
    node({ id: 'set', kind: 'componentSet', x: 0, y: 0, width: 300, height: 100 }),
    node({ id: 'off', kind: 'component', parentId: 'set', x: 0, y: 0, width: 40, height: 20, fill: '#cccccc',
      reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'changeTo', destination: 'on' }] }] }),
    node({ id: 'off-knob', parentId: 'off', name: 'Knob', x: 2, y: 2, width: 16, height: 16 }),
    node({ id: 'on', kind: 'component', parentId: 'set', x: 100, y: 0, width: 40, height: 20, fill: '#00ff00',
      reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'changeTo', destination: 'off' }] }] }),
    node({ id: 'on-knob', parentId: 'on', name: 'Knob', x: 122, y: 2, width: 16, height: 16 }),
    node({ id: 'screen', kind: 'frame', x: 500, y: 0, width: 200, height: 200 }),
    node({ id: 'toggle', kind: 'instance', parentId: 'screen', componentId: 'off', x: 550, y: 50, width: 40, height: 20, fill: '#cccccc',
      reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'changeTo', destination: 'on' }] }] }),
    node({ id: 'toggle-knob', parentId: 'toggle', mainId: 'off-knob', name: 'Knob', x: 552, y: 52, width: 16, height: 16 }),
    node({ id: 'sibling', kind: 'instance', parentId: 'screen', componentId: 'off', x: 550, y: 120, width: 40, height: 20, fill: '#cccccc' }),
    node({ id: 'sibling-knob', parentId: 'sibling', mainId: 'off-knob', name: 'Knob', x: 552, y: 122, width: 16, height: 16 }),
  ];
  assert.equal(instanceOf(nodes, 'toggle-knob'), 'toggle');
  const found = reactionFor(nodes, 'toggle-knob', 'click')!;
  const { state, effects } = runActions(start('screen'), found.reaction.actions, () => undefined, () => true, instanceOf(nodes, found.node.id));
  assert.deepEqual(state.swaps, { toggle: 'on' });
  assert.deepEqual(effects, [{ kind: 'change', id: 'toggle', transition: undefined }]);
  const swapped = swapInstances(nodes, state.swaps);
  const toggle = swapped.find((item) => item.id === 'toggle')!;
  assert.deepEqual([toggle.componentId, toggle.fill, toggle.parentId, toggle.matrix[4]], ['on', '#00ff00', 'screen', 550]);
  const knob = swapped.find((item) => item.id === 'toggle::on-knob')!;
  assert.deepEqual([knob.parentId, knob.matrix[4], knob.matrix[5]], ['toggle', 572, 52]);
  assert.equal(swapped.some((item) => item.id === 'toggle-knob'), false, 'the old variant\'s layers make way');
  // A sibling instance of the same variant is independent: it keeps its own variant and layers.
  const sibling = swapped.find((item) => item.id === 'sibling')!;
  assert.deepEqual([sibling.componentId, sibling.fill], ['off', '#cccccc']);
  assert.ok(swapped.some((item) => item.id === 'sibling-knob'));
  // Restarting the presentation starts without swaps, so every instance shows its saved variant again.
  assert.equal(start('screen').swaps, undefined);
  assert.equal(swapInstances(nodes, start('screen').swaps).find((item) => item.id === 'toggle')!.componentId, 'off');
  assert.ok(swapped.indexOf(toggle) > swapped.findIndex((item) => item.id === 'screen'));
  // Clicking again runs the swapped variant's interaction, back to off.
  const again = reactionFor(swapped, 'toggle::on-knob', 'click')!;
  assert.deepEqual(runActions(state, again.reaction.actions, () => undefined, () => true, instanceOf(swapped, again.node.id)).state.swaps, { toggle: 'off' });
  // Smart animate between the two states moves the knob by its matching name.
  const tween = smartAnimate(nodes, 'screen', swapped, 'screen', 0.5);
  assert.equal(tween.find((item) => item.id === 'toggle::on-knob')!.matrix[4], 562);
});

test('handoff snippets, tokens and measurements', () => {
  const set = themed();
  const card = node({ id: 'card', kind: 'frame', width: 120, height: 80, fill: '#ffffff', cornerRadius: 8, bindings: { fill: 'bg' },
    shadows: [{ x: 0, y: 4, blur: 8, color: '#00000040' }], layout: { direction: 'horizontal', gap: 12, padding: [4, 8, 4, 8], primaryAlign: 'center', counterAlign: 'center' } });
  const css = cssFor(card, set);
  assert.match(css, /background: var\(--surface, #ffffff\);/);
  assert.match(css, /box-shadow: 0px 4px 8px 0px rgba\(0, 0, 0, 0.25\);/);
  assert.match(css, /justify-content: center;/);
  const dart = flutterFor(card, set);
  assert.match(dart, /color: surface \/\* Color\(0xFFFFFFFF\) \*\//);
  assert.match(dart, /BorderRadius.circular\(8\)/);
  assert.match(dart, /Row\(/);
  assert.match(flutterFor(node({ id: 't', kind: 'text', text: "It's", fontSize: 14, fill: '#ff000080' })), /'It\\'s'[\s\S]*Color\(0x80FF0000\)/);
  assert.deepEqual(tokensFor(card, set), [{ property: 'fill', name: 'surface', value: '#ffffff', collection: 'Theme' }]);
  const apart = measure(node({ id: 'a', width: 10, height: 10 }), node({ id: 'b', x: 30, y: 0, width: 10, height: 10 }));
  assert.deepEqual(apart.map((entry) => [entry.axis, entry.distance]), [['x', 20]]);
  const inside = measure(node({ id: 'a', x: 10, y: 20, width: 10, height: 10 }), node({ id: 'f', width: 100, height: 100 }));
  assert.deepEqual(inside.map((entry) => entry.distance), [10, 80, 20, 70]);
});
