// Track A — .fig import: decoder, mapper, limits, malformed input and the import job.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');
const { openFig, decodeSchema, decodeMessage, readZip, safeEntryName, FigFormatError } = require('./fig-kiwi.cjs');
const { mapFigma, placement, colorHex, documentName, parseVectorNetwork, networkSubpaths, PROPERTIES } = require('./fig-map.cjs');
const { convert, makeFigImport } = require('./fig-import.cjs');
const { encodeSchema, encodeMessage, schema, canvasFig, zip, networkBlob } = require('./fig-test-fixtures.cjs');

const fixtures = path.join(__dirname, '..', 'scripts', 'fixtures', 'fig');
const engine = path.join(__dirname, '..', 'crates', 'visual-core', 'target', 'release', process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
const hasEngine = fs.existsSync(engine);
const inspect = (document) => JSON.parse(execFileSync(engine, [], { input: JSON.stringify({ protocolVersion: 1, action: 'inspect', documentJson: JSON.stringify(document) }), maxBuffer: 64 * 1024 * 1024 }).toString());

const guid = (localID) => ({ sessionID: 1, localID });
const at = (x, y) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const child = (parent, position) => ({ guid: guid(parent), position });
const red = { r: 1, g: 0, b: 0, a: 1 };

/** A vector network: a closed triangle (one region) and nothing else. */
function triangleNetwork() {
  const buffer = Buffer.alloc(12 + 3 * 12 + 3 * 28 + 8 + 4 + 12);
  let offset = 0;
  const u32 = (value) => { buffer.writeUInt32LE(value, offset); offset += 4; };
  const f32 = (value) => { buffer.writeFloatLE(value, offset); offset += 4; };
  u32(3); u32(3); u32(1);
  for (const [x, y] of [[0, 10], [5, 0], [10, 10]]) { u32(0); f32(x); f32(y); }
  for (const [start, end] of [[0, 1], [1, 2], [2, 0]]) { u32(0); u32(start); f32(0); f32(0); u32(end); f32(0); f32(0); }
  u32(1); u32(1); u32(3); u32(0); u32(1); u32(2);
  return buffer;
}

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8cfc0f01f0005000201c9fa2f2f0000000049454e44ae426082', 'hex');
const pngSha1 = createHash('sha1').update(png).digest();

function syntheticMessage() {
  return {
    nodeChanges: [
      { guid: guid(0), type: 'DOCUMENT', name: 'Document' },
      { guid: guid(1), parentIndex: child(0, 'a'), type: 'CANVAS', name: 'Page A', backgroundColor: { r: 0.1, g: 0.2, b: 0.3, a: 1 } },
      // An auto layout frame with a text and an image rectangle.
      { guid: guid(2), parentIndex: child(1, 'a'), type: 'FRAME', name: 'Card', size: { x: 200, y: 100 }, transform: at(10, 20), fillPaints: [{ type: 'SOLID', color: red, opacity: 0.5 }],
        stackMode: 'VERTICAL', stackSpacing: 8, stackHorizontalPadding: 12, stackVerticalPadding: 6, stackPrimaryAlignItems: 'CENTER', stackPrimarySizing: 'RESIZE_TO_FIT', cornerRadius: 6, cornerSmoothing: 0.4,
        borderStrokeWeightsIndependent: true, borderTopWeight: 1, borderRightWeight: 2, borderBottomWeight: 3, borderLeftWeight: 4, strokePaints: [{ type: 'SOLID', color: red }], strokeWeight: 4,
        effects: [{ type: 'DROP_SHADOW', offset: { x: 0, y: 2 }, radius: 4, color: { r: 0, g: 0, b: 0, a: 0.25 }, visible: true }, { type: 'FOREGROUND_BLUR', radius: 3, visible: true }, { type: 'BACKGROUND_BLUR', radius: 5, visible: true }] },
      { guid: guid(3), parentIndex: child(2, 'a'), type: 'TEXT', name: 'Title', size: { x: 100, y: 20 }, transform: at(12, 6), fontSize: 16, fontName: { family: 'Inter', style: 'Semi Bold' }, textData: { characters: 'Hello', characterStyleIDs: [0, 0, 1, 1, 0],
        styleOverrideTable: [{ styleID: 1, fontName: { family: 'Inter', style: 'Bold Italic' }, fontSize: 20, fillPaints: [{ type: 'SOLID', color: red }] }] }, futureThing: 'kept' },
      { guid: guid(4), parentIndex: child(2, 'b'), type: 'RECTANGLE', name: 'Photo', size: { x: 40, y: 40 }, transform: at(12, 34), fillPaints: [{ type: 'IMAGE', opacity: 1, image: { hash: [...pngSha1] } }] },
      // A main component and an instance with a text override.
      { guid: guid(5), parentIndex: child(1, 'b'), type: 'SYMBOL', name: 'Button', size: { x: 80, y: 30 }, transform: at(300, 0), fillPaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }] },
      { guid: guid(6), parentIndex: child(5, 'a'), type: 'TEXT', name: 'Label', size: { x: 60, y: 20 }, transform: at(10, 5), fontSize: 12, fontName: { family: 'Inter', style: 'Regular' }, textData: { characters: 'Buy' } },
      { guid: guid(7), parentIndex: child(1, 'c'), type: 'INSTANCE', name: 'Button copy', size: { x: 120, y: 30 }, transform: at(300, 60), symbolData: { symbolID: guid(5), symbolOverrides: [{ guidPath: { guids: [guid(6)] }, textData: { characters: 'Sell' } }] } },
      // A rotated vector triangle.
      { guid: guid(8), parentIndex: child(1, 'd'), type: 'VECTOR', name: 'Triangle', size: { x: 10, y: 10 }, transform: { m00: 0, m01: -1, m02: 510, m10: 1, m11: 0, m12: 0 }, vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 10, y: 10 } }, fillPaints: [{ type: 'SOLID', color: red }] },
      { guid: guid(9), parentIndex: child(0, 'b'), type: 'CANVAS', name: 'Page B' },
      // Stacked fills: red, an image over it, then green, with a hidden fill between.
      { guid: guid(40), parentIndex: child(9, 'a'), type: 'RECTANGLE', name: 'Stacked', size: { x: 40, y: 40 }, transform: at(0, 0), fillPaints: [{ type: 'SOLID', color: red }, { type: 'IMAGE', image: { hash: [...pngSha1] } },
        { type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, visible: false }, { type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 }, opacity: 0.5 }] },
      // A frame whose first layer is an ellipse mask clipping the rectangle above it.
      { guid: guid(10), parentIndex: child(1, 'e'), type: 'FRAME', name: 'Masked', size: { x: 60, y: 60 }, transform: at(600, 0) },
      { guid: guid(11), parentIndex: child(10, 'a'), type: 'ELLIPSE', name: 'Circle mask', size: { x: 40, y: 40 }, transform: at(10, 10), mask: true, fillPaints: [{ type: 'SOLID', color: red }] },
      { guid: guid(12), parentIndex: child(10, 'b'), type: 'RECTANGLE', name: 'Clipped', size: { x: 60, y: 60 }, transform: at(0, 0), fillPaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }] },
      // Variables: a collection with Light and Dark modes, a color, an alias of it and a number.
      { guid: guid(20), parentIndex: child(0, 'c'), type: 'VARIABLE_SET', name: 'Theme', variableSetModes: [{ id: guid(21), name: 'Light' }, { id: guid(22), name: 'Dark' }] },
      { guid: guid(23), parentIndex: child(20, 'a'), type: 'VARIABLE', name: 'color/brand', variableSetID: { guid: guid(20) }, variableResolvedType: 'COLOR', variableScopes: ['ALL_FILLS'],
        variableDataValues: { entries: [{ modeID: guid(21), variableData: { value: { colorValue: red } } }, { modeID: guid(22), variableData: { value: { colorValue: { r: 0, g: 1, b: 0, a: 1 } } } }] } },
      { guid: guid(24), parentIndex: child(20, 'b'), type: 'VARIABLE', name: 'color/accent', variableSetID: { guid: guid(20) }, variableResolvedType: 'COLOR',
        variableDataValues: { entries: [{ modeID: guid(21), variableData: { value: { alias: { guid: guid(23) } }, dataType: 'ALIAS' } }, { modeID: guid(22), variableData: { value: { colorValue: { r: 0, g: 0, b: 1, a: 1 } } } }] } },
      { guid: guid(25), parentIndex: child(20, 'c'), type: 'VARIABLE', name: 'radius', variableSetID: { guid: guid(20) }, variableResolvedType: 'FLOAT',
        variableDataValues: { entries: [{ modeID: guid(21), variableData: { value: { floatValue: 4 } } }, { modeID: guid(22), variableData: { value: { floatValue: 8 } } }] } },
      // A frame in Dark mode, with a grid, bound to the variables; a pinned, upper-case text; a luminance mask; interactions.
      { guid: guid(30), parentIndex: child(1, 'f'), type: 'FRAME', name: 'Themed', size: { x: 100, y: 80 }, transform: at(800, 0), cornerRadius: 8,
        fillPaints: [{ type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 }, colorVar: { value: { alias: { guid: guid(23) } }, dataType: 'ALIAS' } }],
        variableConsumptionMap: { entries: [{ variableField: 'CORNER_RADIUS', variableData: { value: { alias: { guid: guid(25) } }, dataType: 'ALIAS' } }] },
        variableModeBySetMap: { entries: [{ variableSetID: { guid: guid(20) }, variableModeID: guid(22) }] },
        layoutGrids: [{ type: 'STRETCH', axis: 'X', visible: true, numSections: 4, offset: 8, sectionSize: 10, gutterSize: 6, color: { r: 1, g: 0, b: 0, a: 0.1 }, pattern: 'STRIPES' },
          { type: 'MIN', axis: 'X', visible: false, numSections: 2147483647, offset: 0, sectionSize: 10, gutterSize: 0, color: red, pattern: 'GRID' }],
        prototypeStartingPoint: { name: 'Onboarding' },
        prototypeInteractions: [{ event: { interactionType: 'AFTER_TIMEOUT', transitionTimeout: 1.5 }, actions: [{ connectionType: 'INTERNAL_NODE', navigationType: 'NAVIGATE', transitionNodeID: guid(10), transitionType: 'SLIDE_FROM_RIGHT', transitionDuration: 0.4, easingType: 'INOUT_CUBIC' }] }] },
      { guid: guid(31), parentIndex: child(30, 'a'), type: 'TEXT', name: 'Pinned', size: { x: 40, y: 20 }, transform: at(50, 50), fontSize: 12, fontName: { family: 'Inter', style: 'Regular' }, textData: { characters: 'go' },
        horizontalConstraint: 'MAX', verticalConstraint: 'STRETCH', textCase: 'UPPER',
        prototypeInteractions: [
          { event: { interactionType: 'ON_CLICK' }, actions: [{ connectionType: 'INTERNAL_NODE', navigationType: 'OVERLAY', transitionNodeID: guid(10), transitionType: 'DISSOLVE', transitionDuration: 0.2, easingType: 'LINEAR' }, { connectionType: 'URL', connectionURL: 'https://example.com/' }] },
          { event: { interactionType: 'ON_KEY_DOWN', keyTrigger: { keyCodes: [13] } }, actions: [{ connectionType: 'BACK' }] },
          { event: { interactionType: 'ON_HOVER' }, actions: [{ connectionType: 'SET_VARIABLE', targetVariableID: guid(25), targetVariableData: { value: { floatValue: 12 } } }, { connectionType: 'CONDITIONAL' }] },
          { event: { interactionType: 'ON_VOICE' }, actions: [{ connectionType: 'BACK' }] },
        ] },
      { guid: guid(32), parentIndex: child(30, 'b'), type: 'ELLIPSE', name: 'Soft mask', size: { x: 20, y: 20 }, transform: at(0, 0), mask: true, maskType: 'LUMINANCE', textCase: 'SMALL_CAPS', fillPaints: [{ type: 'SOLID', color: red }] },
    ],
    blobs: [{ bytes: [...triangleNetwork()] }],
  };
}

