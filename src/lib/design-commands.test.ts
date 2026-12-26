import assert from 'node:assert/strict';
import test from 'node:test';
import { commandForKey, planCommand, planMoveToPage, shortcutLabel, toolForKey, type CommandNode } from './design-commands.ts';

const key = (key: string, modifiers: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; code: string }> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...modifiers });

const base = { kind: 'rectangle', visible: true, locked: false, flipX: false, flipY: false };
const nodes: CommandNode[] = [
  { ...base, id: 'frame', pageId: 'p', kind: 'frame', name: 'Frame', x: 100, y: 100 },
  { ...base, id: 'a', pageId: 'p', parentId: 'frame', name: 'A', x: 110, y: 120 },
  { ...base, id: 'b', pageId: 'p', parentId: 'frame', name: 'B', x: 130, y: 140 },
  { ...base, id: 'c', pageId: 'p', parentId: 'frame', name: 'C', x: 150, y: 160 },
  { ...base, id: 'top', pageId: 'p', name: 'Top', x: 0, y: 0 },
];

test('platform primary modifier selects editing commands', () => {
  assert.deepEqual(commandForKey(key('z', { metaKey: true }), true), { command: 'undo' });
  assert.deepEqual(commandForKey(key('Z', { metaKey: true, shiftKey: true }), true), { command: 'redo' });
  assert.equal(commandForKey(key('z', { ctrlKey: true }), true), undefined);
  assert.deepEqual(commandForKey(key('y', { ctrlKey: true }), false), { command: 'redo' });
  assert.deepEqual(commandForKey(key('d', { ctrlKey: true }), false), { command: 'duplicate' });
  assert.deepEqual(commandForKey(key('}', { metaKey: true, altKey: true, code: 'BracketRight' }), true), { command: 'bringToFront' });
  assert.deepEqual(commandForKey(key('[', { metaKey: true }), true), { command: 'sendBackward' });
  assert.deepEqual(commandForKey(key('H', { metaKey: true, shiftKey: true }), true), { command: 'toggleVisible' });
  assert.deepEqual(commandForKey(key('ArrowLeft', { shiftKey: true }), true), { command: 'nudgeLeft', amount: 10 });
  assert.deepEqual(commandForKey(key('Enter', { shiftKey: true }), true), { command: 'selectParent' });
  assert.equal(commandForKey(key('h'), true), undefined);
  assert.equal(toolForKey(key('r')), 'rectangle');
  assert.equal(toolForKey(key('r', { metaKey: true })), undefined);
  assert.equal(toolForKey(key('l')), 'line');
  assert.equal(toolForKey(key('p')), 'pen');
  assert.equal(toolForKey(key('L', { shiftKey: true })), 'arrow');
  assert.equal(toolForKey(key('S', { shiftKey: true })), 'section');
  assert.equal(toolForKey(key('R', { shiftKey: true })), undefined);
});

test('stacking commands move a layer within its own sibling list', () => {
  assert.deepEqual(planCommand('bringForward', nodes, 'a')?.operations, [{ type: 'moveNode', id: 'a', pageId: 'p', parentId: 'frame', index: 1 }]);
  assert.deepEqual(planCommand('bringToFront', nodes, 'a')?.operations?.[0], { type: 'moveNode', id: 'a', pageId: 'p', parentId: 'frame', index: 2 });
  assert.deepEqual(planCommand('sendToBack', nodes, 'c')?.operations?.[0], { type: 'moveNode', id: 'c', pageId: 'p', parentId: 'frame', index: 0 });
  assert.equal(planCommand('sendBackward', nodes, 'a'), undefined);
  assert.equal(planCommand('bringForward', nodes, 'top'), undefined);
});

test('nudge writes parent-relative geometry and locked layers refuse manipulation', () => {
  assert.deepEqual(planCommand('nudgeRight', nodes, 'b', { amount: 10 })?.operations, [{ type: 'updateNode', id: 'b', patch: { x: 40 } }]);
  const locked = nodes.map((node) => node.id === 'b' ? { ...node, locked: true } : node);
  assert.equal(planCommand('nudgeRight', locked, 'b'), undefined);
  assert.equal(planCommand('delete', locked, 'b'), undefined);
  assert.deepEqual(planCommand('toggleLocked', locked, 'b')?.operations, [{ type: 'updateNode', id: 'b', patch: { locked: false } }]);
});

test('hierarchy navigation, delete, duplicate and page moves plan selection', () => {
  assert.deepEqual(planCommand('selectParent', nodes, 'a'), { select: 'frame' });
  assert.deepEqual(planCommand('selectChild', nodes, 'frame'), { select: 'a' });
  assert.deepEqual(planCommand('deselect', nodes, 'a'), { select: 'frame' });
  assert.deepEqual(planCommand('deselect', nodes, 'frame'), { select: null });
  assert.deepEqual(planCommand('delete', nodes, 'a'), { operations: [{ type: 'removeNode', id: 'a' }], select: 'frame' });
  assert.equal(planCommand('duplicate', nodes, 'a'), undefined);
  assert.equal(planCommand('duplicate', nodes, 'a', { newId: 'n' })?.select, 'n');
  assert.deepEqual(planMoveToPage(nodes, 'b', 'q')?.operations, [
    { type: 'moveNode', id: 'b', pageId: 'q', parentId: null },
    { type: 'updateNode', id: 'b', patch: { x: 130, y: 140 } },
  ]);
  assert.equal(planMoveToPage(nodes, 'b', 'p'), undefined);
});

