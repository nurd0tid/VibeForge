import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode } from '../features/design/client.ts';
import { applyOperations, createDocument, parsePath, propsFor, type PropValue, type Widget } from './flutter-builder/model.ts';
import { generate } from './flutter-builder/dart.ts';
import { convertFrame, foldSpacingWrappers, horizontalAnchor, importableFrames, mappableLayers, pathData, routeFor, shareComponents } from './flutter-builder/from-design.ts';

function ids() {
  let next = 0;
  return () => `w${++next}`;
}

/** A scene node as Design Studio's core reports it, with its world matrix from the parent chain. */
function layer(id: string, fields: Partial<DesignNode> & Pick<DesignNode, 'kind' | 'x' | 'y' | 'width' | 'height'>, parent?: DesignNode): DesignNode {
  const [a, b, c, d, e, f] = parent?.matrix ?? [1, 0, 0, 1, 0, 0];
  return {
    id, pageId: 'p', parentId: parent?.id ?? null, name: id, visible: true, locked: false, opacity: 1, rotation: 0, flipX: false, flipY: false,
    cornerRadius: 0, clipsContent: false, strokeWidth: 1, endArrow: false, closed: false, horizontalSizing: 'fixed', verticalSizing: 'fixed',
    layoutAbsolute: false, alpha: 1, interactive: true,
    matrix: [a, b, c, d, a * fields.x + c * fields.y + e, b * fields.x + d * fields.y + f],
    ...fields,
  };
}