function syntheticFile() {
  return zip([['canvas.fig', canvasFig(syntheticMessage())], ['meta.json', Buffer.from(JSON.stringify({ file_name: 'Synthetic test' }))], [`images/${pngSha1.toString('hex')}`, png], ['../evil', Buffer.from('x')]]);
}

// ---------------------------------------------------------------- tests

test('fig import: kiwi schema and message round-trip through the decoder', () => {
  const decodedSchema = decodeSchema(encodeSchema(schema));
  assert.equal(decodedSchema.definitions.length, schema.length);
  const message = decodeMessage(decodedSchema, encodeMessage(schema, 'Message', syntheticMessage()));
  assert.equal(message.nodeChanges.length, 21);
  assert.equal(message.nodeChanges[2].stackMode, 'VERTICAL');
  assert.equal(message.nodeChanges[3].textData.characters, 'Hello');
  assert.ok(Math.abs(message.nodeChanges[1].backgroundColor.g - 0.2) < 1e-6);
  assert.deepEqual([...message.blobs[0].bytes].slice(0, 4), [3, 0, 0, 0]);
});

test('fig import: synthetic file maps to editable pages, auto layout, text, images, components and vectors', () => {
  const opened = openFig(syntheticFile());
  assert.deepEqual(opened.rejected, ['../evil']);
  const { document, images, report } = mapFigma(opened, { fileName: 'synthetic.fig' });
  assert.equal(document.name, 'Synthetic test');
  assert.deepEqual(document.pages.map((page) => page.name), ['Page A', 'Page B']);
  assert.equal(document.pages[0].background, '#1a334d');
  const card = document.nodes['f1-2'];
  assert.equal(card.kind, 'frame');
  assert.deepEqual([card.x, card.y, card.width, card.height], [10, 20, 200, 100]);
  assert.equal(card.fill, '#ff000080');
  assert.equal(card.cornerRadius, 6);
  assert.ok(Math.abs(card.cornerSmoothing - 0.4) < 1e-5);
  assert.deepEqual(card.strokeWeights, [1, 2, 3, 4]);
  assert.deepEqual(card.layout, { direction: 'vertical', gap: 8, padding: [6, 12, 6, 12], primaryAlign: 'center', counterAlign: 'start' });
  assert.equal(card.verticalSizing, 'hug');
  assert.equal(card.shadows.length, 1);
  assert.equal(card.blur, 3, 'a layer blur maps to the layer blur');
  assert.equal(card.backgroundBlur, 5, 'a background blur maps to the background blur');
  assert.equal(report.issueTotals['effect.background_blur'], undefined);
  // Variables, modes and bindings (FIG-IMP-0007).
  const theme = document.variables.collections['f1-20'];
  assert.deepEqual(theme.modes, [{ id: 'f1-21', name: 'Light' }, { id: 'f1-22', name: 'Dark' }]);
  assert.deepEqual(document.variables.variables['f1-23'], { name: 'color/brand', collectionId: 'f1-20', kind: 'color', values: { 'f1-21': '#ff0000', 'f1-22': '#00ff00' }, scopes: ['fill'] });
  assert.deepEqual(document.variables.variables['f1-24'].values, { 'f1-21': { alias: 'f1-23' }, 'f1-22': '#0000ff' });
  assert.deepEqual(document.variables.variables['f1-25'].values, { 'f1-21': 4, 'f1-22': 8 });
  const themed = document.nodes['f1-30'];
  assert.deepEqual(themed.bindings, { fill: 'f1-23', cornerRadius: 'f1-25' });
  assert.deepEqual(themed.variableModes, { 'f1-20': 'f1-22' });
  // Layout grids, constraints, text case and mask type.
  assert.deepEqual(themed.layoutGrids, [
    { pattern: 'columns', count: 4, size: 10, gutter: 6, offset: 8, align: 'stretch', color: '#ff00001a' },
    { pattern: 'grid', size: 10, gutter: 0, offset: 0, align: 'min', color: '#ff0000', visible: false },
  ]);
  const pinned = document.nodes['f1-31'];
  assert.deepEqual(pinned.constraints, { horizontal: 'max', vertical: 'stretch' });
  assert.equal(pinned.textCase, 'upper');
  assert.equal(document.nodes['f1-32'].maskType, 'luminance');
  assert.equal(report.issueTotals['layer.maskType'], undefined);
  assert.ok(report.issueTotals['text.case'] === undefined, 'small caps on a non-text layer is ignored');
  // Prototype interactions and flow starting points (FIG-IMP-0008).
  assert.deepEqual(themed.reactions, [{ trigger: { type: 'afterDelay', delay: 1500 }, actions: [{ type: 'navigate', destination: 'f1-10', transition: { kind: 'slideIn', duration: 400, easing: 'easeInOut', direction: 'left' } }] }]);
  assert.deepEqual(pinned.reactions, [
    { trigger: { type: 'click' }, actions: [{ type: 'openOverlay', destination: 'f1-10', transition: { kind: 'dissolve', duration: 200, easing: 'linear' } }, { type: 'openUrl', url: 'https://example.com/' }] },
    { trigger: { type: 'key', key: 'Enter' }, actions: [{ type: 'back' }] },
    { trigger: { type: 'hover' }, actions: [{ type: 'setVariable', variableId: 'f1-25', value: 12 }] },
  ]);
  assert.ok(report.issueTotals['prototype.action'] >= 1, 'the conditional action is reported');
  assert.ok(report.issueTotals['prototype.trigger'] >= 1, 'the voice trigger is reported');
  assert.deepEqual(document.pages[0].flows, [{ id: 'flow-f1-30', name: 'Onboarding', startId: 'f1-30' }]);
  const title = document.nodes['f1-3'];
  assert.deepEqual([title.kind, title.text, title.fontFamily, title.fontWeight, title.fontSize, title.fill], ['text', 'Hello', 'Inter', 600, 16, '#000000']);
  assert.equal(title.extensions.figma.raw.futureThing, 'kept');
  // Mixed style runs become editable text ranges: "ll" is bold italic, 20 px and red.
  assert.deepEqual(title.textRanges, [{ start: 2, end: 4, fontWeight: 700, italic: true, fontSize: 20, fill: '#ff0000' }]);
  assert.equal(report.issueTotals['text.styleRuns'], undefined);
  // A mask layer stays a visible editable mask instead of being hidden.
  const mask = document.nodes['f1-11'];
  assert.equal(mask.isMask, true);
  assert.notEqual(mask.visible, false);
  assert.equal(report.issueTotals['layer.mask'], undefined);
  assert.ok(report.issueTotals['property.futureThing'] >= 1);
  const photo = document.nodes['f1-4'];
  assert.equal(images.length, 1);
  assert.equal(photo.assetId, images[0].sha256);
  assert.equal(document.assets[images[0].sha256].mediaType, 'image/png');
  const stacked = document.nodes['f1-40'];
  assert.deepEqual([stacked.fill, stacked.assetId, stacked.extraFills], ['#ff0000', images[0].sha256, [{ fill: '#00ff0080' }]]);
  assert.equal(report.issueTotals['fill.multiple'], undefined);
  // Component + instance: the instance is rebuilt from its main component, with the override recorded.
  assert.equal(document.nodes['f1-5'].kind, 'component');
  const instance = document.nodes['f1-7'];
  assert.equal(instance.componentId, 'f1-5');
  assert.equal(instance.children.length, 1);
  const label = document.nodes[instance.children[0]];
  assert.equal(label.mainId, 'f1-6');
  assert.equal(label.text, 'Sell');
  assert.ok(label.overrides.includes('text'));
  assert.ok(instance.overrides.includes('width'));
  // Rotated vector from the network: a closed triangle, rotated 90 degrees.
  const triangle = document.nodes['f1-8'];
  assert.equal(triangle.kind, 'vector');
  assert.equal(triangle.closed, true);
  assert.equal(triangle.path.length, 3);
  assert.equal(triangle.rotation, 90);
  assert.equal(report.counts.instances, 1);
  assert.deepEqual(report.fonts.map((font) => font.family), ['Inter']);
  if (hasEngine) assert.equal(inspect(document).ok, true);
});

