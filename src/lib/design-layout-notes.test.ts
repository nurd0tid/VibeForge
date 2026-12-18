import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { DesignNode } from '../features/design/client.ts';
import { frameLayoutNotes } from './design-layout-notes.ts';
import { applyOperations, createDocument } from './flutter-builder/model.ts';
import { generate } from './flutter-builder/dart.ts';
import { convertFrame } from './flutter-builder/from-design.ts';

const { makeDesignWorkbench } = createRequire(import.meta.url)('../../desktop/design-workbench.cjs');

test('contradictory layout settings keep the design result, convert separately, and say what differs', async (t) => {
  const binary = path.resolve('crates/visual-core/target/release', process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
  if (!await fs.stat(binary).catch(() => null)) return t.skip('build the visual engine first');
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-layout-notes-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => binary);
  const call = async (fields: Record<string, unknown>) => { const result = await workbench.handle({ projectPath, ...fields }); assert.ok('data' in result, result.error); return result.data; };
  const made = await call({ action: 'create', name: 'Layouts' });
  const pageId = made.document.pages[0].id;
  const add = (id: string, parentId: string | null, kind: string, x: number, y: number, width: number, height: number) => ({ type: 'addNode', id, pageId, parentId, kind, name: id, x, y, width, height, fill: '#dddddd' });
  const set = (id: string, patch: Record<string, unknown>) => ({ type: 'updateNode', id, patch });
  const row = { direction: 'horizontal', gap: 10, padding: [0, 0, 0, 0], primaryAlign: 'start', counterAlign: 'start' };
  await call({ action: 'apply', id: made.id, revision: made.document.revision, operations: [
    add('Screen', null, 'frame', 0, 0, 400, 800),
    // Hugs its content, while one child fills it.
    add('Hug', 'Screen', 'frame', 20, 20, 200, 40), add('Filler', 'Hug', 'rectangle', 0, 0, 120, 40), set('Hug', { layout: row, horizontalSizing: 'hug' }), set('Filler', { horizontalSizing: 'fill' }),
    // 100 wide, with 160 of fixed content and a child that fills nothing.
    add('Tight', 'Screen', 'frame', 20, 120, 100, 40), add('One', 'Tight', 'rectangle', 0, 0, 70, 40), add('Two', 'Tight', 'rectangle', 0, 0, 70, 40), add('Rest', 'Tight', 'rectangle', 0, 0, 30, 40), set('Tight', { layout: row }), set('Rest', { horizontalSizing: 'fill' }),
    // Two equal shares, one of them limited to 50.
    add('Shares', 'Screen', 'frame', 20, 220, 210, 40), add('Limited', 'Shares', 'rectangle', 0, 0, 40, 40), add('Free', 'Shares', 'rectangle', 0, 0, 40, 40), set('Shares', { layout: row }), set('Limited', { horizontalSizing: 'fill', maxWidth: 50 }), set('Free', { horizontalSizing: 'fill' }),
    // Sits on the left, set to keep its distance to the right.
    add('Pinned', 'Screen', 'rectangle', 20, 320, 60, 40), set('Pinned', { constraints: { horizontal: 'max' } }),
    // Nothing contradictory.
    add('Plain', 'Screen', 'frame', 20, 420, 210, 40), add('Left', 'Plain', 'rectangle', 0, 0, 40, 40), add('Right', 'Plain', 'rectangle', 0, 0, 40, 40), set('Plain', { layout: row }), set('Right', { horizontalSizing: 'fill' }),
  ] });
  const design = await call({ action: 'open', id: made.id });
  const nodes: DesignNode[] = design.scene.nodes;
  const box = (id: string) => { const node = nodes.find((entry) => entry.id === id)!; return [node.x - 20, node.width]; };
  // The design's own calculation.
  assert.deepEqual([box('Hug')[1], box('Filler')[1]], [120, 120]);
  assert.deepEqual([box('One'), box('Two'), box('Rest')], [[0, 70], [80, 70], [160, 1]], 'content runs past its 100 wide frame');
  assert.deepEqual([box('Limited'), box('Free')], [[0, 50], [60, 100]], 'the limited share is not given to the other');

  const notes = frameLayoutNotes('Screen', nodes);
  const about = (name: string) => notes.filter((note) => note.name === name).map((note) => note.reason).join('\n');
  assert.deepEqual([...new Set(notes.map((note) => note.name))], ['Filler', 'Tight', 'Limited', 'Pinned'], 'only contradictory layers have notes');
  assert.match(about('Filler'), /Hug hugs its contents.*width \(120\).*Expanded/);
  assert.match(about('Tight'), /need 161 but there is room for 100.*61 past the right padding, with no space left for Rest.*Row reports an overflow/);
  assert.match(about('Limited'), /maximum width.*whole share/);
  assert.match(about('Pinned'), /keeps its distance to the right/);

  // The Flutter mapping is a document of its own, made of flexible widgets; the design stays as it was.
  const before = JSON.stringify(design.document);
  let next = 0;
  const result = convertFrame({ nodes, frameId: 'Screen' }, { route: '/layouts', assets: new Map(), newId: () => `w${++next}` });
  const builder = applyOperations(createDocument('Layouts', () => `d${++next}`), result.operations);
  const widgets = Object.values(builder.widgets);
  const parentOf = (name: string) => { const id = Object.keys(builder.widgets).find((key) => builder.widgets[key].name === name)!; return widgets.find((widget) => widget.children.includes(id))!; };
  assert.deepEqual(['Filler', 'Rest', 'Limited', 'Free'].map((name) => parentOf(name).type), ['Row', 'Expanded', 'Expanded', 'Expanded'], 'a frame that hugs its content has no space to share, so Filler keeps its design width');
  assert.ok(!widgets.some((widget) => ['Rest', 'Limited', 'Free'].includes(widget.name ?? '') && widget.props.width), 'a share is not written down as a fixed width');
  assert.match(JSON.stringify(generate(builder)), /Expanded\(/);
  assert.equal(JSON.stringify((await call({ action: 'open', id: made.id })).document), before);
});