test('a design frame becomes a Builder page of ordinary widgets that validates and generates Dart', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Home', x: 100, y: 50, width: 375, height: 812, fill: '#ffffff' });
  const card = layer('card', {
    kind: 'instance', name: 'Stock row', x: 20, y: 100, width: 335, height: 72, fill: '#f5f6fa', cornerRadius: 12, componentId: 'main',
    layout: { direction: 'horizontal', gap: 16, padding: [16, 20, 16, 20], primaryAlign: 'start', counterAlign: 'center' },
    shadows: [{ x: 0, y: 4, blur: 16, color: '#0000000d' }],
  }, screen);
  const name = layer('name', { kind: 'text', name: 'Ticker', x: 20, y: 16, width: 120, height: 24, text: 'AAPL', fontSize: 17, fontWeight: 700, fill: '#0b0b0f', fontFamily: 'Avenir Next', horizontalSizing: 'fill' }, card);
  const price = layer('price', { kind: 'text', name: 'Price', x: 250, y: 16, width: 65, height: 24, text: '$152.87', fontSize: 15, textAlign: 'right', horizontalSizing: 'hug' }, card);
  const nav = layer('nav', { kind: 'frame', name: 'Bottom navigation', x: 0, y: 730, width: 375, height: 82, fill: '#ffffff' }, screen);
  const spark = layer('spark', {
    kind: 'vector', name: 'Sparkline', x: 150, y: 20, width: 60, height: 20, stroke: '#16a34a', strokeWidth: 2,
    path: [{ x: 0, y: 20 }, { x: 30, y: 5, handleIn: [20, 10] }, { x: 60, y: 0 }],
  }, screen);
  const area = layer('area', {
    kind: 'vector', name: 'Chart area', x: 0, y: 300, width: 100, height: 50, fill: '#16a34a', closed: true,
    gradient: { angle: 90, stops: [{ color: '#16a34a59', position: 0 }, { color: '#16a34a00', position: 1 }] },
    path: [{ x: 0, y: 50 }, { x: 50, y: 0 }, { x: 100, y: 50 }],
  }, screen);
  const avatar = layer('avatar', { kind: 'ellipse', name: 'Avatar', x: 300, y: 40, width: 45, height: 45, fill: '#859aff', assetId: 'abc' }, screen);
  const marker = layer('marker', { kind: 'line', name: 'Marker line', x: 170, y: 328, width: 40, height: 0, rotation: 90, stroke: '#555a60', dash: [4, 4] }, screen);
  // A 90° rotation about the line's center: world matrix rotates the local box.
  const [cx, cy] = [screen.matrix[4] + 170 + 20, screen.matrix[5] + 328];
  marker.matrix = [0, 1, -1, 0, cx, cy - 20];
  const hidden = layer('hidden', { kind: 'rectangle', name: 'Hidden', x: 0, y: 0, width: 10, height: 10, visible: false, alpha: 0 }, screen);
  const status = layer('status', { kind: 'instance', name: 'Status bar', x: 0, y: 0, width: 375, height: 44, componentId: 'sb' }, screen);
  const clock = layer('clock', { kind: 'text', name: 'Clock', x: 20, y: 12, width: 40, height: 20, text: '9:41' }, status);
  const nodes = [screen, status, clock, card, name, price, nav, spark, area, avatar, marker, hidden];

  const result = convertFrame({ nodes, frameId: 'screen' }, { route: '/home', assets: new Map([['abc', 'assets/vibeforge/abc.png']]), newId: ids() });
  // One page edit: add the page, set its Scaffold, insert the body tree and the bottom bar tree (one undo step).
  assert.deepEqual(result.operations.map((operation) => operation.type), ['addPage', 'updateProps', 'insertTree', 'insertTree']);
  const document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const page = document.pages.find((entry) => entry.id === result.pageId)!;
  assert.equal(page.route, '/home');
  const widgets = Object.values(document.widgets);
  // Auto layout → Container (fill, corners, shadow, padding) with a Row; fill → Expanded; hug text has no width.
  const cardBox = widgets.find((widget) => widget.name === 'StockRow')!;
  const row = document.widgets[cardBox.children[0]];
  assert.equal(row.type, 'Row');
  assert.deepEqual([row.props.spacing, row.props.crossAxisAlignment, row.props.mainAxisAlignment], [16, 'center', 'start']);
  assert.deepEqual([cardBox.props.color, cardBox.props.borderRadius, cardBox.props.shadowBlur, cardBox.props.paddingLeft], ['#f5f6fa', 12, 16, 20]);
  assert.equal(document.widgets[row.children[0]].type, 'Expanded');
  const ticker = widgets.find((widget) => widget.name === 'Ticker')!;
  assert.deepEqual([ticker.props.fontFamily, ticker.props.fontWeight, ticker.props.lineHeight], ['Avenir Next', 'w700', 1.2]);
  // Responsive page: the drawn status bar gives way to the device's (Safe area on, no clock text);
  // the content scrolls in a Column of bands, and the full-width bar on the bottom becomes the page's Bottom bar part.
  assert.equal(document.widgets[page.rootId].props.safeArea, true);
  assert.ok(!widgets.some((widget) => widget.props.text === '9:41'));
  assert.ok(result.notes.some((note) => note.includes('Status bar: the drawn status bar is left out')));
  const bodyBox = document.widgets[document.widgets[page.rootId].children[0]];
  const pageColumn = document.widgets[bodyBox.children[0]];
  assert.equal(pageColumn.type, 'Column');
  const [scrollSlot, ...rest] = pageColumn.children;
  assert.deepEqual(rest, [], 'the bar is no longer inside the body');
  assert.equal(document.widgets[scrollSlot].type, 'Expanded');
  assert.equal(document.widgets[document.widgets[scrollSlot].children[0]].type, 'SingleChildScrollView');
  const partId = document.widgets[page.rootId].children.find((id) => document.widgets[id].type === 'BottomBar')!;
  const part = document.widgets[partId];
  // The bar has no drawn content, so its safe area is on; its fill reaches the screen edge.
  assert.deepEqual([part.props.backgroundColor, part.props.safeArea], ['#ffffff', true]);
  const navId = part.children[0];
  assert.equal(document.widgets[navId].name, 'BottomNavigation');
  assert.deepEqual([document.widgets[navId].props.width, document.widgets[navId].props.height], [null, 82]);
  assert.ok(result.notes.some((note) => note.startsWith("Bottom navigation: became the page's bottom bar")));
  // The stock row band: margins 20 and 20, stretched, 15 pt below the avatar band that ends at 85.
  const band = widgets.find((widget) => widget.children.includes(Object.entries(document.widgets).find(([, w]) => w.name === 'StockRow')![0]))!;
  assert.deepEqual([band.props.paddingLeft, band.props.paddingRight, band.props.paddingTop, cardBox.props.width], [20, 20, 15, null]);
  // Vectors keep their curve; the gradient replaces the fill; the rotated line becomes a vertical path.
  const sparkline = widgets.find((widget) => widget.name === 'Sparkline')!;
  assert.equal(sparkline.props.pathData, 'M1 21 C1 21 21 11 31 6 L61 1');
  assert.ok(parsePath(sparkline.props.pathData));
  assert.equal(widgets.find((widget) => widget.name === 'ChartArea')!.props.gradient, 'linear');
  const line = widgets.find((widget) => widget.name === 'MarkerLine')!;
  assert.deepEqual([line.props.width, line.props.height], [1, 41]); // 40 plus half the 1 pt stroke at each end
  assert.equal(widgets.find((widget) => widget.name === 'Avatar')!.props.asset, 'assets/vibeforge/abc.png');
  assert.ok(!widgets.some((widget) => widget.name === 'Hidden'));
  // Dashes are carried over, not reported as drawn solid.
  assert.equal(line.props.dashPattern, '4 4');
  assert.equal(line.props.strokeCap, 'butt');
  assert.ok(!result.notes.some((note) => note.includes('Marker line: dashed')));
  assert.deepEqual(result.instances.map((instance) => instance.componentId), ['main'], 'the instance is reported for component sharing');

  const dart = generate(document).map((file) => file.content).join('\n');
  assert.match(dart, /fontFamily: 'Avenir Next', height: 1\.2/);
  assert.match(dart, /strokeCap: StrokeCap\.butt,\s*dash: const \[4\.0, 4\.0\],/);
  assert.match(dart, /static Path dashed\(Path source, List<double> lengths\)/);
  assert.match(dart, /CustomPaint\([\s\S]*?painter: VectorPainter\(\s*path: Path\(\)\.\.moveTo\(1\.0, 21\.0\)\.\.cubicTo\(1\.0, 21\.0, 21\.0, 11\.0, 31\.0, 6\.0\)\.\.lineTo\(61\.0, 1\.0\)/);
  assert.match(dart, /ClipRRect\(\s*borderRadius: BorderRadius\.circular\(22\.5\),\s*child: Image\.asset\(\s*'assets\/vibeforge\/abc\.png'/);
  assert.match(dart, /class VectorPainter extends CustomPainter/);
  assert.match(dart, /bottomNavigationBar: Material\(\s*key: const ValueKey\('vf:[^']+'\),\s*color: const Color\(0xFFFFFFFF\),\s*child: SafeArea\(top: false, child: Container\(/);

  // A bar drawn with room below its content for the home indicator keeps that room instead of adding the inset.
  const tall = layer('tallNav', { kind: 'frame', name: 'Tab bar', x: 0, y: 729, width: 375, height: 83, fill: '#f5f5f5' }, screen);
  const item = layer('item', { kind: 'text', name: 'Item', x: 20, y: 6, width: 60, height: 40, text: 'Home' }, tall);
  const roomy = convertFrame({ nodes: [screen, item, tall, card, name, price], frameId: 'screen' }, { route: '/r', assets: new Map(), newId: ids() });
  const roomyDoc = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), roomy.operations);
  const roomyPart = Object.values(roomyDoc.widgets).find((widget) => widget.type === 'BottomBar')!;
  assert.deepEqual([roomyPart.props.backgroundColor, roomyPart.props.safeArea], ['#f5f5f5', false]);
  assert.ok(roomy.notes.some((note) => note.includes('already leaves 37 pt below for the home indicator')));
  // Keeping design positions leaves the bar where it was drawn.
  const fixed = convertFrame({ nodes, frameId: 'screen' }, { route: '/f', assets: new Map(), newId: ids(), choices: { layout: 'fixed' } });
  assert.equal(fixed.operations.filter((operation) => operation.type === 'insertTree').length, 1);
});

test('paths, routes and invalid path data', () => {
  assert.equal(pathData([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], true), 'M0 0 L10 0 L10 10 Z');
  assert.equal(routeFor('Live Chart', new Set(['/live-chart'])), '/live-chart-2');
  assert.equal(routeFor('💰', new Set()), '/page');
  assert.equal(parsePath('L0 0'), undefined);
  assert.equal(parsePath('M0 0 Q1 1 2 2'), undefined);
  assert.equal(parsePath('M0 0 L1'), undefined);
  assert.deepEqual(parsePath('M0,0 C1 2 3 4 5 6 Z'), [{ op: 'M', x: 0, y: 0 }, { op: 'C', x1: 1, y1: 2, x2: 3, y2: 4, x: 5, y: 6 }, { op: 'Z' }]);
});

test('content running into a fixed frame’s padding shrinks that padding; content larger than the frame is reported', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Deposit', x: 0, y: 0, width: 375, height: 812 });
  const card = layer('card', {
    kind: 'frame', name: 'Method card', x: 20, y: 100, width: 333, height: 111,
    layout: { direction: 'horizontal', gap: 14, padding: [15, 48, 15, 15], primaryAlign: 'start', counterAlign: 'start' },
  }, screen);
  const text = layer('text', { kind: 'frame', name: 'Text', x: 71, y: 15, width: 214, height: 84 }, card);
  const wide = layer('wide', {
    kind: 'frame', name: 'Too small', x: 20, y: 300, width: 100, height: 40,
    layout: { direction: 'horizontal', gap: 0, padding: [0, 0, 0, 0], primaryAlign: 'start', counterAlign: 'start' },
  }, screen);
  const inner = layer('inner', { kind: 'rectangle', name: 'Inner', x: 0, y: 0, width: 130, height: 40 }, wide);
  const result = convertFrame({ nodes: [screen, card, text, wide, inner], frameId: 'screen' }, { route: '/deposit', assets: new Map(), newId: ids() });
  const tree = result.operations.find((operation) => operation.type === 'insertTree');
  assert.ok(tree?.type === 'insertTree');
  const box = Object.values(tree.widgets).find((widget) => widget.name === 'MethodCard')!;
  // 15 + 84 = 99 of 111 - 15 = 96: 3 pt into the bottom padding, which becomes 12; the right side fits.
  assert.deepEqual([box.props.paddingTop, box.props.paddingRight, box.props.paddingBottom, box.props.paddingLeft], [15, 48, 12, 15]);
  assert.ok(result.notes.some((note) => note.includes('Method card: its content runs 3 pt into the bottom padding')));
  assert.ok(result.notes.some((note) => note.includes('Too small: its content is 30 pt larger than the frame')));
  // A 2 pt border: Flutter insets content by it, so every padding side gives way by 2.
  card.stroke = '#0a2fff';
  card.strokeWidth = 2;
  const bordered = convertFrame({ nodes: [screen, card, text, wide, inner], frameId: 'screen' }, { route: '/deposit', assets: new Map(), newId: ids() });
  const borderedTree = bordered.operations.find((operation) => operation.type === 'insertTree');
  assert.ok(borderedTree?.type === 'insertTree');
  const borderedBox = Object.values(borderedTree.widgets).find((widget) => widget.name === 'MethodCard')!;
  assert.deepEqual([borderedBox.props.paddingTop, borderedBox.props.paddingRight, borderedBox.props.paddingBottom, borderedBox.props.paddingLeft, borderedBox.props.borderWidth], [13, 46, 10, 13, 2]);
  const small = Object.values(tree.widgets).find((widget) => widget.name === 'TooSmall')!;
  assert.equal(small.props.padding, 0);
});

test('keeping design positions and the drawn status bar is a review choice', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Home', x: 0, y: 0, width: 375, height: 812 });
  const status = layer('status', { kind: 'frame', name: 'Status bar', x: 0, y: 0, width: 375, height: 44 }, screen);
  const nav = layer('nav', { kind: 'frame', name: 'Bottom navigation', x: 0, y: 730, width: 375, height: 82 }, screen);
  const avatar = layer('avatar', { kind: 'rectangle', name: 'Avatar', x: 300, y: 60, width: 45, height: 45 }, screen);
  const result = convertFrame({ nodes: [screen, status, nav, avatar], frameId: 'screen' }, { route: '/home', assets: new Map(), newId: ids(), choices: { layout: 'fixed', statusBar: 'keep' } });
  const document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const page = document.pages.find((entry) => entry.id === result.pageId)!;
  assert.equal(document.widgets[page.rootId].props.safeArea, false);
  const placed = (name: string) => {
    const id = Object.entries(document.widgets).find(([, widget]) => widget.name === name)![0];
    return Object.values(document.widgets).find((widget) => widget.type === 'Positioned' && widget.children[0] === id)!.props;
  };
  const navPlace = placed('BottomNavigation');
  assert.deepEqual([navPlace.left, navPlace.right, navPlace.bottom, navPlace.top, navPlace.width], [0, 0, 0, null, null]);
  assert.deepEqual([placed('StatusBar').top, placed('StatusBar').height], [0, 44]);
  // The avatar sits right of centre, so it keeps its distance from the right edge on wider screens.
  assert.deepEqual([placed('Avatar').right, placed('Avatar').left, placed('Avatar').width], [30, null, 45]);
  assert.ok(result.notes.some((note) => note.includes('kept as content')));
});

test('layers keep their place when the parent width changes', () => {
  assert.equal(horizontalAnchor(19, 338, 375, false), 'stretch');
  assert.equal(horizontalAnchor(10, 300, 375, true), 'left', 'fixed artwork is not stretched');
  assert.equal(horizontalAnchor(96, 184, 375, false), 'center');
  assert.equal(horizontalAnchor(309, 45, 375, false), 'right');
  assert.equal(horizontalAnchor(27, 20, 375, false), 'left');
});

test('a status bar is found in a frame placed anywhere on the canvas, and a row wider than the screen scrolls sideways', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Live Chart', x: 605, y: 0, width: 375, height: 812 });
  // Design Studio reports canvas positions in x and y; the conversion reads positions from the transforms.
  const status = { ...layer('status', { kind: 'instance', name: 'Status bar', x: 0, y: 0, width: 375, height: 44 }, screen), x: 605 };
  const tabs = [[19, 106], [135, 92], [236, 93], [337, 93]].map(([x, width], index) =>
    layer(`tab${index}`, { kind: 'frame', name: 'Tab', x, y: 551, width, height: 37, fill: '#f5f6fa' }, screen));
  const result = convertFrame({ nodes: [screen, status, ...tabs], frameId: 'screen' }, { route: '/live-chart', assets: new Map(), newId: ids() });
  const document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const page = document.pages.find((entry) => entry.id === result.pageId)!;
  assert.equal(document.widgets[page.rootId].props.safeArea, true);
  const widgets = Object.values(document.widgets);
  const sideways = widgets.find((widget) => widget.type === 'SingleChildScrollView' && widget.props.direction === 'horizontal')!;
  const row = document.widgets[sideways.children[0]];
  assert.equal(row.props.mainAxisSize, 'min');
  assert.ok(!row.children.some((id) => document.widgets[id].type === 'Expanded'), 'tabs keep their design widths');
  assert.deepEqual(widgets.filter((widget) => widget.name?.startsWith('Tab')).map((widget) => widget.props.width), [106, 92, 93, 93]);
  assert.ok(result.notes.some((note) => note.includes('Tab: wider than the screen in the design (430 of 375 pt)')));
});