test('fig import: embedded image fills larger than 8 MiB remain available to the design and agent', () => {
  const opened = openFig(syntheticFile());
  const largePng = Buffer.alloc(9 * 1024 * 1024);
  png.copy(largePng);
  opened.readImage = () => largePng;

  const { document, images, report } = mapFigma(opened, { fileName: 'large-photo.fig' });
  const photo = document.nodes['f1-4'];
  assert.equal(photo.assetId, images[0].sha256);
  assert.equal(images[0].bytes.length, largePng.length);
  assert.equal(document.assets[photo.assetId].mediaType, 'image/png');
  assert.equal(report.issueTotals['fill.imageMissing'], undefined);
});

/** Map a hand-written list of decoded nodes on one page. */
function mapNodes(nodes, blobs = []) {
  const opened = { container: 'zip', version: 101, meta: { file_name: 'Nodes' }, rejected: [], imageHashes: [pngSha1.toString('hex')], readImage: () => png,
    message: { nodeChanges: [{ guid: guid(0), type: 'DOCUMENT', name: 'Document' }, { guid: guid(1), parentIndex: child(0, 'a'), type: 'CANVAS', name: 'Page' }, ...nodes], blobs: blobs.map((bytes) => ({ bytes })) } };
  const { document, report } = mapFigma(opened, { fileName: 'nodes.fig' });
  if (hasEngine) {
    const checked = inspect(document);
    assert.equal(checked.ok, true, JSON.stringify(checked.error));
  }
  return { node: (id) => document.nodes[`f1-${id}`], document, report };
}

