const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { makeDesignWorkbench } = require('../desktop/design-workbench.cjs');

const binary = process.argv[2];
if (!binary) throw new Error('Usage: node scripts/desktop-design-smoke.cjs <visual engine binary>');
const workbench = makeDesignWorkbench(() => path.resolve(binary));

async function run() {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-smoke-'));
  const request = (fields) => workbench.handle({ projectPath, ...fields });
  async function success(fields) {
    const result = await request(fields);
    assert.ok('data' in result, result.error);
    return result.data;
  }
  try {
    assert.deepEqual(await success({ action: 'list' }), []);
    const { id, document } = await success({ action: 'create', name: 'Release fixture' });
    const file = path.join(projectPath, '.vibeforge', 'design', id);
    assert.equal(document.revision, 0);
    assert.equal(document.version, 1);
    const fixture = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify(fixture).slice(0, -1) + ',"extensions":{"fixture":{"number":123456789012345678901234567890}}}');
    assert.deepEqual(await success({ action: 'list' }), [{ id, name: 'Release fixture' }]);
    const pageId = document.pages[0].id;
    const changed = await success({ action: 'apply', id, revision: 0, operations: [
      { type: 'addNode', id: 'frame', pageId, kind: 'frame', x: 20, y: 30, width: 300, height: 180, name: 'Frame', fill: '#2200cc' },
      { type: 'addNode', id: 'ellipse', parentId: 'frame', pageId, kind: 'ellipse', x: 15, y: 28, width: 70, height: 65, name: 'Ellipse', fill: '#99aaee' },
      { type: 'addPage', id: 'page-2', name: 'Page 2' },
    ] });
    assert.equal(changed.document.revision, 1);
    assert.equal(changed.scene.nodes[1].x, 35);
    assert.equal(changed.scene.nodes[1].y, 58);
    assert.equal(changed.document.pages[1].id, 'page-2');
    const saved = await fs.readFile(file, 'utf8');
    assert.match(saved, /123456789012345678901234567890/);
    const denied = await request({ action: 'apply', id, revision: 0, operations: [{ type: 'removeNode', id: 'frame' }] });
    assert.match(denied.error, /revision|changed/i);
    const invalid = await request({ action: 'apply', id, revision: 1, operations: [
      { type: 'updateNode', id: 'frame', patch: { x: 30 } },
      { type: 'updateNode', id: 'ellipse', patch: { width: -3 } },
    ] });
    assert.ok(invalid.error);
    assert.equal(await fs.readFile(file, 'utf8'), saved);
    assert.deepEqual(await success({ action: 'open', id }), changed);
    const traversal = await request({ action: 'open', id: '../settings.json' });
    assert.match(traversal.error, /Select a saved/);

    // Editor history, hierarchy and appearance through the real engine.
    const styled = await success({ action: 'apply', id, revision: 1, operations: [
      { type: 'updateNode', id: 'frame', patch: { rotation: 30, opacity: 0.5, cornerRadius: 8, stroke: '#ffffff', strokeWidth: 2 } },
      { type: 'duplicateNode', id: 'frame', newId: 'frame-copy', offsetX: 40, offsetY: 40 },
      { type: 'renamePage', id: 'page-2', name: 'Archive' },
      { type: 'reorderPage', id: 'page-2', index: 0 },
    ] });
    assert.deepEqual(styled.history, { canUndo: true, canRedo: false });
    assert.deepEqual(styled.document.pages.map((page) => page.name), ['Archive', 'Page 1']);
    const copy = styled.scene.nodes.find((node) => node.id === 'frame-copy');
    assert.equal(copy.name, 'Frame copy');
    assert.equal(copy.x, 60);
    assert.equal(styled.scene.nodes.filter((node) => node.parentId === 'frame-copy').length, 1);
    assert.equal(styled.scene.nodes.find((node) => node.id === 'frame').alpha, 0.5);
    const undone = await success({ action: 'undo', id, revision: 2 });
    assert.equal(undone.document.revision, 3);
    assert.deepEqual(undone.document.pages.map((page) => page.name), ['Page 1', 'Page 2']);
    assert.equal(undone.scene.nodes.length, 2);
    assert.match(await fs.readFile(file, 'utf8'), /123456789012345678901234567890/);
    const redone = await success({ action: 'redo', id, revision: 3 });
    assert.equal(redone.scene.nodes.length, 4);
    assert.deepEqual(redone.history, { canUndo: true, canRedo: false });
    const reopened = await success({ action: 'open', id });
    assert.deepEqual(reopened.scene, redone.scene);
    const badStyle = await request({ action: 'apply', id, revision: 4, operations: [{ type: 'updateNode', id: 'frame', patch: { opacity: 2 } }] });
    assert.match(badStyle.error, /opacity/i);
    console.log('PASS Rust design create, nested geometry, page edit, exact extension round-trip, reopen, stale and invalid edits, project boundary, appearance, duplicate, page reorder, undo and redo');
  } finally {
    await fs.rm(projectPath, { recursive: true, force: true });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