test('a chart wider than most of the screen stretches with it: Fit is "width" and the painter scales its path', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Live Chart', x: 0, y: 0, width: 375, height: 812 });
  const chart = layer('chart', {
    kind: 'vector', name: 'Chart line', x: 5, y: 257, width: 365, height: 192, stroke: '#16a34a', strokeWidth: 2,
    path: [{ x: 0, y: 192 }, { x: 180, y: 40 }, { x: 365, y: 0 }],
  }, screen);
  const icon = layer('icon', { kind: 'vector', name: 'Trend', x: 30, y: 600, width: 20, height: 12, stroke: '#16a34a', path: [{ x: 0, y: 12 }, { x: 20, y: 0 }] }, screen);
  const result = convertFrame({ nodes: [screen, chart, icon], frameId: 'screen' }, { route: '/live-chart', assets: new Map(), newId: ids() });
  const document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const widgets = Object.values(document.widgets);
  assert.equal(widgets.find((widget) => widget.name === 'ChartLine')!.props.fit, 'width');
  assert.equal(widgets.find((widget) => widget.name === 'Trend')!.props.fit, 'none', 'small artwork keeps its size');
  const dart = generate(document).map((file) => file.content).join('\n');
  assert.match(dart, /SizedBox\([\s\S]*?width: double\.infinity,\s*height: 194\.0,\s*child: CustomPaint\(\s*size: Size\.infinite,\s*painter: VectorPainter\([\s\S]*?designSize: const Size\(367\.0, 194\.0\)/);
  assert.match(dart, /this\.path\.transform\(Matrix4\.diagonal3Values\(size\.width \/ design\.width, size\.height \/ design\.height, 1\)\.storage\)/);
});

test('any layout or display widget can navigate On tap: a converted card row opens another page', async () => {
  const { checkDocument } = await import('./flutter-builder/logic.ts').then((logic) => ({ checkDocument: (logic as Record<string, unknown>).checkDocument }));
  const screen = layer('screen', { kind: 'frame', name: 'Home', x: 0, y: 0, width: 375, height: 812 });
  const card = layer('card', { kind: 'frame', name: 'Stock row', x: 19, y: 100, width: 338, height: 70, fill: '#f5f6fa' }, screen);
  const ids2 = ids();
  const home = convertFrame({ nodes: [screen, card], frameId: 'screen' }, { route: '/home', assets: new Map(), newId: ids2 });
  const detail = convertFrame({ nodes: [{ ...screen, name: 'Live Chart' }], frameId: 'screen' }, { route: '/live-chart', assets: new Map(), newId: ids2 });
  let document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), [...home.operations, ...detail.operations]);
  const cardId = Object.entries(document.widgets).find(([, widget]) => widget.name === 'StockRow')![0];
  document = applyOperations(document, [{ type: 'setActions', id: cardId, trigger: 'onTap', actions: [{ type: 'navigate', page: detail.pageId }] }]);
  if (typeof checkDocument === 'function') assert.deepEqual((checkDocument as (d: unknown) => unknown[])(document).filter((issue) => JSON.stringify(issue).includes(cardId)), []);
  const dart = generate(document).map((file) => file.content).join('\n');
  assert.match(dart, /Semantics\(\s*button: true,\s*child: GestureDetector\(\s*behavior: HitTestBehavior\.opaque,\s*onTap: \(\) \{\s*Navigator\.of\(context\)\.pushNamed\('\/live-chart'\);\s*\},\s*child: Container\(\s*key: const ValueKey\('vf:[^']+'\),/);
});

test('generated vector artwork lets taps through to the widgets under it', async () => {
  const { vectorPainterSource } = await import('./flutter-builder/dart.ts') as unknown as { vectorPainterSource?: string };
  const screen = layer('screen', { kind: 'frame', name: 'Home', x: 0, y: 0, width: 375, height: 812 });
  const line = layer('line', { kind: 'vector', name: 'Spark', x: 20, y: 100, width: 80, height: 20, path: [{ x: 0, y: 0 }, { x: 80, y: 20 }], stroke: '#00aa00', strokeWidth: 2 }, screen);
  const page = convertFrame({ nodes: [screen, line], frameId: 'screen' }, { route: '/home', assets: new Map(), newId: ids() });
  const document = applyOperations(createDocument('Finance', (() => { let n = 0; return () => `doc${++n}`; })()), page.operations);
  const vectors = generate(document).find((file) => file.path.endsWith('vectors.dart'))!.content;
  assert.equal(vectorPainterSource, undefined);
  assert.match(vectors, /bool\? hitTest\(Offset position\) => false;/);
});

test('polygons and stars become closed vector paths through the corners Design Studio draws', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Badges', x: 0, y: 0, width: 375, height: 812 });
  const star = layer('star', { kind: 'star', name: 'Rating star', x: 20, y: 40, width: 40, height: 40, fill: '#f5b301', pointCount: 5, innerRadius: 0.4 }, screen);
  const triangle = layer('triangle', { kind: 'polygon', name: 'Play', x: 100, y: 40, width: 30, height: 30, stroke: '#0038ff', strokeWidth: 2 }, screen);
  const result = convertFrame({ nodes: [screen, star, triangle], frameId: 'screen' }, { route: '/badges', assets: new Map(), newId: ids() });
  assert.equal(result.notes.some((note) => /polygons and stars/.test(note)), false, 'nothing is reported as skipped');
  const document = applyOperations(createDocument('Shapes', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const widgets = Object.values(document.widgets);
  const starPath = widgets.find((widget) => widget.name === 'RatingStar')!;
  const playPath = widgets.find((widget) => widget.name === 'Play')!;
  assert.equal(starPath.type, 'VectorPath');
  assert.equal(starPath.props.fillColor, '#f5b301');
  // Ten corners (five points, five inner corners), closed; the first is the top point. The path is fitted to the
  // shape's own bounds, which are narrower than its 40 x 40 box because a five-point star does not reach the sides.
  const starData = String(starPath.props.pathData);
  assert.equal((starData.match(/[ML]/g) ?? []).length, 10);
  assert.match(starData, /^M19\.02 0 L23\.72 13\.53 .*Z$/);
  assert.deepEqual([starPath.props.width, starPath.props.height].map(Math.round), [38, 36]);
  // A polygon without a corner count is a triangle; its stroke pads its box.
  const playData = String(playPath.props.pathData);
  assert.equal((playData.match(/[ML]/g) ?? []).length, 3);
  assert.match(playData, /Z$/);
  assert.equal(playPath.props.strokeColor, '#0038ff');
  assert.equal(playPath.props.fillColor, null);
  assert.equal(parsePath(starData).length > 0, true);
  const dart = generate(document).map((file) => file.content).join('\n');
  assert.match(dart, /VectorPainter/);
});

test('rounded polygons and stars keep their rounded vertices in the Flutter path', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Rounded shapes', x: 0, y: 0, width: 375, height: 812 });
  const roundedStar = layer('rounded-star', { kind: 'star', name: 'Rounded star', x: 20, y: 40, width: 80, height: 80, fill: '#f5b301', pointCount: 5, innerRadius: 0.45, cornerRadius: 5 }, screen);
  const roundedPolygon = layer('rounded-polygon', { kind: 'polygon', name: 'Rounded polygon', x: 120, y: 40, width: 90, height: 70, stroke: '#0038ff', strokeWidth: 2, cornerRadius: 4 }, screen);
  const result = convertFrame({ nodes: [screen, roundedStar, roundedPolygon], frameId: 'screen' }, { route: '/rounded-shapes', assets: new Map(), newId: ids() });
  const document = applyOperations(createDocument('Rounded shapes', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const widgets = Object.values(document.widgets);
  const starData = String(widgets.find((widget) => widget.name === 'RoundedStar')!.props.pathData);
  const polygonData = String(widgets.find((widget) => widget.name === 'RoundedPolygon')!.props.pathData);
  assert.ok((starData.match(/C/g) ?? []).length >= 5, starData);
  assert.ok((polygonData.match(/C/g) ?? []).length >= 3, polygonData);
  assert.match(starData, /Z$/);
  assert.match(polygonData, /Z$/);
});

test('every design shadow is converted, in order', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Cards', x: 0, y: 0, width: 375, height: 812 });
  const card = layer('card', { kind: 'rectangle', name: 'Card', x: 20, y: 40, width: 335, height: 80, fill: '#ffffff', cornerRadius: 12,
    shadows: [{ x: 0, y: 4, blur: 16, color: '#00000014' }, { x: 0, y: 1, blur: 2, color: '#0000000d' }] }, screen);
  const result = convertFrame({ nodes: [screen, card], frameId: 'screen' }, { route: '/cards', assets: new Map(), newId: ids() });
  assert.equal(result.notes.some((note) => /shadows is converted/.test(note)), false);
  const document = applyOperations(createDocument('Cards', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const widget = Object.values(document.widgets).find((entry) => entry.name === 'Card')!;
  assert.deepEqual([widget.props.shadowColor, widget.props.shadowBlur, widget.props.shadowOffsetY, widget.props.moreShadows], ['#00000014', 16, 4, '#0000000d 2 0 0 1']);
  assert.match(generate(document).map((file) => file.content).join('\n'), /BoxShadow\(\s*color: const Color\(0x0D000000\),\s*blurRadius: 2\.0/);
});

test('dashed borders keep their dashes, and rotated or flipped boxes turn about their centre', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Screen', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff' });
  const ticket = layer('ticket', { kind: 'rectangle', name: 'Ticket', x: 20, y: 40, width: 200, height: 80, cornerRadius: 12, stroke: '#16a34a', strokeWidth: 2, dash: [6, 3] }, screen);
  // A 100 × 40 card rotated 30° about its centre (150, 300), and a 60 × 20 tag mirrored horizontally at (40, 500).
  const radians = Math.PI / 6, cos = Math.cos(radians), sin = Math.sin(radians);
  const card = layer('card', { kind: 'rectangle', name: 'Tilted card', x: 0, y: 0, width: 100, height: 40, fill: '#859aff' }, screen);
  card.matrix = [cos, sin, -sin, cos, 150 - (cos * 50 - sin * 20), 300 - (sin * 50 + cos * 20)];
  const tag = layer('tag', { kind: 'text', name: 'Mirrored tag', x: 0, y: 0, width: 60, height: 20, text: 'NEW', fontSize: 14, flipX: true }, screen);
  tag.matrix = [-1, 0, 0, 1, 100, 500];
  const result = convertFrame({ nodes: [screen, ticket, card, tag], frameId: 'screen' }, { route: '/screen', assets: new Map(), newId: ids(), choices: { layout: 'fixed' } });
  const document = applyOperations(createDocument('Shapes', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const widgets = Object.entries(document.widgets);
  const named = (name: string) => widgets.find(([, widget]) => widget.name === name)!;
  const parentOf = (id: string) => widgets.find(([, widget]) => widget.children.includes(id))!;

  const [, ticketBox] = named('Ticket');
  assert.deepEqual([ticketBox.props.borderColor, ticketBox.props.borderWidth, ticketBox.props.borderDash], ['#16a34a', 2, '6 3']);
  assert.ok(!result.notes.some((note) => note.includes('dashed borders')));

  // The card keeps its 100 × 40 box centred where the design centres it, inside a 30° Transform.
  const [cardId] = named('TiltedCard');
  const [turnId, turn] = parentOf(cardId);
  assert.deepEqual([turn.type, turn.props.transformType, turn.props.rotate], ['Transform', 'rotate', 30]);
  const [, slot] = parentOf(turnId);
  assert.deepEqual([slot.type, slot.props.left, slot.props.top, slot.props.width, slot.props.height], ['Positioned', 100, 280, 100, 40]);

  // The mirrored tag is a horizontal mirror, not a 180° turn.
  const [tagId] = named('MirroredTagBox');
  const [, mirror] = parentOf(tagId);
  assert.deepEqual([mirror.type, mirror.props.transformType, mirror.props.scaleX, mirror.props.scaleY], ['Transform', 'scale', -1, 1]);
  assert.ok(!result.notes.some((note) => note.includes('rotation and flips')));

  const dart = generate(document).map((file) => file.content).join('\n');
  assert.match(dart, /CustomPaint\(\s*key: const ValueKey\('vf:\w+'\),\s*foregroundPainter: DashedBorderPainter\(\s*color: const Color\(0xFF16A34A\),\s*width: 2\.0,\s*borderRadius: BorderRadius\.circular\(12\.0\),\s*dash: const \[6\.0, 3\.0\],\s*\),\s*child: Container\(/);
  assert.match(dart, /class DashedBorderPainter extends CustomPainter/);
  assert.match(dart, /Transform\.rotate\([\s\S]*?angle: 0\.5235/);
  assert.match(dart, /Transform\.scale\([\s\S]*?scaleX: -1\.0,\s*scaleY: 1\.0/);
});

test('instances of one design component become one Builder component, with differing text and colors as parameters', () => {
  const screen = layer('screen', { kind: 'frame', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff', name: 'Watchlist' });
  const master = layer('master', { kind: 'component', x: 500, y: 0, width: 335, height: 64, name: 'Stock row' });
  const row = (id: string, y: number, symbol: string, price: string, fill: string | undefined = '#f5f7f9') => {
    const box = layer(id, { kind: 'instance', componentId: 'master', name: 'Stock row', x: 20, y, width: 335, height: 64, ...(fill && { fill }), cornerRadius: 10,
      layout: { direction: 'horizontal', gap: 16, padding: [12, 16, 12, 16], primaryAlign: 'spaceBetween', counterAlign: 'center' } }, screen);
    return [box,
      layer(`${id}-symbol`, { kind: 'text', name: 'Symbol', text: symbol, x: 16, y: 20, width: 80, height: 24, fontSize: 16 }, box),
      layer(`${id}-price`, { kind: 'text', name: 'Price', text: price, x: 220, y: 20, width: 100, height: 24, fontSize: 16 }, box)];
  };
  const nodes = [screen, master, ...row('a', 120, 'AAPL', '$152.87'), ...row('b', 200, 'MSFT', '$331.21'), ...row('c', 280, 'GOOG', '$152.87'), ...row('d', 360, 'TSLA', '$9.99', '#ff0000'), ...row('e', 440, 'AMZN', '$1.00', '')];
  const newId = ids();
  const base = createDocument('Finance', newId);
  const result = convertFrame({ nodes, frameId: 'screen' }, { route: '/watchlist', assets: new Map(), newId });
  assert.equal(result.instances.length, 5);
  const converted = applyOperations(base, result.operations);
  const shared = shareComponents(converted, result.instances, newId);
  assert.deepEqual(shared.components, ['StockRow']);
  const doc = applyOperations(converted, shared.operations);
  const component = doc.components!.find((entry) => entry.name === 'StockRow')!;
  assert.deepEqual(component.params?.map((param) => [param.name, param.initial]), [['stockrowColor', '#f5f7f9'], ['symbol', 'AAPL'], ['price', '$152.87']]);
  assert.equal(component.params?.[0].type, 'Color');
  const placed = Object.values(doc.widgets).filter((widget) => widget.type === 'ComponentInstance' && widget.props.component === component.id);
  assert.equal(placed.length, 4, 'the four rows with a fill are instances; the red fill is a Color argument');
  assert.deepEqual(placed.map((widget) => widget.name), ['StockRow', 'StockRow2', 'StockRow3', 'StockRow4'], 'instances keep the converted layer names');
  assert.deepEqual(placed.map((widget) => widget.args ?? {}).map((args) => Object.fromEntries(Object.entries(args).map(([k, v]) => [k, (v as { literal: string }).literal]))),
    [{}, { symbol: 'MSFT', price: '$331.21' }, { symbol: 'GOOG' }, { stockrowColor: '#ff0000', symbol: 'TSLA', price: '$9.99' }]);
  assert.match(shared.notes.join('\n'), /Stock row: 1 instance differs/);
  assert.ok(Object.values(doc.widgets).some((widget) => widget.type === 'Text' && widget.props.text === 'AMZN'), 'the row without a fill stays editable widgets');
  // The result generates a component class used three times.
  const files = generate(doc);
  const page = files.find((file) => file.path.endsWith('watchlist_page.dart'))!.content;
  assert.equal(page.match(/StockRowWidget\(/g)?.length, 4);
  assert.match(page, /stockrowColor: const Color\(0xFFFF0000\)/);
  const rowFile = files.find((file) => /stock_row/.test(file.path))!.content;
  assert.match(rowFile, /final Color stockrowColor;/);
  assert.match(rowFile, /color: stockrowColor/);
  assert.match(page, /symbol: 'MSFT',\s+price: '\\\$331\.21'/);
  assert.ok(files.some((file) => /stock_row/.test(file.path)));
});

test('a placed component takes On tap on the whole instance, unless the component has its own onTap callback', () => {
  const newId = ids();
  const doc0 = createDocument('Taps', newId);
  const column = doc0.widgets[doc0.pages[0].rootId].children[0];
  let doc = applyOperations(doc0, [
    { type: 'addPage', id: 'detail', rootId: 'detailRoot', name: 'Detail', route: '/detail' },
    { type: 'addWidget', id: 'card', widgetType: 'Container', parentId: column },
    { type: 'extractComponent', id: 'card', componentId: 'cardComponent', instanceId: 'placed', name: 'Card' },
    { type: 'setActions', id: 'placed', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail' }] },
  ]);
  const page = generate(doc).find((file) => file.path.endsWith('/home_page.dart'))!.content;
  assert.match(page, /Semantics\(\s+button: true,\s+child: GestureDetector\(\s+behavior: HitTestBehavior\.opaque,\s+onTap: \(\) \{\s+Navigator\.of\(context\)\.pushNamed\('\/detail'\);\s+\},\s+child: CardWidget\(/);
  // A component callback named onTap takes over: the instance handles the callback instead of wrapping it.
  doc = applyOperations(doc, [{ type: 'setComponentCallbacks', id: 'cardComponent', callbacks: [{ name: 'onTap' }] }]);
  const handled = generate(doc).find((file) => file.path.endsWith('/home_page.dart'))!.content;
  assert.doesNotMatch(handled, /GestureDetector/);
  assert.match(handled, /CardWidget\([\s\S]*onTap: \(\)/);
  assert.throws(() => applyOperations(doc0, [{ type: 'addWidget', id: 'c2', widgetType: 'Container', parentId: column }, { type: 'extractComponent', id: 'c2', componentId: 'k', instanceId: 'i', name: 'Box' }, { type: 'setActions', id: 'i', trigger: 'onLongPress', actions: [{ type: 'back' }] }]), /onLongPress|trigger|event/i);
});

test('spacing-only wrappers fold into their child Container as margin; meaningful wrappers stay', () => {
  const box = (props: Record<string, PropValue>, children: string[] = [], extra: Partial<Widget> = {}): Widget => ({ type: 'Container', props: propsFor('Container', props), children, ...extra });
  const widgets: Record<string, Widget> = {
    root: { type: 'Column', props: propsFor('Column', {}), children: ['pad', 'aligned', 'named', 'instancePad', 'marginPad', 'twice'] },
    pad: box({ padding: 0, paddingTop: 20, paddingLeft: 8 }, ['card']),
    card: box({ width: 200, color: '#0038FF', borderRadius: 16 }, [], { name: 'Card' }),
    aligned: box({ padding: 4, alignment: 'topLeft' }, ['a1']), a1: box({ height: 10 }),
    named: box({ padding: 4 }, ['n1'], { name: 'Slot' }), n1: box({ height: 10 }),
    instancePad: box({ padding: 4 }, ['inst']), inst: box({ height: 10 }, [], { name: 'StockRow' }),
    marginPad: box({ padding: 4 }, ['m1']), m1: box({ margin: 2 }),
    twice: box({ padding: 0, paddingTop: 6 }, ['twiceInner']), twiceInner: box({ padding: 0, paddingLeft: 3 }, ['leaf']), leaf: box({ color: '#FFFFFF' }),
  };
  assert.equal(foldSpacingWrappers(widgets, 'root', new Set(['inst'])), 2);
  assert.deepEqual(widgets.root.children, ['card', 'aligned', 'named', 'instancePad', 'marginPad', 'twiceInner']);
  assert.equal(widgets.pad, undefined);
  assert.deepEqual([widgets.card.props.marginTop, widgets.card.props.marginRight, widgets.card.props.marginBottom, widgets.card.props.marginLeft], [20, 0, 0, 8]);
  assert.equal(widgets.card.props.width, 200);
  assert.equal(widgets.card.name, 'Card');
  // Kept: an aligned wrapper, a named one, one around a component instance, one around a child with its own margin.
  for (const id of ['aligned', 'named', 'instancePad', 'marginPad']) assert.ok(widgets[id], id);
  // Two spacing wrappers in a row: the outer folds into the inner, which then has margin and so stays (its padding
  // sits inside it, around its own child).
  assert.equal(widgets.twice, undefined);
  assert.deepEqual([widgets.twiceInner.props.marginTop, widgets.twiceInner.props.paddingLeft], [6, 3]);
  assert.deepEqual(widgets.twiceInner.children, ['leaf']);
});

test('a layer becomes the widget the user chooses, the choice is kept by layer ID, and nothing is mapped without one', () => {
  const screen = layer('screen', { kind: 'frame', name: 'Pay', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff' });
  const buy = layer('buy', { kind: 'frame', name: 'Buy button', x: 20, y: 400, width: 335, height: 50, fill: '#0038ff', cornerRadius: 12 }, screen);
  const buyText = layer('buyText', { kind: 'text', name: 'Label', x: 120, y: 15, width: 95, height: 20, text: 'Buy  Stock', fontSize: 15, fontWeight: 600, fill: '#ffffff' }, buy);
  const chip = layer('chip', { kind: 'frame', name: 'Box', x: 20, y: 330, width: 335, height: 48, stroke: '#cccccc' }, screen);
  const chipText = layer('chipText', { kind: 'text', name: 'Hint', x: 12, y: 14, width: 95, height: 20, text: 'Email', fontSize: 14 }, chip);
  const toggle = layer('toggle', { kind: 'frame', name: 'Alerts', x: 20, y: 260, width: 51, height: 31, cornerRadius: 16, fill: '#16a34a' }, screen);
  const knob = layer('knob', { kind: 'ellipse', name: 'Knob', x: 22, y: 2, width: 27, height: 27, fill: '#ffffff' }, toggle);
  const chart = layer('chart', { kind: 'vector', name: 'Price chart', x: 20, y: 60, width: 300, height: 100, stroke: '#16a34a', strokeWidth: 2, path: [{ x: 0, y: 100 }, { x: 100, y: 40 }, { x: 200, y: 60 }, { x: 300, y: 0 }] }, screen);
  const rule = layer('rule', { kind: 'rectangle', name: 'Separator', x: 20, y: 200, width: 335, height: 1, fill: '#eeeeee' }, screen);
  const art = layer('art', { kind: 'rectangle', name: 'Art', x: 20, y: 600, width: 100, height: 100, fill: '#123456' }, screen);
  const nodes = [screen, buy, buyText, chip, chipText, toggle, knob, chart, rule, art];

  const found = mappableLayers(nodes, 'screen');
  assert.deepEqual(found.map((entry) => [entry.name, entry.options, entry.suggested]), [
    ['Buy button', ['button', 'textField', 'omit'], 'button'], ['Box', ['button', 'textField', 'omit'], undefined], ['Alerts', ['switch', 'omit'], 'switch'],
    ['Price chart', ['lineChart', 'omit'], 'lineChart'], ['Separator', ['divider', 'omit'], 'divider'],
  ]);
  const convert = (roles?: Parameters<typeof convertFrame>[1]['choices']) => {
    const result = convertFrame({ nodes, frameId: 'screen' }, { route: '/pay', assets: new Map(), newId: ids(), choices: roles });
    return { result, document: applyOperations(createDocument('Pay', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations) };
  };
  const drawn = Object.values(convert().document.widgets).map((widget) => widget.type);
  assert.ok(!drawn.some((type) => ['Button', 'TextField', 'Switch', 'LineChart', 'Divider'].includes(type)), 'suggestions are not applied by themselves');

  for (const layout of ['responsive', 'fixed'] as const) {
    const { result, document } = convert({ layout, roles: { buy: 'button', chip: 'textField', toggle: 'switch', chart: 'lineChart', rule: 'divider', art: 'omit' } });
    const of = (type: string) => Object.values(document.widgets).find((widget) => widget.type === type)!;
    const button = of('Button').props;
    assert.deepEqual([button.label, button.backgroundColor, button.foregroundColor, button.borderRadius, button.fontWeight], ['Buy Stock', '#0038ff', '#ffffff', 12, 'w600']);
    assert.deepEqual([of('TextField').props.label, of('TextField').props.keyboardType], ['Email', 'emailAddress']);
    assert.deepEqual([of('Switch').props.initialValue, of('Switch').props.activeTrackColor], [true, '#16a34a']);
    assert.equal(of('LineChart').props.values, '0 60 40 100');
    assert.equal(of('Divider').props.color, '#eeeeee');
    assert.ok(!Object.values(document.widgets).some((widget) => widget.name === 'Art'));
    assert.ok(result.notes.some((note) => note.startsWith('Price chart: became a Line chart with 4 points')));
    const dart = generate(document).map((file) => file.content).join('\n');
    assert.match(dart, /FilledButton\(/);
    assert.match(dart, /TextField\(|TextFormField\(/);
  }

  let saved = applyOperations(convert().document, [{ type: 'setDesignMappings', designId: 'design-1', mappings: { buy: 'button', chip: 'textField' } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)).designMappings, { 'design-1': { buy: 'button', chip: 'textField' } });
  saved = applyOperations(saved, [{ type: 'setDesignMappings', designId: 'design-1', mappings: { buy: null, chip: null } }]);
  assert.equal(saved.designMappings, undefined);
  assert.throws(() => applyOperations(saved, [{ type: 'setDesignMappings', designId: 'd', mappings: { x: 'rocket' as never } }]), /layer choice is invalid/);
});

/** Converts layers inside one 375 px screen and returns the applied document with its notes. */
function converted(build: (screen: DesignNode) => DesignNode[], frame: Partial<DesignNode> = {}) {
  const screen = layer('screen', { kind: 'frame', name: 'Drawn', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff', ...frame });
  const result = convertFrame({ nodes: [screen, ...build(screen)], frameId: 'screen' }, { route: '/drawn', assets: new Map([['abc', 'assets/vibeforge/abc.png']]), newId: ids() });
  let n = 0;
  const document = applyOperations(createDocument('App', () => `doc${++n}`), result.operations);
  const named = (name: string) => Object.values(document.widgets).find((widget) => widget.name === name)!;
  const code = generate(document).find((file) => file.path.includes('/pages/drawn'))!.content;
  return { document, notes: result.notes, named, code, child: (widget: Widget, index = 0) => document.widgets[widget.children[index]] };
}
const auto = (layout: Partial<NonNullable<DesignNode['layout']>>): DesignNode['layout'] => ({ direction: 'horizontal', gap: 8, padding: [10, 10, 10, 10], primaryAlign: 'start', counterAlign: 'start', ...layout });

test('a baseline row gets its text baseline, and layers without text are named in the report', () => {
  const { named, child, notes, code } = converted((screen) => {
    const row = layer('row', { kind: 'frame', name: 'Price row', x: 0, y: 100, width: 375, height: 60, layout: auto({ counterAlign: 'baseline' }) }, screen);
    const column = layer('column', { kind: 'frame', name: 'Stacked', x: 0, y: 300, width: 375, height: 60, layout: auto({ direction: 'vertical', counterAlign: 'baseline' }) }, screen);
    return [row, layer('big', { kind: 'text', name: 'Big', x: 10, y: 10, width: 80, height: 40, text: '$12', fontSize: 32 }, row), layer('dot', { kind: 'rectangle', name: 'Dot', x: 98, y: 30, width: 8, height: 8, fill: '#ff0000' }, row),
      column, layer('line', { kind: 'text', name: 'Line', x: 10, y: 10, width: 80, height: 20, text: 'a' }, column)];
  });
  assert.equal(child(named('PriceRow')).props.crossAxisAlignment, 'baseline');
  assert.match(code, /crossAxisAlignment: CrossAxisAlignment\.baseline,\s*textBaseline: TextBaseline\.alphabetic/);
  assert.ok(notes.some((note) => note.startsWith('Price row: its row lines up text baselines. Dot rests')), notes.join('\n'));
  assert.equal(child(named('Stacked')).props.crossAxisAlignment, 'start');
});

test('a grid becomes rows of equal cells and a wrapping row becomes a Wrap', () => {
  const { named, child, document } = converted((screen) => {
    const grid = layer('grid', { kind: 'frame', name: 'Grid', x: 0, y: 100, width: 375, height: 120, layout: auto({ columns: 2, counterGap: 12, primaryAlign: 'center', counterAlign: 'center' }) }, screen);
    const wrap = layer('wrap', { kind: 'frame', name: 'Tags', x: 0, y: 300, width: 375, height: 80, layout: auto({ wrap: true, counterGap: 6 }) }, screen);
    const cell = (id: string, x: number, y: number, fields: Partial<DesignNode> = {}) => layer(id, { kind: 'rectangle', name: id, x, y, width: 100, height: 40, fill: '#eeeeee', ...fields }, grid);
    return [grid, cell('A', 10, 10, { horizontalSizing: 'fill' }), cell('B', 190, 10), cell('C', 10, 62), wrap, layer('tag', { kind: 'rectangle', name: 'Tag', x: 10, y: 10, width: 90, height: 24, fill: '#dddddd', horizontalSizing: 'fill' }, wrap)];
  });
  const rows = child(named('Grid'));
  assert.deepEqual([rows.type, rows.props.spacing, rows.children.length], ['Column', 12, 2]);
  const [first, second] = rows.children.map((id) => document.widgets[id]);
  assert.deepEqual([first.type, first.props.spacing, first.props.crossAxisAlignment, ...first.children.map((id) => document.widgets[id].type)], ['Row', 8, 'center', 'Expanded', 'Expanded']);
  assert.equal(child(child(first), 0).name, 'A', 'a filling child takes its cell');
  assert.deepEqual([child(child(first, 1)).type, child(child(first, 1)).props.alignment], ['Align', 'topCenter']);
  assert.equal(child(second, 1).type, 'Spacer', 'an empty cell keeps the columns equal');
  const tags = child(named('Tags'));
  assert.deepEqual([tags.type, tags.props.spacing, tags.props.runSpacing, child(tags).name, child(tags).props.width], ['Wrap', 8, 6, 'Tag', 90]);
});

test('stacked fills mix into one where that looks the same, and become layers or a report line otherwise', () => {
  const fade = { angle: 0, stops: [{ color: '#00000000', position: 0 }, { color: '#000000', position: 1 }] };
  const { named, child, notes } = converted((screen) => {
    const box = (id: string, y: number, fields: Partial<DesignNode>) => layer(id, { kind: 'rectangle', name: id, x: 20, y, width: 100, height: 40, fill: '#ffffff', ...fields }, screen);
    return [
      box('Mixed', 50, { extraFills: [{ fill: '#00000080' }] }), box('Covered', 100, { extraFills: [{ fill: '#ff0000' }, { fill: '#00ff00', hidden: true }] }),
      box('Layered', 150, { cornerRadius: 10, stroke: '#000000', strokeWidth: 2, extraFills: [{ gradient: fade }] }),
      box('Tinted', 200, { fill: null, gradient: { angle: 0, stops: [{ color: '#ffffff', position: 0 }, { color: '#000000', position: 1 }] }, extraFills: [{ fill: '#ff000080' }] }),
      box('Photo', 250, { assetId: 'abc', imageCrop: { zoom: 2, x: 0.25, y: 1 } }), box('Shaded', 300, { assetId: 'abc', extraFills: [{ fill: '#00000080' }] }),
      layer('title', { kind: 'text', name: 'Title', x: 20, y: 350, width: 200, height: 24, text: 'hi there', textCase: 'upper', fill: '#111111', extraFills: [{ gradient: fade }], letterSpacing: 1, blendMode: 'multiply' }, screen),
    ];
  });
  assert.equal(named('Mixed').props.color, '#7f7f7f');
  assert.deepEqual([named('Covered').props.color, named('Covered').children.length], ['#ff0000', 0]);
  assert.deepEqual([named('Layered').props.color, child(named('Layered')).props.gradient, child(named('Layered')).props.borderRadius], ['#ffffff', 'linear', 8]);
  assert.equal(named('Tinted').props.gradientStops, '#ff7f7f 0\n#800000 1');
  assert.deepEqual(['zoom', 'focusX', 'focusY'].map((name) => named('Photo').props[name]), [2, 0.25, 1]);
  const stack = child(named('Shaded'));
  assert.deepEqual([stack.type, child(child(stack)).type, child(child(stack, 1)).props.color], ['Stack', 'Image', '#00000080']);
  assert.equal(named('Title').props.text, 'HI THERE');
  const title = notes.find((note) => note.startsWith('Title:'))!;
  for (const part of ['a fill above the first is left out', 'letter spacing', 'multiply blend mode']) assert.ok(title.includes(part), title);
});

test('a crop generates a scaled, clipped image around its focus point', () => {
  const { code } = converted((screen) => [layer('photo', { kind: 'rectangle', name: 'Photo', x: 20, y: 50, width: 100, height: 80, assetId: 'abc', imageCrop: { zoom: 2, x: 0.25, y: 1 } }, screen)]);
  assert.match(code, /ClipRect\(\s*child: Transform\.scale\(\s*scale: 2(\.0)?,\s*alignment: const Alignment\(-0\.5, 1(\.0)?\),\s*child: Image\.asset\(/);
});

test('an image behind content stays behind it, a combined shape keeps its outline, and masks and effects are reported', () => {
  const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
  const { named, child, notes } = converted((screen) => {
    const card = layer('card', { kind: 'frame', name: 'Card', x: 0, y: 100, width: 375, height: 100, assetId: 'abc', layout: auto({}) }, screen);
    return [card, layer('label', { kind: 'text', name: 'Label', x: 10, y: 10, width: 80, height: 20, text: 'On photo' }, card),
      layer('ring', { kind: 'boolean', name: 'Ring', x: 20, y: 300, width: 40, height: 40, fill: '#222222', contours: [square(0, 0, 40), square(10, 10, 20)], fillRule: 'evenodd' }, screen),
      layer('mask', { kind: 'ellipse', name: 'Mask', x: 20, y: 400, width: 40, height: 40, fill: '#000000', isMask: true }, screen),
      layer('glow', { kind: 'rectangle', name: 'Glow', x: 20, y: 500, width: 40, height: 40, fill: '#ffffff', shadows: [{ x: 0, y: 0, blur: 4, color: '#000000', inner: true }, { x: 0, y: 2, blur: 4, spread: 3, color: '#111111' }], gradient: { kind: 'angular', angle: 0, stops: [{ color: '#ffffff', position: 0 }, { color: '#000000', position: 1 }] } }, screen)];
  });
  const stack = child(named('Card'));
  assert.deepEqual([stack.type, stack.props.fit, child(child(stack)).type, child(child(stack, 1)).type], ['Stack', 'passthrough', 'Image', 'Row']);
  assert.equal(String(named('Ring').props.pathData).match(/M/g)?.length, 2);
  assert.equal(named('Mask'), undefined);
  assert.deepEqual([named('Glow').props.shadowColor, named('Glow').props.shadowSpread], ['#111111', 3]);
  for (const part of ['Ring: overlapping parts', 'Mask: a mask is not converted', 'its angular gradient is linear', 'inner shadow']) assert.ok(notes.some((note) => note.includes(part)), `${part}\n${notes.join('\n')}`);
});

test('a frame that clips its content cuts in Flutter only where something sticks out', () => {
  const { named, child, code } = converted((screen) => {
    const frame = (id: string, y: number, fields: Partial<DesignNode> = {}) => layer(id, { kind: 'frame', name: id, x: 20, y, width: 200, height: 100, fill: '#eeeeee', clipsContent: true, ...fields }, screen);
    const box = (id: string, parent: DesignNode, x: number, y: number, fields: Partial<DesignNode> = {}) => layer(id, { kind: 'rectangle', name: id, x, y, width: 60, height: 40, fill: '#3366ff', ...fields }, parent);
    const inside = frame('Inside', 40), side = frame('Side', 160), below = frame('Below', 280), round = frame('Round', 400, { cornerRadius: 24 }), open = frame('Open', 520, { clipsContent: false }), shade = frame('Shade', 640);
    return [inside, box('a', inside, 20, 20), side, box('b', side, 170, 20), below, box('c', below, 20, 80), round, box('d', round, 0, 0),
      open, box('e', open, 170, 20), shade, box('f', shade, 4, 20, { shadows: [{ color: '#00000040', blur: 12, x: 0, y: 2 }] as DesignNode['shadows'] })];
  });
  const clip = (name: string) => named(name).props.clipContent;
  assert.deepEqual(['Inside', 'Side', 'Below', 'Round', 'Open', 'Shade'].map(clip), [false, true, true, true, false, true]);
  assert.equal(named('Below').props.height, 100, 'content below the edge does not make the frame taller');
  assert.equal(child(named('Below')).type, 'Stack');
  assert.match(code, /clipBehavior: Clip\.antiAlias/);
});

test('frames on the pages of linked libraries are not offered for import', () => {
  const own = layer('own', { kind: 'frame', x: 0, y: 0, width: 375, height: 812 });
  const inner = layer('inner', { kind: 'frame', x: 0, y: 0, width: 100, height: 100 }, own);
  const linked = layer('linked', { kind: 'component', pageId: 'library-1a2b', x: 0, y: 0, width: 100, height: 40 });
  const view = { document: { pages: [{ id: 'p', name: 'Screens' }, { id: 'library-1a2b', name: 'Kit' }] }, scene: { nodes: [own, inner, linked] } };
  assert.deepEqual(importableFrames(view).map(({ node, page }) => [node.id, page]), [['own', 'Screens']]);
});

test('the branches of a vector network are drawn, inside the bounds, and never filled', () => {
  const screen = layer('screen', { kind: 'frame', x: 0, y: 0, width: 375, height: 812 });
  const open = layer('open', {
    kind: 'vector', name: 'Arrow', x: 20, y: 20, width: 40, height: 40, stroke: '#111111', strokeWidth: 2,
    path: [{ x: 0, y: 20 }, { x: 40, y: 20 }], branches: [{ from: 1, points: [{ x: 60, y: 60 }] }],
  }, screen);
  const closed = layer('closed', {
    kind: 'vector', name: 'Kite', x: 20, y: 200, width: 40, height: 40, stroke: '#111111', strokeWidth: 2, fill: '#ff0000', closed: true,
    path: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 40 }], branches: [{ from: 0, to: 1, points: [{ x: 20, y: 20 }] }],
  }, screen);
  const result = convertFrame({ nodes: [screen, open, closed], frameId: 'screen' }, { route: '/net', assets: new Map(), newId: ids(), choices: { layout: 'fixed' } });
  const document = applyOperations(createDocument('Net', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
  const paths = Object.values(document.widgets).filter((widget) => widget.type === 'VectorPath');
  const byName = (name: string) => paths.find((widget) => widget.name === name)!;
  assert.equal(byName('Arrow').props.pathData, 'M1 1 L41 1 M41 1 L61 41');
  assert.equal(byName('Arrow').props.height, 42);
  assert.equal(String(byName('Kite').props.pathData).match(/M/g)!.length, 1);
  assert.equal(byName('Kite').props.fillColor, '#ff0000');
  assert.equal(byName('KiteBranches').props.fillColor, null);
  assert.equal(byName('KiteBranches').props.pathData, 'M1 1 L21 21 L41 1');
  assert.deepEqual([byName('KiteBranches').props.width, byName('KiteBranches').props.height], [byName('Kite').props.width, byName('Kite').props.height]);
  assert.doesNotThrow(() => generate(document));
});

test('design text wraps at its box width in Flutter, and text on a path is reported', () => {
  const screen = layer('screen', { kind: 'frame', x: 0, y: 0, width: 375, height: 812 });
  const fixed = layer('fixed', { kind: 'text', name: 'Body', x: 20, y: 20, width: 120, height: 60, text: 'Several words that need three lines', fontSize: 16, lineHeight: 20 }, screen);
  const around = layer('around', {
    kind: 'text', name: 'Badge', x: 20, y: 200, width: 80, height: 100, text: 'ROUND', fontSize: 16, lineHeight: 20, textPath: { start: 0 }, closed: true,
    path: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 100 }],
  }, screen);
  for (const layout of ['fixed', 'responsive'] as const) {
    const result = convertFrame({ nodes: [screen, fixed, around], frameId: 'screen' }, { route: '/text', assets: new Map(), newId: ids(), choices: { layout } });
    const document = applyOperations(createDocument('Text', (() => { let n = 0; return () => `doc${++n}`; })()), result.operations);
    const entry = (name: string) => Object.entries(document.widgets).find(([, widget]) => widget.name === name)!;
    // The width comes from the text's own box or from the Positioned around it.
    const widthOf = (name: string) => { for (let id = entry(name)[0]; id;) { const widget = document.widgets[id]; if (typeof widget.props.width === 'number') return widget.props.width; id = Object.entries(document.widgets).find(([, parent]) => parent.children.includes(id))?.[0] ?? ''; } };
    assert.equal(widthOf('Body'), 120, layout);
    assert.equal(entry('Body')[1].props.maxLines, null, layout);
    // Straight text keeps the room the path took, without cutting the text to one line.
    assert.equal(entry('BadgeBox')[1].props.paddingBottom, 80, layout);
    assert.equal(entry('Badge')[1].props.maxLines, null, layout);
    assert.ok(result.notes.some((note) => note.startsWith('Badge: ') && note.includes('follows a path')));
  }
});