test('fig import: an instance can override every property the engine copies from its component', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'crates', 'visual-core', 'src', 'components.rs'), 'utf8');
  const list = source.match(/pub const PROPERTIES: &\[&str\] = &\[([\s\S]*?)\];/)[1];
  // These are set by later import steps, which record them as overrides themselves, or are never set by the importer.
  const elsewhere = ['propertyValues', 'bindings', 'variableModes', 'reactions', 'overflow', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight'];
  assert.deepEqual([...list.matchAll(/"(\w+)"/g)].map((match) => match[1]).filter((name) => !elsewhere.includes(name)).sort(), [...PROPERTIES].sort());
  const { document } = mapNodes([
    { guid: guid(5), parentIndex: child(1, 'a'), type: 'SYMBOL', name: 'Tag', size: { x: 80, y: 30 }, transform: at(0, 0) },
    { guid: guid(6), parentIndex: child(5, 'a'), type: 'TEXT', name: 'Label', size: { x: 60, y: 20 }, transform: at(10, 5), fontSize: 12, fontName: { family: 'Inter', style: 'Regular' }, textData: { characters: 'Buy' } },
    { guid: guid(7), parentIndex: child(1, 'b'), type: 'INSTANCE', name: 'Tag copy', size: { x: 80, y: 30 }, transform: at(0, 60), symbolData: { symbolID: guid(5), symbolOverrides: [{ guidPath: { guids: [guid(6)] }, letterSpacing: { value: 2, units: 'PIXELS' } }] } },
  ]);
  const label = document.nodes[document.nodes['f1-7'].children[0]];
  assert.equal(label.letterSpacing, 2);
  assert.ok(label.overrides.includes('letterSpacing'));
});