test('component and auto layout shortcuts and plans', async () => {
  const { commandForKey: key, planCommand: plan } = await import('./design-commands.ts');
  const base = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.deepEqual(key({ ...base, key: '˚', code: 'KeyK', metaKey: true, altKey: true }, true), { command: 'createComponent' });
  assert.deepEqual(key({ ...base, key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }, false), { command: 'detachInstance' });
  assert.deepEqual(key({ ...base, key: 'A', shiftKey: true }, true), { command: 'addAutoLayout' });
  assert.deepEqual(key({ ...base, key: 'Å', code: 'KeyA', shiftKey: true, altKey: true }, true), { command: 'removeAutoLayout' });
  const frame = { id: 'f', pageId: 'p', kind: 'frame', name: 'F', x: 0, y: 0, visible: true, locked: false, flipX: false, flipY: false };
  assert.deepEqual(plan('createComponent', [frame], 'f')?.operations, [{ type: 'createComponent', id: 'f' }]);
  const inner = { ...frame, id: 'i', kind: 'text', mainId: 'title', parentId: 'f' };
  assert.equal(plan('delete', [frame, inner], 'i'), undefined);
  assert.equal(plan('duplicate', [frame, inner], 'i', { newId: 'n' }), undefined);
  assert.deepEqual(plan('resetOverrides', [frame, inner], 'i')?.operations, [{ type: 'resetOverrides', id: 'i' }]);
  assert.deepEqual(plan('removeAutoLayout', [{ ...frame, layout: {} }], 'f')?.operations?.[0], { type: 'updateNode', id: 'f', patch: { layout: null, horizontalSizing: 'fixed', verticalSizing: 'fixed' } });
});

test('Cmd+Option+C and Cmd+Option+V copy and paste layer properties', () => {
  const press = (code: string, mac: boolean) => ({ key: 'ç', code, metaKey: mac, ctrlKey: !mac, shiftKey: false, altKey: true });
  assert.deepEqual(commandForKey(press('KeyC', true), true), { command: 'copyProperties' });
  assert.deepEqual(commandForKey(press('KeyV', false), false), { command: 'pasteProperties' });
  assert.equal(shortcutLabel('pasteProperties', true), '⌥⌘V');
});

test('shape commands follow the reference shortcuts', () => {
  assert.equal(commandForKey(key('e', { metaKey: true }), true)?.command, 'flatten');
  assert.equal(commandForKey(key('ø', { metaKey: true, altKey: true, code: 'KeyO' }), true)?.command, 'outlineStroke');
  assert.equal(commandForKey(key('m', { metaKey: true, ctrlKey: true }), true)?.command, 'useAsMask');
  assert.equal(commandForKey(key('m', { ctrlKey: true, altKey: true }), false)?.command, 'useAsMask');
  assert.equal(commandForKey(key('U', { altKey: true, shiftKey: true, code: 'KeyU' }), true)?.command, 'union');
  assert.equal(commandForKey(key('S', { altKey: true, shiftKey: true, code: 'KeyS' }), true)?.command, 'subtract');
  assert.equal(commandForKey(key('I', { altKey: true, shiftKey: true, code: 'KeyI' }), true)?.command, 'intersect');
  assert.equal(commandForKey(key('E', { altKey: true, shiftKey: true, code: 'KeyE' }), true)?.command, 'exclude');
  assert.equal(shortcutLabel('flatten', false), 'Ctrl+E');
});

test('quick actions list only the commands the selection and history allow', async () => {
  const { availableCommands } = await import('./design-commands.ts');
  const none = availableCommands([], { canUndo: false, canRedo: false });
  assert.deepEqual(none.sort(), ['paste', 'placeImage', 'selectAll', 'selectInverse', 'toggleDevMode', 'toggleLayoutGrids', 'toggleOutlineMode']);
  const rect = { kind: 'rectangle', parentId: null, layout: undefined };
  const one = availableCommands([rect], { canUndo: true, canRedo: false });
  assert.ok(one.includes('undo') && !one.includes('redo'));
  assert.ok(one.includes('delete') && one.includes('createComponent') && one.includes('outlineStroke'));
  assert.ok(!one.includes('ungroup') && !one.includes('union') && !one.includes('alignLeft') && !one.includes('detachInstance') && !one.includes('selectParent'));
  const two = availableCommands([rect, { kind: 'instance', parentId: 'f', layout: undefined }], { canUndo: false, canRedo: false });
  assert.ok(two.includes('union') && two.includes('alignLeft') && two.includes('detachInstance') && two.includes('selectParent'));
  assert.ok(!two.includes('distributeHorizontal') && !two.includes('combineAsVariants'));
  const components = availableCommands([{ kind: 'component', parentId: null, layout: {} }, { kind: 'component', parentId: null, layout: undefined }], { canUndo: false, canRedo: false });
  assert.ok(components.includes('combineAsVariants') && components.includes('removeAutoLayout'));
});