test('fig import: grids of equal columns become grid auto layout; others say why not', () => {
  const tracks = (ids) => ({ entries: ids.map((id, index) => ({ id: guid(id), position: `a${index}` })) });
  const grid = (id, over = {}) => ({ guid: guid(id), parentIndex: child(1, `g${id}`), type: 'FRAME', name: `Grid ${id}`, size: { x: 230, y: 140 }, transform: at(0, id * 10),
    stackMode: 'GRID', stackHorizontalPadding: 10, stackVerticalPadding: 10, gridColumns: tracks([900, 901]), gridRows: tracks([910, 911]), gridColumnGap: 10, gridRowGap: 20, ...over });
  const cell = (id, parent, row, column, x, y, width = 100, height = 40, over = {}) => ({ guid: guid(id), parentIndex: child(parent, `c${999 - id}`), type: 'RECTANGLE', name: `Cell ${id}`, size: { x: width, y: height }, transform: at(x, y),
    gridRowAnchor: guid(910 + row), gridColumnAnchor: guid(900 + column), ...over });
  const { node, report } = mapNodes([
    grid(100), cell(101, 100, 0, 0, 10, 10), cell(102, 100, 0, 1, 120, 10, 60, 30), cell(103, 100, 1, 0, 10, 70),
    grid(200), cell(201, 200, 0, 0, 35, 10, 50, 40), cell(202, 200, 0, 1, 145, 10, 50, 40),
    grid(300), cell(301, 300, 0, 0, 10, 10, 210, 40, { gridColumnSpan: 2 }),
    grid(400), cell(401, 400, 0, 1, 120, 10),
    grid(500), cell(501, 500, 0, 0, 10, 10, 60, 40), cell(502, 500, 0, 1, 80, 10, 140, 40),
  ]);
  assert.deepEqual(node(100).layout, { direction: 'horizontal', gap: 10, padding: [10, 10, 10, 10], primaryAlign: 'start', counterAlign: 'start', columns: 2, counterGap: 20 });
  assert.deepEqual(node(100).children, ['f1-101', 'f1-102', 'f1-103'], 'layers follow their cells, not their stacking order');
  assert.deepEqual([101, 102, 103].map((id) => node(id).horizontalSizing), ['fill', undefined, 'fill']);
  assert.equal(node(200).layout.primaryAlign, 'center');
  for (const id of [300, 400, 500]) assert.equal(node(id).layout, undefined);
  const reasons = report.issues.filter((issue) => issue.code === 'layout.grid').map((issue) => issue.message).join('\n');
  assert.match(reasons, /spans several cells/);
  assert.match(reasons, /empty cells/);
  assert.match(reasons, /own sizes or alignments/);
  assert.ok(node(300).extensions.figma.raw.gridColumns, 'the tracks of an unmapped grid are kept');
  assert.equal(node(301).extensions.figma.raw.gridColumnSpan, 2);
  assert.equal(report.issues.some((issue) => issue.code === 'property.gridRowAnchor' && issue.nodeId === 'f1-101'), false);
  if (hasEngine) {
    // The engine lays the grid out where Figma had it.
    const { document } = mapNodes([grid(100), cell(101, 100, 0, 0, 10, 10), cell(102, 100, 0, 1, 120, 10, 60, 30), cell(103, 100, 1, 0, 10, 70)]);
    const result = JSON.parse(execFileSync(engine, [], { input: JSON.stringify({ protocolVersion: 1, action: 'apply', documentJson: JSON.stringify(document), expectedRevision: 0, operations: [{ type: 'updateNode', id: 'f1-102', patch: { name: 'Touched' } }] }) }).toString());
    assert.equal(result.ok, true, JSON.stringify(result.error));
    const after = result.document.nodes;
    for (const [id, x, y] of [['f1-101', 10, 10], ['f1-102', 120, 10], ['f1-103', 10, 70]]) assert.deepEqual([after[id].x, after[id].y], [x, y], id);
  }
});

test('fig import: lines that branch stay one editable vector network', () => {
  const vector = (id, vectorNetworkBlob, size, over = {}) => ({ guid: guid(id), parentIndex: child(1, `v${id}`), type: 'VECTOR', name: `Network ${id}`, size, transform: at(id, 0), vectorData: { vectorNetworkBlob, normalizedSize: { x: 100, y: 100 } },
    fillPaints: [{ type: 'SOLID', color: red }], strokePaints: [{ type: 'SOLID', color: red }], strokeWeight: 2, ...over });
  const { node, report } = mapNodes([
    vector(80, 0, { x: 200, y: 100 }), vector(81, 1, { x: 100, y: 100 }), vector(82, 2, { x: 100, y: 100 }), vector(83, 3, { x: 100, y: 100 }), vector(84, 4, { x: 100, y: 100 }),
  ], [
    // A trunk with a curved twig that goes on, and a second line that joins two anchors.
    networkBlob([[0, 50], [50, 50], [100, 50], [50, 100], [80, 100]], [[0, 1], [1, 2], [1, 3, [10, 0], [0, -20]], [3, 4], [4, 2]]),
    // A filled triangle with a line hanging on one corner.
    networkBlob([[0, 60], [50, 0], [100, 60], [100, 100]], [[0, 1], [1, 2], [2, 0], [2, 3]], [[[0, 1, 2]]]),
    // A filled ring (two loops of one region) and a separate open line.
    networkBlob([[0, 0], [60, 0], [0, 60], [10, 10], [30, 10], [10, 30], [80, 80], [100, 100]], [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [6, 7]], [[[0, 1, 2], [3, 4, 5]]]),
    // A closed line without a filled area, with a twig; and one that leaves an anchor and returns to it.
    networkBlob([[0, 0], [100, 0], [100, 60], [100, 100]], [[0, 1], [1, 2], [2, 0], [2, 3]]),
    networkBlob([[0, 0], [50, 0], [100, 0]], [[0, 1], [1, 2], [1, 1, [-40, 80], [40, 80]]]),
  ]);
  const trunk = node(80);
  assert.deepEqual([trunk.kind, trunk.closed ?? false, trunk.fill], ['vector', false, undefined]);
  // The widened box scales everything, the branch's own handles too.
  assert.deepEqual(trunk.path, [{ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 200, y: 50 }, { x: 160, y: 100 }, { x: 100, y: 100 }]);
  assert.deepEqual(trunk.branches, [{ from: 1, to: 4, points: [], fromHandle: [20, 0], toHandle: [0, -20] }]);
  const hung = node(81);
  assert.deepEqual([hung.closed, hung.fill, hung.path.length, hung.branches], [true, '#ff0000', 3, [{ from: 2, points: [{ x: 100, y: 100 }] }]]);
  const ring = node(82);
  assert.equal(ring.kind, 'group');
  const [filled, line] = ring.children.map((id) => node(id.slice(3)));
  assert.deepEqual([filled.closed, filled.contours.length, filled.fill, line.path.length, line.fill], [true, 1, '#ff0000', 2, undefined]);
  assert.deepEqual([node(83).closed, node(83).fill, node(83).path.length, node(83).branches.length], [undefined, undefined, 4, 1]);
  const loop = node(84).branches[0];
  assert.deepEqual([loop.from, loop.to, loop.points.length, loop.points[0].x, loop.points[0].y], [1, 1, 1, 50, 60]);
  assert.equal(report.issueTotals['vector.subpaths'], 1);
});

test('fig import: text on a path keeps its path, start and direction', () => {
  const text = (id, over) => ({ guid: guid(id), parentIndex: child(1, `t${id}`), type: 'TEXT_PATH', name: `Path text ${id}`, size: { x: 100, y: 100 }, transform: at(id * 2, 0), fontSize: 12, fontName: { family: 'Inter', style: 'Regular' },
    textData: { characters: 'Around' }, textAutoResize: 'WIDTH_AND_HEIGHT', vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 100, y: 100 } }, ...over });
  const { node, report } = mapNodes([
    text(90, { textPathStart: { tValue: 1.5, forward: true } }), text(91, { textPathStart: { tValue: 1.5, forward: false } }),
    text(92, {}), text(93, { vectorData: undefined }),
    text(94, { vectorData: { vectorNetworkBlob: 1, normalizedSize: { x: 100, y: 100 } }, textPathStart: { tValue: 0.25, forward: true } }),
  ], [
    networkBlob([[0, 0], [100, 0], [100, 100], [0, 100]], [[0, 1], [1, 2], [2, 3], [3, 0]], [[[0, 1, 2, 3]]]),
    networkBlob([[100, 50], [0, 50]], [[0, 1]]),
  ]);
  assert.deepEqual([node(90).kind, node(90).text, node(90).closed, node(90).path.length, node(90).fill, node(90).textResize], ['text', 'Around', true, 4, '#000000', undefined]);
  assert.deepEqual([90, 91, 92].map((id) => node(id).textPath), [{ start: 0.375 }, { start: 0.625, flip: true }, { start: 0 }]);
  // Without a readable path it stays ordinary text and the report says so.
  assert.deepEqual([node(93).textPath, node(93).path, report.issueTotals['text.path']], [undefined, undefined, 1]);
  assert.deepEqual([node(94).closed, node(94).textPath], [undefined, { start: 0.25 }]);
});

test('fig import: shared styles are linked where they match, and reported where they cannot be', () => {
  const solid = (color) => [{ type: 'SOLID', color }];
  const font = { fontSize: 20, fontName: { family: 'Inter', style: 'Bold' }, lineHeight: { value: 28, units: 'PIXELS' }, paragraphSpacing: 6 };
  const layer = (id, over) => ({ guid: guid(id), parentIndex: child(1, `l${id}`), type: 'RECTANGLE', name: `Layer ${id}`, size: { x: 50, y: 50 }, transform: at(id, 0), ...over });
  const style = (id, styleType, over) => ({ guid: guid(id), parentIndex: child(1, `s${id}`), type: 'RECTANGLE', name: `Style ${id}`, size: { x: 100, y: 100 }, transform: at(0, 0), styleType, ...over });
  const shadow = { type: 'DROP_SHADOW', offset: { x: 2, y: 4 }, radius: 8, color: { r: 0, g: 0, b: 0, a: 0.25 } };
  const stroke = { strokePaints: solid(red), strokeWeight: 3, strokeAlign: 'INSIDE', strokeJoin: 'ROUND', strokeCap: 'ROUND' };
  const { node, document, report } = mapNodes([
    style(50, 'FILL', { fillPaints: solid(red), key: 'library-red' }), style(51, 'TEXT', { type: 'TEXT', ...font, textData: { characters: 'Ag' } }),
    style(52, 'EFFECT', {}), style(53, 'FILL', { fillPaints: [...solid(red), ...solid({ r: 0, g: 1, b: 0, a: 0.5 })] }),
    style(54, 'STROKE', stroke), style(55, 'EFFECT', { effects: [shadow] }),
    layer(60, { fillPaints: solid(red), styleIdForFill: { guid: guid(50) } }),
    layer(61, { fillPaints: solid(red), styleIdForFill: { assetRef: { key: 'library-red', version: '1:1' } } }),
    layer(62, { fillPaints: solid({ r: 0, g: 0, b: 1, a: 1 }), styleIdForFill: { guid: guid(50) } }),
    layer(63, { fillPaints: solid(red), styleIdForFill: { assetRef: { key: 'elsewhere', version: '1:1' } } }),
    layer(64, { type: 'TEXT', ...font, textData: { characters: 'Title' }, styleIdForText: { guid: guid(51) } }),
    layer(65, { type: 'TEXT', ...font, fontSize: 30, textData: { characters: 'Other' }, styleIdForText: { guid: guid(51) } }),
    layer(66, { ...stroke, styleIdForStrokeFill: { guid: guid(54) } }),
    layer(67, { effects: [shadow], styleIdForEffect: { guid: guid(55) } }),
  ]);
  assert.deepEqual(document.styles, {
    'f1-50': { name: 'Style 50', value: { type: 'paint', fill: '#ff0000' } },
    'f1-51': { name: 'Style 51', value: { type: 'text', fontFamily: 'Inter', fontWeight: 700, fontSize: 20, lineHeight: 28, letterSpacing: 0, paragraphSpacing: 6 } },
    'f1-54': { name: 'Style 54', value: { type: 'stroke', stroke: '#ff0000', strokeWidth: 3, strokeAlign: 'inside', strokeJoin: 'round', strokeCap: 'round', dash: [] } },
    'f1-55': { name: 'Style 55', value: { type: 'effect', shadows: [{ x: 2, y: 4, blur: 8, color: '#00000040' }], blur: 0, backgroundBlur: 0 } },
  });
  assert.equal(node(50), undefined, 'a style is not drawn as a layer');
  assert.deepEqual([60, 61, 62, 63].map((id) => node(id).fillStyle), ['f1-50', 'f1-50', undefined, undefined]);
  assert.equal(node(62).fill, '#0000ff', 'a layer that differs from its style keeps its look');
  assert.deepEqual([node(64).textStyle, node(65).textStyle, node(65).fontSize], ['f1-51', undefined, 30]);
  assert.equal(node(66).strokeStyle, 'f1-54');
  assert.equal(node(67).effectStyle, 'f1-55');
  assert.deepEqual([report.issueTotals['style.unsupported'], report.issueTotals['style.differs'], report.issueTotals['style.missing']], [2, 2, 1]);
  assert.ok(node(62).extensions.figma.raw.styleIdForFill, 'an unlinked style reference is kept raw');
});

test('fig import: cropped images keep the part that shows', () => {
  const crop = (id, transform, over = {}) => ({ guid: guid(id), parentIndex: child(1, `p${id}`), type: 'RECTANGLE', name: `Photo ${id}`, size: { x: 100, y: 100 }, transform: at(id * 2, 0),
    fillPaints: [{ type: 'IMAGE', imageScaleMode: 'STRETCH', image: { hash: [...pngSha1] }, transform, originalImageWidth: 200, originalImageHeight: 100, ...over }] });
  const { node, report } = mapNodes([
    // The right half of a 2:1 image in a square, unzoomed; then a quarter of its width at the top left, zoomed twice.
    crop(70, { m00: 0.5, m01: 0, m02: 0.5, m10: 0, m11: 1, m12: 0 }),
    crop(71, { m00: 0.25, m01: 0, m02: 0, m10: 0, m11: 0.5, m12: 0 }),
    crop(72, { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 1, m12: 0 }),
    crop(73, { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }),
    crop(74, { m00: 0.5, m01: 0, m02: 0.9, m10: 0, m11: 1, m12: 0 }),
    crop(75, { m00: 0.35, m01: -0.35, m02: 0.5, m10: 0.35, m11: 0.35, m12: 0 }),
  ]);
  assert.deepEqual([70, 71, 72].map((id) => node(id).imageCrop), [{ zoom: 1, x: 1, y: 0.5 }, { zoom: 2, x: 0, y: 0 }, undefined]);
  const reasons = Object.fromEntries(report.issues.filter((issue) => issue.code === 'fill.imageCrop').map((issue) => [issue.nodeId, issue.message]));
  assert.deepEqual(Object.keys(reasons), ['f1-73', 'f1-74', 'f1-75']);
  assert.match(reasons['f1-73'], /stretches/);
  assert.match(reasons['f1-74'], /empty/);
  assert.match(reasons['f1-75'], /rotated/);
});

test('fig import: zstd-compressed chunks decode', () => {
  const raw = canvasFig(syntheticMessage(), { compress: (bytes) => zlib.zstdCompressSync(bytes) });
  const { document } = mapFigma(openFig(raw), { fileName: 'raw.fig' });
  assert.equal(document.name, 'raw');
  assert.equal(document.pages.length, 2);
});

test('fig import: malformed and hostile input fails with clear errors', () => {
  assert.throws(() => openFig(Buffer.from('hello world, not a figma file')), (error) => error instanceof FigFormatError && error.code === 'notFig');
  const good = canvasFig(syntheticMessage());
  assert.throws(() => openFig(good.subarray(0, good.length - 10)), /truncated/);
  assert.throws(() => openFig(zip([['meta.json', Buffer.from('{}')]])), /no canvas.fig/);
  // A decompression bomb: a tiny chunk inflating far past the configured budget.
  const bomb = canvasFig(syntheticMessage(), { compress: (bytes) => zlib.deflateRawSync(Buffer.concat([bytes, Buffer.alloc(4 * 1024 * 1024)])) });
  assert.throws(() => openFig(bomb, { options: { ...require('./fig-kiwi.cjs').limits, maxTotalInflatedBytes: 1024 * 1024 } }), (error) => error.code === 'tooLarge');
  // A message that refers to a field its schema does not define.
  const decodedSchema = decodeSchema(encodeSchema(schema));
  assert.throws(() => decodeMessage(decodedSchema, Buffer.from([99, 0])), /does not define/);
  assert.throws(() => decodeMessage(decodedSchema, Buffer.from([1, 200, 200, 200, 7])), /longer than the document|ended/);
  assert.equal(safeEntryName('images/abc'), true);
  for (const name of ['../x', '/etc/passwd', 'C:\\x', 'a/../../b', 'a\\b']) assert.equal(safeEntryName(name), false, name);
  assert.throws(() => readZip(Buffer.alloc(30)), /central directory/);
});

test('fig import: geometry helpers', () => {
  assert.deepEqual(placement({ m00: 1, m01: 0, m02: 5, m10: 0, m11: 1, m12: 7 }, 10, 20), { x: 5, y: 7, rotation: 0, flipX: false, scaled: false });
  const rotated = placement({ m00: 0, m01: -1, m02: 30, m10: 1, m11: 0, m12: 0 }, 20, 10);
  assert.deepEqual([rotated.x, rotated.y, rotated.rotation], [15, 5, 90]);
  assert.equal(placement({ m00: -1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 0 }, 10, 10).flipX, true);
  assert.equal(placement({ m00: 2, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }, 10, 10).scaled, true);
  assert.equal(colorHex({ r: 1, g: 0.5, b: 0, a: 1 }), '#ff8000');
  assert.equal(colorHex({ r: 0, g: 0, b: 0, a: 1 }, 0.5), '#00000080');
  assert.equal(documentName('My: File?.fig'), 'My File');
  const network = parseVectorNetwork(triangleNetwork());
  assert.equal(network.vertices.length, 3);
  assert.equal(networkSubpaths(network)[0].closed, true);
  assert.equal(parseVectorNetwork(Buffer.alloc(8)), null);
});

for (const [file, expected] of [
  ['openfig-medium-complex.fig', { pages: 4, components: 18, minLayers: 380, booleans: 40, text: 17 }],
  ['openpencil-checkout.fig', { pages: 1, components: 2, minLayers: 40, text: 20 }],
]) {
  test(`fig import: real fixture ${file} becomes a valid editable document`, { skip: !fs.existsSync(path.join(fixtures, file)) }, () => {
    const bytes = fs.readFileSync(path.join(fixtures, file));
    const before = createHash('sha256').update(bytes).digest('hex');
    const { document, report } = convert(bytes, { fileName: file, sha256: before });
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(fixtures, file))).digest('hex'), before, 'the original is unchanged');
    assert.equal(report.counts.pages, expected.pages);
    assert.equal(report.counts.components, expected.components);
    assert.equal(report.counts.textLayers, expected.text);
    assert.ok(report.counts.layers >= expected.minLayers);
    // Booleans stay live (operands as editable children) and multi-subpath vectors stay one compound vector.
    const nodes = Object.values(document.nodes);
    assert.ok(nodes.filter((node) => node.kind === 'boolean').length >= (expected.booleans ?? 0));
    assert.ok(nodes.filter((node) => node.kind === 'boolean').every((node) => node.children.length && node.booleanOperation));
    assert.ok(nodes.every((node) => node.extensions?.figma?.generated !== 'booleanResult' || expected.booleans === undefined));
    assert.ok(Buffer.byteLength(JSON.stringify(document)) < 4 * 1024 * 1024);
    assert.equal(document.extensions['vibeforge.figImport'].source.sha256, before);
    assert.equal(document.extensions['vibeforge.figImport'].importer.name, 'vibeforge-fig-import');
    // Nothing is rasterised: no layer carries an image the file did not contain.
    assert.ok(Object.values(document.nodes).every((node) => !node.assetId || document.assets?.[node.assetId]));
    if (hasEngine) {
      const result = inspect(document);
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.scene.nodes.length, report.counts.layers);
    }
  });
}

test('fig import: the import job reads the file, reports progress, saves, and can be cancelled', async (t) => {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-fig-job-'));
  t.after(() => fsp.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'synthetic.fig');
  await fsp.writeFile(file, syntheticFile());
  const saved = [];
  const job = makeFigImport({ importDocument: async (location, name, documentJson, images) => { saved.push({ location, name, documentJson, images }); return { id: 'x', document: { name } }; } });
  const phases = [];
  const result = await job.handle({ action: 'import', jobId: 'job-00000001', filePath: file, location: { kind: 'library' } }, (progress) => phases.push(progress.phase));
  assert.ok(result.data, result.error);
  assert.equal(result.data.report.name, 'Synthetic test');
  assert.equal(saved[0].images.length, 1);
  assert.ok(Buffer.isBuffer(saved[0].images[0].bytes));
  assert.deepEqual(phases, ['reading', 'unpacking', 'decompressing', 'decoding', 'mapping', 'saving']);
  // Errors: wrong extension, missing file, not a .fig.
  assert.match((await job.handle({ action: 'import', jobId: 'job-00000002', filePath: path.join(folder, 'a.txt'), location: { kind: 'library' } })).error, /\.fig extension/);
  assert.match((await job.handle({ action: 'import', jobId: 'job-00000003', filePath: path.join(folder, 'missing.fig'), location: { kind: 'library' } })).error, /could not be found/);
  await fsp.writeFile(path.join(folder, 'fake.fig'), 'not really a figma design file');
  const fake = await job.handle({ action: 'import', jobId: 'job-00000004', filePath: path.join(folder, 'fake.fig'), location: { kind: 'library' } });
  assert.match(fake.error, /not a Figma design file/);
  assert.equal(fake.code, 'notFig');
  // Cancel while the worker runs: nothing is saved.
  saved.length = 0;
  const pending = job.handle({ action: 'import', jobId: 'job-00000005', filePath: file, location: { kind: 'library' } }, (progress) => {
    if (progress.phase === 'reading') setImmediate(() => job.handle({ action: 'cancel', jobId: 'job-00000005' }));
  });
  const cancelled = await pending;
  assert.equal(cancelled.data.cancelled, true);
  assert.equal(saved.length, 0);
});

test('fig import: design workbench saves an imported document and its images, and returns its import record', async (t) => {
  const { makeDesignWorkbench } = require('./design-workbench.cjs');
  const userData = await fsp.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-fig-library-'));
  t.after(() => fsp.rm(userData, { recursive: true, force: true }));
  const engineDouble = async (_binary, request) => {
    const document = JSON.parse(request.documentJson);
    return { ok: true, document, scene: { nodes: [] }, documentJson: JSON.stringify(document) };
  };
  const workbench = makeDesignWorkbench(() => '/engine', engineDouble, { getUserData: () => userData });
  const { document, images } = mapFigma(openFig(syntheticFile()), { fileName: 'synthetic.fig' });
  const view = await workbench.importDocument({ kind: 'library' }, document.name, JSON.stringify(document), images);
  assert.match(view.id, /--Synthetic test\.vfdesign\.json$/);
  assert.deepEqual(view.location, { kind: 'library' });
  const asset = path.join(userData, 'designs', 'assets', images[0].sha256);
  assert.deepEqual(await fsp.readFile(asset), png);
  const record = await workbench.handle({ action: 'import-report', location: { kind: 'library' }, id: view.id });
  assert.equal(record.data.importer.name, 'vibeforge-fig-import');
  // A design file location imports into the library.
  const again = await workbench.importDocument({ kind: 'file', path: '/x.vfdesign.json' }, 'Second', JSON.stringify(document), []);
  assert.deepEqual(again.location, { kind: 'library' });
  await assert.rejects(workbench.importDocument({ kind: 'library' }, '../bad', '{}', []), /needs a name/);
});
