// Verify Flutter Builder output with the real Flutter SDK.
// Usage: node scripts/flutter-builder-verify.mjs [--keep]
// Creates a disposable Flutter app, writes generated code through the desktop adapter,
// then runs flutter analyze, dart format --set-exit-if-changed and a behavioral widget test.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applyOperations, createDocument, registry } from '../src/lib/flutter-builder/model.ts';
import { convertFrame } from '../src/lib/flutter-builder/from-design.ts';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';

const require = createRequire(import.meta.url);
const { makeFlutterBuilder, makeDartFormatter } = require('../desktop/flutter-builder.cjs');
const keep = process.argv.includes('--keep');
const flutter = process.env.FLUTTER ?? 'flutter';
const flutterOptions = process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(flutter)
  ? { shell: true, windowsHide: true }
  : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-verify-'));
const project = path.join(workspace, 'builder_fixture');

function run(command, args, cwd = project) {
  const started = Date.now();
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, ...flutterOptions });
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${output.slice(-6000)}`);
  console.log(`PASS ${command} ${args.join(' ')} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  return output;
}

let id = 0;
const next = () => `w${++id}`;

try {
  run(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web', '--project-name', 'builder_fixture', project], workspace);
  await fs.mkdir(path.join(project, 'assets', 'animations'), { recursive: true });
  await fs.writeFile(path.join(project, 'assets', 'animations', 'loading.json'), JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 30, w: 100, h: 100, nm: 'fixture', ddd: 0, assets: [], layers: [] }));
  const pubspec = await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8');
  await fs.writeFile(path.join(project, 'pubspec.yaml'), pubspec.replace('  uses-material-design: true', '  uses-material-design: true\n  assets:\n    - assets/animations/'));

  // One page uses every registry widget; a second page proves navigation and back.
  let document = createDocument('Fixture "Shop" $1', next);
  const home = document.pages[0];
  const column = document.widgets[home.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addPage', id: 'details', rootId: 'details-root', name: 'Order details', route: '/orders' },
    { type: 'updateProps', id: column, props: { crossAxisAlignment: 'stretch', spacing: 8 } },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: column, props: { text: "It's \"quoted\" $5\nline two", fontSize: 22, fontWeight: 'w700', color: '#1a237e', textAlign: 'center', maxLines: 2, overflow: 'ellipsis' } },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column, props: { mainAxisAlignment: 'spaceBetween', mainAxisSize: 'max' } },
    { type: 'addWidget', id: 'icon', widgetType: 'Icon', parentId: 'row', props: { icon: 'shopping_cart', size: 32, color: '#ff5722', semanticLabel: 'Cart' } },
    { type: 'addWidget', id: 'grow', widgetType: 'Expanded', parentId: 'row', props: { flex: 2 } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: 'grow', props: { height: 40, color: '#e8eaf6', borderRadius: 8, borderColor: '#3949ab', borderWidth: 2, padding: 4, margin: 2, alignment: 'center' } },
    { type: 'addWidget', id: 'boxText', widgetType: 'Text', parentId: 'box', props: { text: 'Boxed' } },
    { type: 'addWidget', id: 'plain', widgetType: 'Container', parentId: column, props: { width: 120, height: 8, color: '#00897b' } },
    { type: 'addWidget', id: 'edges', widgetType: 'Container', parentId: column, props: { width: 100, padding: 4, paddingTop: 10, paddingLeft: 12, marginRight: 6, color: '#ffe0b2', borderRadius: 4, borderRadiusTopLeft: 0, borderRadiusBottomRight: 12 } },
    { type: 'addWidget', id: 'edges-text', widgetType: 'Text', parentId: 'edges', props: { text: 'Edges' } },
    { type: 'addWidget', id: 'gap', widgetType: 'SizedBox', parentId: column, props: { height: 12 } },
    { type: 'addWidget', id: 'pad', widgetType: 'Padding', parentId: column, props: { padding: 16 } },
    { type: 'addWidget', id: 'center', widgetType: 'Center', parentId: 'pad' },
    { type: 'addWidget', id: 'image', widgetType: 'Image', parentId: 'center', props: { width: 120, height: 80, fit: 'contain', alignment: 'bottomRight', semanticLabel: 'Product' } },
    { type: 'addWidget', id: 'rule', widgetType: 'Divider', parentId: column, props: { thickness: 2 } },
    { type: 'addWidget', id: 'scroll', widgetType: 'SingleChildScrollView', parentId: column, props: { direction: 'horizontal' } },
    { type: 'addWidget', id: 'chips', widgetType: 'Row', parentId: 'scroll', props: { mainAxisSize: 'min' } },
    ...['elevated', 'filled', 'outlined', 'text'].map((variant) => ({ type: 'addWidget', id: `chip-${variant}`, widgetType: 'Button', parentId: 'chips', props: { variant, label: variant } })),
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { label: 'View order', action: 'navigate', route: 'details' } },
    { type: 'updateProps', id: 'details-root', props: { backgroundColor: '#fff8e1', showAppBar: true, appBarTitle: 'Order details', appBarDefaultButton: false, safeArea: false } },
    { type: 'addWidget', id: 'details-col', widgetType: 'Column', parentId: 'details-root', props: { mainAxisAlignment: 'center' } },
    { type: 'addWidget', id: 'details-text', widgetType: 'Text', parentId: 'details-col', props: { text: 'Order #42' } },
    { type: 'addWidget', id: 'media-image', widgetType: 'MediaDisplay', parentId: 'details-col', props: { mediaPath: 'https://example.com/fixture.jpg', mediaType: 'image', width: 180, height: 96, fit: 'contain', borderRadius: 8, semanticLabel: 'Fixture image' } },
    { type: 'addWidget', id: 'media-video', widgetType: 'MediaDisplay', parentId: 'details-col', props: { mediaPath: 'https://example.com/fixture.mp4', mediaType: 'auto', width: 180, height: 96 } },
    { type: 'addWidget', id: 'lottie', widgetType: 'LottieAnimation', parentId: 'details-col', props: { source: 'asset', path: 'assets/animations/loading.json', animationType: 'boomerang', autoAnimate: false, width: 120, height: 80, fit: 'contain', semanticLabel: 'Fixture loading animation' } },
    { type: 'addWidget', id: 'back', widgetType: 'Button', parentId: 'details-col', props: { label: 'Back', action: 'back', variant: 'outlined' } },
    // Page parameters: the plain On tap setting opens the page with defaults; a Navigate action passes typed values.
    { type: 'addVariable', scope: 'param', pageId: 'details', variable: { name: 'orderId', type: 'int', initial: 42 } },
    { type: 'addVariable', scope: 'param', pageId: 'details', variable: { name: 'note', type: 'String', initial: 'none' } },
    { type: 'addVariable', scope: 'param', pageId: 'details', variable: { name: 'ratio', type: 'double', initial: 1.5 } },
    { type: 'addVariable', scope: 'param', pageId: 'details', variable: { name: 'rush', type: 'bool', initial: false } },
    ...['orderId', 'note', 'ratio', 'rush'].flatMap((name) => [
      { type: 'addWidget', id: `details-${name}`, widgetType: 'Text', parentId: 'details-col' },
      { type: 'setBinding', id: `details-${name}`, prop: 'text', ref: { scope: 'param', name } },
    ]),
    // A fully styled button with an icon, and one disabled by a bound bool; the app theme is seeded and light.
    { type: 'addWidget', id: 'styled', widgetType: 'Button', parentId: 'details-col', props: { label: 'Buy', variant: 'elevated', icon: 'shopping_cart', backgroundColor: '#0038FF', foregroundColor: '#FFFFFF', fontSize: 16, fontWeight: 'w600', height: 52, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12, borderColor: '#001A80', borderWidth: 2, elevation: 0 } },
    { type: 'addWidget', id: 'locked', widgetType: 'Button', parentId: 'details-col', props: { label: 'Locked', variant: 'elevated', disabled: true, disabledBackgroundColor: '#E0E0E0', disabledForegroundColor: '#9E9E9E' } },
    { type: 'setTheme', theme: { seedColor: '#00897B', mode: 'light', colors: [{ name: 'cardFill', light: '#F5F6F8', dark: '#1B1E24' }, { name: 'ink', light: '#141414', dark: '#F2F4F7' }] } },
    { type: 'addWidget', id: 'go-args', widgetType: 'Button', parentId: 'chips', props: { label: 'Order 7' } },
    { type: 'setActions', id: 'go-args', trigger: 'onTap', actions: [{ type: 'navigate', page: 'details', args: { orderId: { literal: 7 }, note: { literal: 'Gift wrap' }, ratio: { literal: 0.25 }, rush: { literal: true } } }] },
    // A scrolling catalog page holds the layout widgets that need room.
    { type: 'addPage', id: 'catalog', rootId: 'catalog-root', name: 'Catalog', route: '/catalog' },
    { type: 'addWidget', id: 'catalog-scroll', widgetType: 'SingleChildScrollView', parentId: 'catalog-root' },
    { type: 'addWidget', id: 'catalog-col', widgetType: 'Column', parentId: 'catalog-scroll', props: { crossAxisAlignment: 'stretch', spacing: 4 } },
    // Theme colors that follow the mode, a tab bar whose views size to the selected tab, and a sparkline in a Row.
    { type: 'addWidget', id: 'themed-box', widgetType: 'Container', parentId: 'catalog-col', props: { height: 30, color: 'theme.cardFill' } },
    { type: 'addWidget', id: 'themed-text', widgetType: 'Text', parentId: 'themed-box', props: { text: 'Themed', color: 'theme.ink' } },
    { type: 'addWidget', id: 'tabs', widgetType: 'TabBar', parentId: 'catalog-col', props: { labels: 'Statistics\nNews', labelColor: '#141414', unselectedLabelColor: '#8A9099', indicatorColor: '#0038FF', viewSpacing: 8 } },
    { type: 'addWidget', id: 'tab-stats', widgetType: 'Text', parentId: 'tabs', props: { text: 'Market cap' } },
    { type: 'addWidget', id: 'tab-news', widgetType: 'Container', parentId: 'tabs', props: { height: 90, color: '#E8DEF8' } },
    { type: 'addWidget', id: 'tab-news-text', widgetType: 'Text', parentId: 'tab-news', props: { text: 'No news today' } },
    { type: 'addWidget', id: 'spark-row', widgetType: 'Row', parentId: 'catalog-col', props: { spacing: 8 } },
    { type: 'addWidget', id: 'spark-label', widgetType: 'Text', parentId: 'spark-row', props: { text: 'AAPL' } },
    { type: 'addWidget', id: 'spark', widgetType: 'LineChart', parentId: 'spark-row', props: { width: 56, height: 28, values: '3 4 3 6 5 8', tooltip: false, lineWidth: 1.5 } },
    { type: 'addWidget', id: 'buzz', widgetType: 'Button', parentId: 'catalog-col', props: { label: 'Buzz' } },
    { type: 'setActions', id: 'buzz', trigger: 'onTap', actions: [{ type: 'haptic', style: 'medium' }, { type: 'haptic', style: 'selection' }] },
    // Decoration: a left-to-right linear gradient over an ignored fill, a radial gradient, and a hard box shadow.
    { type: 'addWidget', id: 'deco-band', widgetType: 'Container', parentId: 'catalog-col', props: { height: 40, color: '#ff0000', gradient: 'linear', gradientAngle: 0, gradientStops: '#000000 0\n#ffffff 1' } },
    { type: 'addWidget', id: 'deco-glow', widgetType: 'Container', parentId: 'catalog-col', props: { height: 60, gradient: 'radial', gradientStops: '#ffffff\n#000000', gradientRadius: 0.5 } },
    { type: 'addWidget', id: 'deco-pad', widgetType: 'Padding', parentId: 'catalog-col', props: { padding: 16 } },
    { type: 'addWidget', id: 'deco-shadow', widgetType: 'Container', parentId: 'deco-pad', props: { height: 40, color: '#ffffff', shadowColor: '#000000', shadowBlur: 0, shadowOffsetX: 6, shadowOffsetY: 6 } },
    { type: 'addWidget', id: 'stack', widgetType: 'Stack', parentId: 'catalog-col', props: { alignment: 'center' } },
    { type: 'addWidget', id: 'stack-base', widgetType: 'Container', parentId: 'stack', props: { height: 100, color: '#cfd8dc' } },
    { type: 'addWidget', id: 'badge', widgetType: 'Positioned', parentId: 'stack', props: { top: 8, right: 8 } },
    { type: 'addWidget', id: 'badge-icon', widgetType: 'Icon', parentId: 'badge', props: { icon: 'star', semanticLabel: 'Featured' } },
    { type: 'addWidget', id: 'corner', widgetType: 'Align', parentId: 'stack', props: { alignment: 'bottomLeft' } },
    { type: 'addWidget', id: 'corner-text', widgetType: 'Text', parentId: 'corner', props: { text: 'Corner' } },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: 'catalog-col', props: { spacing: 6, padding: 4 } },
    ...['one', 'two', 'three'].map((name) => ({ type: 'addWidget', id: `list-${name}`, widgetType: 'Text', parentId: 'list', props: { text: `List ${name}` } })),
    { type: 'addWidget', id: 'strip', widgetType: 'ListView', parentId: 'catalog-col', props: { direction: 'horizontal', height: 64, spacing: 8 } },
    ...['a', 'b'].map((name) => ({ type: 'addWidget', id: `strip-${name}`, widgetType: 'Card', parentId: 'strip', props: { color: '#fff3e0', elevation: 3, borderRadius: 6, margin: 2 } })),
    { type: 'addWidget', id: 'strip-a-pad', widgetType: 'Padding', parentId: 'strip-a', props: { padding: 12 } },
    { type: 'addWidget', id: 'strip-a-text', widgetType: 'Text', parentId: 'strip-a-pad', props: { text: 'Card A' } },
    { type: 'addWidget', id: 'grid', widgetType: 'GridView', parentId: 'catalog-col', props: { crossAxisCount: 3, mainAxisSpacing: 4, crossAxisSpacing: 4, childAspectRatio: 2 } },
    ...[1, 2, 3, 4].map((n) => ({ type: 'addWidget', id: `cell-${n}`, widgetType: 'Container', parentId: 'grid', props: { color: '#c5cae9' } })),
    { type: 'addWidget', id: 'tags', widgetType: 'Wrap', parentId: 'catalog-col', props: { spacing: 8, runSpacing: 4, alignment: 'center' } },
    ...['red', 'green', 'blue'].map((name) => ({ type: 'addWidget', id: `tag-${name}`, widgetType: 'Text', parentId: 'tags', props: { text: name } })),
    { type: 'addWidget', id: 'split', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'split-flex', widgetType: 'Flexible', parentId: 'split', props: { flex: 2, fit: 'tight' } },
    { type: 'addWidget', id: 'split-box', widgetType: 'Container', parentId: 'split-flex', props: { height: 20, color: '#80cbc4' } },
    { type: 'addWidget', id: 'split-gap', widgetType: 'Spacer', parentId: 'split', props: { flex: 1 } },
    { type: 'addWidget', id: 'split-end', widgetType: 'Text', parentId: 'split', props: { text: 'End' } },
    { type: 'addWidget', id: 'ratio', widgetType: 'AspectRatio', parentId: 'catalog-col', props: { aspectRatio: 4 } },
    { type: 'addWidget', id: 'ratio-box', widgetType: 'Container', parentId: 'ratio', props: { color: '#ffccbc' } },
    // A form page drives every input widget in a real widget test.
    { type: 'addPage', id: 'form', rootId: 'form-root', name: 'Sign up', route: '/sign-up' },
    { type: 'addWidget', id: 'form-scroll', widgetType: 'SingleChildScrollView', parentId: 'form-root' },
    { type: 'addWidget', id: 'form-col', widgetType: 'Column', parentId: 'form-scroll', props: { crossAxisAlignment: 'stretch' } },
    { type: 'addWidget', id: 'email', widgetType: 'TextField', parentId: 'form-col', props: { label: 'Email', hint: 'you@example.com', keyboardType: 'emailAddress' } },
    { type: 'addWidget', id: 'password', widgetType: 'TextField', parentId: 'form-col', props: { label: 'Password', obscureText: true, initialValue: 'secret' } },
    { type: 'addWidget', id: 'notes', widgetType: 'TextField', parentId: 'form-col', props: { label: 'Notes', keyboardType: 'multiline', maxLines: null, enabled: false } },
    { type: 'addWidget', id: 'credit-card', widgetType: 'CreditCardForm', parentId: 'form-col', props: { obscureCardNumber: true, obscureCvv: true, borderType: 'outline', borderRadius: 8, borderRadiusTopLeft: 12, borderRadiusBottomRight: 2 } },
    { type: 'addWidget', id: 'toggles', widgetType: 'Row', parentId: 'form-col' },
    { type: 'addWidget', id: 'switch', widgetType: 'Switch', parentId: 'toggles', props: { activeTrackColor: '#2e7d32' } },
    { type: 'addWidget', id: 'check', widgetType: 'Checkbox', parentId: 'toggles', props: { initialValue: true, activeColor: '#c62828' } },
    { type: 'addWidget', id: 'news', widgetType: 'SwitchListTile', parentId: 'form-col', props: { title: 'Newsletter', subtitle: 'Weekly' } },
    { type: 'addWidget', id: 'terms', widgetType: 'CheckboxListTile', parentId: 'form-col', props: { title: 'Accept terms', controlAffinity: 'leading' } },
    { type: 'addWidget', id: 'topics', widgetType: 'CheckboxGroup', parentId: 'form-col', props: { options: 'Dart\nRust', initialValues: 'Rust' } },
    { type: 'addWidget', id: 'plan', widgetType: 'RadioButton', parentId: 'form-col', props: { options: 'Free\nPro', initialValue: 'Free' } },
    { type: 'addWidget', id: 'tier', widgetType: 'ChoiceChips', parentId: 'form-col', props: { options: 'Alpha\nBeta' } },
    { type: 'addWidget', id: 'size', widgetType: 'Dropdown', parentId: 'form-col', props: { options: 'Small\nLarge', hint: 'Size' } },
    { type: 'addWidget', id: 'volume', widgetType: 'Slider', parentId: 'form-col', props: { min: 0, max: 10, initialValue: 5, divisions: 10 } },
    // State: a page counter, app-wide cart count and promo flag, bound text, visibility and button actions.
    { type: 'addVariable', scope: 'app', variable: { name: 'cartItems', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'app', variable: { name: 'promo', type: 'bool', initial: false } },
    { type: 'addVariable', scope: 'app', variable: { name: 'shopper', type: 'String', initial: 'Ada' } },
    { type: 'addPage', id: 'counter', rootId: 'counter-root', name: 'Counter', route: '/counter' },
    { type: 'addVariable', scope: 'page', pageId: 'counter', variable: { name: 'taps', type: 'int', initial: 2 } },
    { type: 'addVariable', scope: 'page', pageId: 'counter', variable: { name: 'ratio', type: 'double', initial: 0.25 } },
    { type: 'addWidget', id: 'counter-col', widgetType: 'Column', parentId: 'counter-root' },
    { type: 'addWidget', id: 'taps-text', widgetType: 'Text', parentId: 'counter-col' },
    { type: 'setBinding', id: 'taps-text', prop: 'text', ref: { scope: 'page', name: 'taps' } },
    { type: 'addWidget', id: 'cart-text', widgetType: 'Text', parentId: 'counter-col' },
    { type: 'setBinding', id: 'cart-text', prop: 'text', ref: { scope: 'app', name: 'cartItems' } },
    { type: 'addWidget', id: 'promo-text', widgetType: 'Text', parentId: 'counter-col', props: { text: 'Promo on' } },
    { type: 'setVisibility', id: 'promo-text', ref: { scope: 'app', name: 'promo' } },
    { type: 'addWidget', id: 'ratio-slider', widgetType: 'Slider', parentId: 'counter-col' },
    { type: 'setBinding', id: 'ratio-slider', prop: 'initialValue', ref: { scope: 'page', name: 'ratio' } },
    { type: 'addWidget', id: 'tap', widgetType: 'Button', parentId: 'counter-col', props: { label: 'Tap' } },
    { type: 'setActions', id: 'tap', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'increment', value: { literal: 3 } },
      { type: 'updateState', target: { scope: 'app', name: 'cartItems' }, operation: 'increment' },
      { type: 'updateState', target: { scope: 'app', name: 'promo' }, operation: 'toggle' },
      { type: 'snackBar', message: { variable: { scope: 'app', name: 'shopper' } } },
    ] },
    { type: 'addWidget', id: 'reset', widgetType: 'Button', parentId: 'counter-col', props: { label: 'Reset' } },
    { type: 'setActions', id: 'reset', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'set', value: { literal: 0 } },
      { type: 'updateState', target: { scope: 'app', name: 'shopper' }, operation: 'set', value: { literal: 'Grace' } },
      { type: 'navigate', page: 'details' },
    ] },
    // Logic: page load dialog, input change and submit events, widget values, nested conditions and an alert dialog.
    { type: 'addPage', id: 'signup', rootId: 'signup-root', name: 'Signup', route: '/signup' },
    { type: 'addVariable', scope: 'page', pageId: 'signup', variable: { name: 'tries', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'page', pageId: 'signup', variable: { name: 'draft', type: 'String', initial: '' } },
    { type: 'addWidget', id: 'signup-col', widgetType: 'Column', parentId: 'signup-root' },
    { type: 'addWidget', id: 'signup-tries', widgetType: 'Text', parentId: 'signup-col' },
    { type: 'setBinding', id: 'signup-tries', prop: 'text', ref: { scope: 'page', name: 'tries' } },
    { type: 'addWidget', id: 'signup-draft', widgetType: 'Text', parentId: 'signup-col' },
    { type: 'setBinding', id: 'signup-draft', prop: 'text', ref: { scope: 'page', name: 'draft' } },
    { type: 'addWidget', id: 'signup-email', widgetType: 'TextField', parentId: 'signup-col', props: { label: 'Email' } },
    { type: 'setActions', id: 'signup-email', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'draft' }, operation: 'set', value: { widget: 'signup-email' } }] },
    { type: 'setActions', id: 'signup-email', trigger: 'onSubmitted', actions: [{ type: 'snackBar', message: { literal: 'Submitted' } }] },
    { type: 'addWidget', id: 'signup-agree', widgetType: 'Checkbox', parentId: 'signup-col' },
    { type: 'setActions', id: 'signup-agree', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'app', name: 'promo' }, operation: 'set', value: { widget: 'signup-agree' } }] },
    { type: 'addWidget', id: 'signup-go', widgetType: 'Button', parentId: 'signup-col', props: { label: 'Join' } },
    { type: 'setActions', id: 'signup-go', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'tries' }, operation: 'increment' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { widget: 'signup-email' }, op: 'isNotEmpty' }, { left: { widget: 'signup-agree' }, op: '==', right: { literal: true } }] },
        then: [{ type: 'snackBar', message: { widget: 'signup-email' } }],
        else: [
          { type: 'alertDialog', title: { literal: 'Check the form' }, message: { literal: 'Enter an email and accept the terms.' }, dismiss: 'OK' },
          { type: 'condition', condition: { combine: 'or', terms: [{ left: { variable: { scope: 'page', name: 'tries' } }, op: '>=', right: { literal: 2 } }] }, then: [{ type: 'back' }], else: [] },
        ] },
    ] },
    { type: 'addWidget', id: 'signup-clear', widgetType: 'Button', parentId: 'signup-col', props: { label: 'Clear tries' } },
    { type: 'setActions', id: 'signup-clear', trigger: 'onTap', actions: [
      { type: 'confirmDialog', title: { literal: 'Clear tries?' }, message: { variable: { scope: 'page', name: 'draft' } }, cancel: 'Keep', confirm: 'Clear', output: 'sure' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'sure' }, op: '==', right: { literal: true } }] },
        then: [{ type: 'updateState', target: { scope: 'page', name: 'tries' }, operation: 'set', value: { literal: 0 } }, { type: 'snackBar', message: { literal: 'Cleared' } }],
        else: [{ type: 'snackBar', message: { literal: 'Kept' } }] },
    ] },
    { type: 'setPageActions', pageId: 'signup', trigger: 'onLoad', actions: [{ type: 'alertDialog', title: { literal: '' }, message: { literal: 'Welcome' }, dismiss: 'Start' }] },
    // Forms: validation rules on text fields, then Validate form, Set form field and Reset form field.
    { type: 'addPage', id: 'register', rootId: 'register-root', name: 'Register', route: '/register' },
    { type: 'addWidget', id: 'reg-form', widgetType: 'Form', parentId: 'register-root' },
    { type: 'addWidget', id: 'reg-col', widgetType: 'Column', parentId: 'reg-form' },
    { type: 'addWidget', id: 'reg-name', widgetType: 'TextField', parentId: 'reg-col', props: { label: 'Name', required: true, requiredMessage: 'Name is required', minLength: 2, minLengthMessage: 'At least 2 characters', maxLength: 12, maxLengthMessage: 'At most 12' } },
    { type: 'addWidget', id: 'reg-mail', widgetType: 'TextField', parentId: 'reg-col', props: { label: 'Email', initialValue: 'you@', validator: 'email', patternMessage: 'Invalid email' } },
    { type: 'addWidget', id: 'reg-code', widgetType: 'TextField', parentId: 'reg-col', props: { label: 'Code', validator: 'regex', pattern: '^[A-Z]{3}-\\d{2}$', patternMessage: 'Use ABC-12' } },
    { type: 'addWidget', id: 'reg-size', widgetType: 'Dropdown', parentId: 'reg-col', props: { options: 'Small\nLarge', hint: 'Size' } },
    { type: 'addWidget', id: 'reg-level', widgetType: 'Slider', parentId: 'reg-col', props: { min: 0, max: 10, initialValue: 2 } },
    { type: 'addWidget', id: 'reg-save', widgetType: 'Button', parentId: 'reg-col', props: { label: 'Save' } },
    { type: 'setActions', id: 'reg-save', trigger: 'onTap', actions: [
      { type: 'validateForm', form: 'reg-form' },
      { type: 'setFormField', widget: 'reg-name', value: { literal: 'Done' } },
      { type: 'setFormField', widget: 'reg-size', value: { literal: 'Large' } },
      { type: 'setFormField', widget: 'reg-level', value: { literal: 99 } },
      { type: 'snackBar', message: { literal: 'Saved' } },
    ] },
    { type: 'addWidget', id: 'reg-reset', widgetType: 'Button', parentId: 'reg-col', props: { label: 'Reset' } },
    { type: 'setActions', id: 'reg-reset', trigger: 'onTap', actions: [
      { type: 'resetFormField', widget: 'reg-mail' },
      { type: 'resetFormField', widget: 'reg-size' },
      { type: 'resetFormField', widget: 'reg-level' },
    ] },
    { type: 'addWidget', id: 'home-cart', widgetType: 'Text', parentId: column },
    { type: 'setBinding', id: 'home-cart', prop: 'text', ref: { scope: 'app', name: 'shopper' } },
    // Components: a stateless badge nested in a stateful card with typed parameters, own state and an input.
    { type: 'addComponent', id: 'cmp-badge', rootId: 'badge-root', name: 'RoleBadge', widgetType: 'Container' },
    { type: 'updateProps', id: 'badge-root', props: { color: '#e0f2f1', padding: 4, borderRadius: 6 } },
    { type: 'addVariable', scope: 'param', pageId: 'cmp-badge', variable: { name: 'role', type: 'String', initial: 'Member' } },
    { type: 'addWidget', id: 'badge-text', widgetType: 'Text', parentId: 'badge-root' },
    { type: 'setBinding', id: 'badge-text', prop: 'text', ref: { scope: 'param', name: 'role' } },
    { type: 'addComponent', id: 'cmp-card', rootId: 'card-root', name: 'TeamCard', widgetType: 'Column' },
    { type: 'addVariable', scope: 'param', pageId: 'cmp-card', variable: { name: 'name', type: 'String', initial: 'Guest' } },
    { type: 'addVariable', scope: 'param', pageId: 'cmp-card', variable: { name: 'lead', type: 'bool', initial: false } },
    { type: 'addVariable', scope: 'page', pageId: 'cmp-card', variable: { name: 'likes', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'card-name', widgetType: 'Text', parentId: 'card-root' },
    { type: 'setBinding', id: 'card-name', prop: 'text', ref: { scope: 'param', name: 'name' } },
    { type: 'addWidget', id: 'card-likes', widgetType: 'Text', parentId: 'card-root' },
    { type: 'setBinding', id: 'card-likes', prop: 'text', ref: { scope: 'page', name: 'likes' } },
    { type: 'addWidget', id: 'card-badge', widgetType: 'ComponentInstance', parentId: 'card-root', props: { component: 'cmp-badge' } },
    { type: 'setComponentArg', id: 'card-badge', param: 'role', value: { literal: 'Lead' } },
    { type: 'setVisibility', id: 'card-badge', ref: { scope: 'param', name: 'lead' } },
    { type: 'addWidget', id: 'card-note', widgetType: 'TextField', parentId: 'card-root', props: { label: 'Note' } },
    { type: 'setComponentCallbacks', id: 'cmp-card', callbacks: [{ name: 'onLiked', params: [{ name: 'who', type: 'String' }, { name: 'total', type: 'int' }] }] },
    { type: 'addWidget', id: 'card-like', widgetType: 'Button', parentId: 'card-root', props: { label: 'Like' } },
    { type: 'setActions', id: 'card-like', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'likes' }, operation: 'increment' },
      { type: 'snackBar', message: { variable: { scope: 'param', name: 'name' } } },
      { type: 'callback', name: 'onLiked', args: { who: { variable: { scope: 'param', name: 'name' } }, total: { variable: { scope: 'page', name: 'likes' } } } },
    ] },
    // A widget builder: the card passes its name parameter; each instance chooses the component that shows it.
    { type: 'addComponent', id: 'cmp-label', rootId: 'label-root', name: 'RoleLabel', widgetType: 'Text' },
    { type: 'addVariable', scope: 'param', pageId: 'cmp-label', variable: { name: 'role', type: 'String', initial: '' } },
    { type: 'setBinding', id: 'label-root', prop: 'text', ref: { scope: 'param', name: 'role' } },
    { type: 'setComponentBuilders', id: 'cmp-card', builders: [{ name: 'tag', params: [{ name: 'role', type: 'String' }] }] },
    { type: 'addWidget', id: 'card-tag', widgetType: 'BuilderSlot', parentId: 'card-root', props: { builder: 'tag', preview: 'cmp-badge' } },
    { type: 'setComponentArg', id: 'card-tag', param: 'role', value: { variable: { scope: 'param', name: 'name' } } },
    // Page parts: a floating action button, a drawer opened by an action and closed from inside, and an end drawer.
    { type: 'addPage', id: 'shell', rootId: 'shell-root', name: 'Shell', route: '/shell' },
    { type: 'updateProps', id: 'shell-root', props: { appBarTitle: 'Shell', appBarCenterTitle: true, appBarColor: '#3F51B5', appBarForegroundColor: '#FFFFFF', appBarElevation: 4 } },
    { type: 'addVariable', scope: 'page', pageId: 'shell', variable: { name: 'taps', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'shell-col', widgetType: 'Column', parentId: 'shell-root' },
    { type: 'addWidget', id: 'shell-taps', widgetType: 'Text', parentId: 'shell-col' },
    { type: 'setBinding', id: 'shell-taps', prop: 'text', ref: { scope: 'page', name: 'taps' } },
    { type: 'addWidget', id: 'shell-open', widgetType: 'Button', parentId: 'shell-col', props: { label: 'Open menu' } },
    // Responsive visibility with custom breakpoints: Mobile below 500, Tablet below 800, Tablet landscape below 1100.
    { type: 'setBreakpoints', breakpoints: { small: 500, medium: 800, large: 1100 } },
    { type: 'addWidget', id: 'shell-narrow', widgetType: 'Text', parentId: 'shell-col', props: { text: 'Narrow only' } },
    { type: 'setHiddenOn', id: 'shell-narrow', sizes: ['desktop', 'tabletLandscape'] },
    { type: 'addWidget', id: 'shell-wide', widgetType: 'Text', parentId: 'shell-col', props: { text: 'Wide only' } },
    { type: 'setHiddenOn', id: 'shell-wide', sizes: ['mobile', 'tablet'] },
    // Responsive values: a width for Tablet and Wide (Desktop falls back to Tablet) and a font size from Desktop.
    { type: 'addWidget', id: 'shell-box', widgetType: 'Container', parentId: 'shell-col', props: { width: 100, height: 10, color: '#3F51B5' } },
    { type: 'setResponsive', id: 'shell-box', prop: 'width', values: { tablet: 200, desktop: 400 } },
    { type: 'addWidget', id: 'shell-sized', widgetType: 'Text', parentId: 'shell-col', props: { text: 'Sized text', fontSize: 12 } },
    { type: 'setResponsive', id: 'shell-sized', prop: 'fontSize', values: { tabletLandscape: 20 } },
    { type: 'setActions', id: 'shell-open', trigger: 'onTap', actions: [{ type: 'openDrawer' }] },
    { type: 'addVariable', scope: 'page', pageId: 'shell', variable: { name: 'slide', type: 'int', initial: -1 } },
    { type: 'addWidget', id: 'shell-pages', widgetType: 'PageView', parentId: 'shell-col', props: { height: 160, initialPage: 1, keepAlive: true, dotWidth: 6, dotHeight: 4, expansionFactor: 3, dotSpacing: 6, indicatorX: 1, indicatorY: -1, indicatorPadding: 0 } },
    ...['One', 'Two', 'Three'].map((name) => ({ type: 'addWidget', id: `shell-slide-${name}`, widgetType: 'Text', parentId: 'shell-pages', props: { text: `Slide ${name}` } })),
    { type: 'setActions', id: 'shell-pages', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'slide' }, operation: 'set', value: { widget: 'shell-pages' } }] },
    { type: 'addWidget', id: 'shell-slide', widgetType: 'Text', parentId: 'shell-col' },
    { type: 'setBinding', id: 'shell-slide', prop: 'text', ref: { scope: 'page', name: 'slide' } },
    { type: 'addWidget', id: 'shell-slides', widgetType: 'Wrap', parentId: 'shell-col', props: { spacing: 4 } },
    { type: 'addWidget', id: 'shell-next', widgetType: 'Button', parentId: 'shell-slides', props: { label: 'Next slide' } },
    { type: 'setActions', id: 'shell-next', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'shell-pages', operation: 'next' }] },
    { type: 'addWidget', id: 'shell-last', widgetType: 'Button', parentId: 'shell-slides', props: { label: 'Last slide' } },
    { type: 'setActions', id: 'shell-last', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'shell-pages', operation: 'last' }] },
    { type: 'addWidget', id: 'shell-first', widgetType: 'Button', parentId: 'shell-slides', props: { label: 'First slide' } },
    { type: 'setActions', id: 'shell-first', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'shell-pages', operation: 'jump', index: { literal: 0 } }] },
    { type: 'addWidget', id: 'shell-fab', widgetType: 'FloatingActionButton', parentId: 'shell-root', props: { icon: 'add', tooltip: 'Add one' } },
    { type: 'setActions', id: 'shell-fab', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'increment' }, { type: 'openEndDrawer' }] },
    { type: 'addWidget', id: 'shell-drawer', widgetType: 'Drawer', parentId: 'shell-root', props: { width: 260 } },
    { type: 'addWidget', id: 'shell-drawer-col', widgetType: 'Column', parentId: 'shell-drawer' },
    { type: 'addWidget', id: 'shell-drawer-text', widgetType: 'Text', parentId: 'shell-drawer-col', props: { text: 'Start menu' } },
    { type: 'addWidget', id: 'shell-close', widgetType: 'Button', parentId: 'shell-drawer-col', props: { label: 'Close menu' } },
    { type: 'setActions', id: 'shell-close', trigger: 'onTap', actions: [{ type: 'closeDrawers' }, { type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'increment', value: { literal: 10 } }] },
    { type: 'addWidget', id: 'shell-search', widgetType: 'AppBarAction', parentId: 'shell-root', props: { icon: 'search', tooltip: 'Search' } },
    { type: 'setActions', id: 'shell-search', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'increment', value: { literal: 100 } }] },
    { type: 'addWidget', id: 'shell-end', widgetType: 'EndDrawer', parentId: 'shell-root', props: { backgroundColor: '#e0f7fa' } },
    { type: 'addWidget', id: 'shell-end-text', widgetType: 'Text', parentId: 'shell-end', props: { text: 'End menu' } },
    { type: 'addPage', id: 'team', rootId: 'team-root', name: 'Team', route: '/team' },
    { type: 'addWidget', id: 'team-col', widgetType: 'Column', parentId: 'team-root' },
    { type: 'addWidget', id: 'team-a', widgetType: 'ComponentInstance', parentId: 'team-col', props: { component: 'cmp-card' } },
    { type: 'setComponentArg', id: 'team-a', param: 'name', value: { literal: 'Ada' } },
    { type: 'setComponentArg', id: 'team-a', param: 'lead', value: { literal: true } },
    { type: 'setBuilderChoice', id: 'team-a', builder: 'tag', component: 'cmp-badge' },
    { type: 'addWidget', id: 'team-b', widgetType: 'ComponentInstance', parentId: 'team-col', props: { component: 'cmp-card' } },
    { type: 'setBuilderChoice', id: 'team-b', builder: 'tag', component: 'cmp-label' },
    { type: 'setComponentArg', id: 'team-b', param: 'name', value: { variable: { scope: 'app', name: 'shopper' } } },
    { type: 'addWidget', id: 'team-c', widgetType: 'ComponentInstance', parentId: 'team-col', props: { component: 'cmp-badge' } },
    { type: 'addVariable', scope: 'page', pageId: 'team', variable: { name: 'lastLiked', type: 'String', initial: 'none' } },
    { type: 'addVariable', scope: 'page', pageId: 'team', variable: { name: 'likeTotal', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'team-last', widgetType: 'Text', parentId: 'team-col' },
    { type: 'setBinding', id: 'team-last', prop: 'text', ref: { scope: 'page', name: 'lastLiked' } },
    { type: 'addWidget', id: 'team-total', widgetType: 'Text', parentId: 'team-col' },
    { type: 'setBinding', id: 'team-total', prop: 'text', ref: { scope: 'page', name: 'likeTotal' } },
    // A child widget: each card shows the widget its instance supplies; a's content updates Team page state.
    { type: 'setComponentSlots', id: 'cmp-card', slots: ['extra'] },
    { type: 'addWidget', id: 'card-extra', widgetType: 'ChildSlot', parentId: 'card-root', props: { slot: 'extra' } },
    { type: 'addWidget', id: 'team-a-mark', widgetType: 'Button', parentId: 'team-a-extra', props: { label: 'Mark' } },
    { type: 'setActions', id: 'team-a-mark', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'lastLiked' }, operation: 'set', value: { literal: 'marked' } }] },
    { type: 'addWidget', id: 'team-b-note', widgetType: 'Text', parentId: 'team-b-extra', props: { text: 'Slot B' } },
    { type: 'setActions', id: 'team-a', trigger: 'onLiked', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'lastLiked' }, operation: 'set', value: { output: 'who' } },
      { type: 'updateState', target: { scope: 'page', name: 'likeTotal' }, operation: 'set', value: { output: 'total' } },
    ] },
  ]);
  document = applyOperations(document, [
    { type: 'setActions', id: 'back', trigger: 'onTap', actions: [{ type: 'generateCurrentPageLink', output: 'currentLink' }, { type: 'snackBar', message: { output: 'currentLink' } }] },
    { type: 'setActions', id: 'chip-text', trigger: 'onTap', actions: [{ type: 'methodChannel', channel: 'dev.vibeforge/native', method: 'getValue', output: 'nativeValue' }] },
  ]);
  document = applyOperations(document, [
    // Action blocks: App level blocks (a reusable confirm that returns its answer, and a sale recorder), a Page level block
    // with a default parameter that runs both, and a Component level block with a step parameter.
    { type: 'addVariable', scope: 'app', variable: { name: 'sales', type: 'int', initial: 0 } },
    { type: 'setActionBlock', owner: null, block: { id: 'blk-ask', name: 'ask', params: [{ name: 'question', type: 'String', initial: 'Continue?' }], actions: [
      { type: 'confirmDialog', title: { literal: 'Confirm' }, message: { output: 'question' }, cancel: 'No', confirm: 'Yes', output: 'ok' },
    ], returns: { type: 'bool', value: { output: 'ok' } } } },
    { type: 'setActionBlock', owner: null, block: { id: 'blk-sale', name: 'recordSale', params: [{ name: 'item', type: 'String', initial: '' }], actions: [
      { type: 'updateState', target: { scope: 'app', name: 'sales' }, operation: 'increment' },
      { type: 'snackBar', message: { output: 'item' } },
    ] } },
    { type: 'addPage', id: 'blocks', rootId: 'blocks-root', name: 'Blocks', route: '/blocks' },
    { type: 'addWidget', id: 'blocks-col', widgetType: 'Column', parentId: 'blocks-root' },
    { type: 'addVariable', scope: 'page', pageId: 'blocks', variable: { name: 'status', type: 'String', initial: 'idle' } },
    { type: 'setActionBlock', owner: 'blocks', block: { id: 'blk-apply', name: 'applyChoice', params: [{ name: 'note', type: 'String', initial: 'none' }], actions: [
      { type: 'actionBlock', block: 'blk-ask', args: { question: { output: 'note' } }, output: 'answer' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'answer' }, op: '==', right: { literal: true } }] },
        then: [
          { type: 'updateState', target: { scope: 'page', name: 'status' }, operation: 'set', value: { output: 'note' } },
          { type: 'actionBlock', block: 'blk-sale', args: { item: { output: 'note' } } },
        ],
        else: [{ type: 'updateState', target: { scope: 'page', name: 'status' }, operation: 'set', value: { literal: 'declined' } }] },
    ] } },
    { type: 'addWidget', id: 'blocks-status', widgetType: 'Text', parentId: 'blocks-col' },
    { type: 'setBinding', id: 'blocks-status', prop: 'text', ref: { scope: 'page', name: 'status' } },
    { type: 'addWidget', id: 'blocks-sales', widgetType: 'Text', parentId: 'blocks-col' },
    { type: 'setBinding', id: 'blocks-sales', prop: 'text', ref: { scope: 'app', name: 'sales' } },
    { type: 'addWidget', id: 'blocks-go', widgetType: 'Button', parentId: 'blocks-col', props: { label: 'Go' } },
    { type: 'setActions', id: 'blocks-go', trigger: 'onTap', actions: [{ type: 'actionBlock', block: 'blk-apply', args: { note: { literal: 'Gift wrap' } } }] },
    { type: 'addWidget', id: 'blocks-default', widgetType: 'Button', parentId: 'blocks-col', props: { label: 'Default' } },
    { type: 'setActions', id: 'blocks-default', trigger: 'onTap', actions: [{ type: 'actionBlock', block: 'blk-apply', args: {} }] },
    { type: 'addComponent', id: 'cmp-tally', rootId: 'tally-root', name: 'Tally', widgetType: 'Column' },
    { type: 'addVariable', scope: 'page', pageId: 'cmp-tally', variable: { name: 'count', type: 'int', initial: 0 } },
    { type: 'setActionBlock', owner: 'cmp-tally', block: { id: 'blk-add', name: 'addTimes', params: [{ name: 'times', type: 'int', initial: 1 }], actions: [
      { type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'increment', value: { output: 'times' } },
    ] } },
    { type: 'addWidget', id: 'tally-count', widgetType: 'Text', parentId: 'tally-root' },
    { type: 'setBinding', id: 'tally-count', prop: 'text', ref: { scope: 'page', name: 'count' } },
    { type: 'addWidget', id: 'tally-add', widgetType: 'Button', parentId: 'tally-root', props: { label: 'Add' } },
    { type: 'setActions', id: 'tally-add', trigger: 'onTap', actions: [{ type: 'actionBlock', block: 'blk-add', args: { times: { literal: 3 } } }] },
    { type: 'addWidget', id: 'blocks-tally', widgetType: 'ComponentInstance', parentId: 'blocks-col', props: { component: 'cmp-tally' } },
    // Dividers with every reference property, transforms of each type, and blurs with clips and a bound switch.
    { type: 'addWidget', id: 'rules-col', widgetType: 'Column', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'rule-dash', widgetType: 'Divider', parentId: 'rules-col', props: { lineStyle: 'dashed', thickness: 2, color: '#FF0000', height: 20, width: 200, indent: 10, endIndent: 10 } },
    { type: 'addWidget', id: 'rule-solid', widgetType: 'Divider', parentId: 'catalog-col', props: { thickness: 3, indent: 8, color: '#00FF00' } },
    { type: 'addWidget', id: 'rules-box', widgetType: 'Container', parentId: 'catalog-col', props: { height: 40 } },
    { type: 'addWidget', id: 'rules-row', widgetType: 'Row', parentId: 'rules-box' },
    { type: 'addWidget', id: 'rules-l', widgetType: 'Text', parentId: 'rules-row', props: { text: 'L' } },
    { type: 'addWidget', id: 'vrule', widgetType: 'VerticalDivider', parentId: 'rules-row', props: { lineStyle: 'dotted', thickness: 2, width: 24, indent: 4, endIndent: 4 } },
    { type: 'addWidget', id: 'vrule-dash-dot', widgetType: 'VerticalDivider', parentId: 'rules-row', props: { lineStyle: 'dashDotted', thickness: 2 } },
    { type: 'addWidget', id: 'vrule-solid', widgetType: 'VerticalDivider', parentId: 'rules-row', props: { thickness: 2, height: 20 } },
    { type: 'addWidget', id: 'transforms', widgetType: 'Row', parentId: 'catalog-col' },
    ...[['spin', { transformType: 'rotate', rotate: 90 }], ['enlarge', { transformType: 'scale', scaleX: 2, scaleY: 0.5, originX: -1, originY: -1 }], ['lean', { transformType: 'skew', skewX: 0.5 }], ['shift', { transformType: 'translate', translateX: 30, translateY: -5 }]]
      .flatMap(([id, props]) => [
        { type: 'addWidget', id, widgetType: 'Transform', parentId: 'transforms', props },
        { type: 'addWidget', id: `${id}-box`, widgetType: 'Container', parentId: id, props: { width: 40, height: 20, color: '#9FA8DA' } },
      ]),
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'blurOn', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'frost', widgetType: 'Blur', parentId: 'catalog-col', props: { backdrop: true, borderRadius: 12, sigmaX: 6, sigmaY: 6 } },
    { type: 'addWidget', id: 'frost-box', widgetType: 'Container', parentId: 'frost', props: { height: 30 } },
    { type: 'addWidget', id: 'soft-row', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'soft', widgetType: 'Blur', parentId: 'soft-row', props: { clip: 'circle' } },
    { type: 'setBinding', id: 'soft', prop: 'applyBlur', ref: { scope: 'page', name: 'blurOn' } },
    { type: 'addWidget', id: 'soft-box', widgetType: 'Container', parentId: 'soft', props: { width: 30, height: 30, color: '#F48FB1' } },
    { type: 'addWidget', id: 'blur-plain', widgetType: 'Blur', parentId: 'soft-row', props: { clip: 'none', sigmaX: 2, sigmaY: 8 } },
    { type: 'addWidget', id: 'blur-plain-box', widgetType: 'Container', parentId: 'blur-plain', props: { width: 30, height: 30, color: '#F48FB1' } },
    // Badges on either corner with a bound count and a bound switch; tooltips in each trigger mode and direction.
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'unread', type: 'int', initial: 3 } },
    { type: 'addWidget', id: 'badges', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'badge-end', widgetType: 'Badge', parentId: 'badges', props: { badgeColor: '#1565C0', elevation: 2 } },
    { type: 'setBinding', id: 'badge-end', prop: 'text', ref: { scope: 'page', name: 'unread' } },
    { type: 'addWidget', id: 'badge-end-box', widgetType: 'Container', parentId: 'badge-end', props: { width: 40, height: 40, color: '#E0E0E0' } },
    { type: 'addWidget', id: 'badge-start', widgetType: 'Badge', parentId: 'badges', props: { text: 'New', position: 'start', paddingX: 4, paddingY: 2, animate: false } },
    { type: 'addWidget', id: 'badge-start-box', widgetType: 'Container', parentId: 'badge-start', props: { width: 40, height: 40, color: '#E0E0E0' } },
    { type: 'addWidget', id: 'badge-off', widgetType: 'Badge', parentId: 'badges', props: { text: 'Off' } },
    { type: 'setBinding', id: 'badge-off', prop: 'showBadge', ref: { scope: 'page', name: 'blurOn' } },
    { type: 'addWidget', id: 'badge-off-box', widgetType: 'Container', parentId: 'badge-off', props: { width: 40, height: 40 } },
    { type: 'addWidget', id: 'tips', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'tip-press', widgetType: 'Tooltip', parentId: 'tips', props: { message: 'Held' } },
    { type: 'addWidget', id: 'tip-press-box', widgetType: 'Container', parentId: 'tip-press', props: { width: 40, height: 40, color: '#C5E1A5' } },
    { type: 'addWidget', id: 'tip-tap', widgetType: 'Tooltip', parentId: 'tips', props: { message: 'Tapped', triggerMode: 'tap', direction: 'right', offset: 6, tailLength: 10, backgroundColor: '#263238', elevation: 4, borderRadius: 8, showDuration: 3000 } },
    { type: 'addWidget', id: 'tip-tap-box', widgetType: 'Container', parentId: 'tip-tap', props: { width: 40, height: 40, color: '#C5E1A5' } },
    { type: 'addWidget', id: 'tip-hover', widgetType: 'Tooltip', parentId: 'tips', props: { message: 'Hovered', direction: 'below', waitDuration: 500 } },
    { type: 'addWidget', id: 'tip-hover-box', widgetType: 'Container', parentId: 'tip-hover', props: { width: 40, height: 40, color: '#C5E1A5' } },
    // Progress bars: circular with text, start angle and round cap; linear bound to a variable with width and end radius; animated fill.
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'done', type: 'double', initial: 0.25 } },
    { type: 'addWidget', id: 'progress-row', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'ring', widgetType: 'ProgressBar', parentId: 'progress-row', props: { progress: 0.68, text: '68%', diameter: 60, thickness: 6, startAngle: 90, strokeCap: 'round', progressColor: '#2E7D32' } },
    { type: 'addWidget', id: 'ring-anim', widgetType: 'ProgressBar', parentId: 'progress-row', props: { progress: 1, animate: true, diameter: 40 } },
    { type: 'addWidget', id: 'bar', widgetType: 'ProgressBar', parentId: 'rules-col', props: { shape: 'linear', width: 200, thickness: 10, endRadius: 5, backgroundColor: '#EEEEEE' } },
    { type: 'setBinding', id: 'bar', prop: 'progress', ref: { scope: 'page', name: 'done' } },
    { type: 'setBinding', id: 'bar', prop: 'text', ref: { scope: 'page', name: 'done' } },
    { type: 'addWidget', id: 'bar-fill', widgetType: 'ProgressBar', parentId: 'rules-col', props: { shape: 'linear', progress: 0.1 } },
    // Line chart: a series with an area fill and a touch tooltip, its series switched by a conditional value.
    { type: 'addWidget', id: 'trend', widgetType: 'LineChart', parentId: 'rules-col', props: { values: '1 3 2 5', height: 80, areaColor: '#2E7D3240', valuePrefix: '$', decimals: 1 } },
    { type: 'setConditional', id: 'trend', prop: 'values', cases: [{ condition: { combine: 'and', terms: [{ left: { variable: { scope: 'page', name: 'done' } }, op: '>', right: { literal: 0.5 } }] }, value: '9 8' }] },
    // Count controllers and rating bars as inputs: On change, Set form field and Reset form field, limits and a display-only rating.
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'countSeen', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'stars', type: 'double', initial: 0 } },
    { type: 'addWidget', id: 'inputs-col', widgetType: 'Column', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'qty', widgetType: 'CountController', parentId: 'inputs-col', props: { initialValue: 4, min: 0, max: 5, stepSize: 2, fillColor: '#FFF3E0', borderRadius: 25, elevation: 1, fontWeight: 'w700' } },
    { type: 'setActions', id: 'qty', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'countSeen' }, operation: 'set', value: { widget: 'qty' } }] },
    { type: 'addWidget', id: 'qty-seen', widgetType: 'Text', parentId: 'inputs-col' },
    { type: 'setBinding', id: 'qty-seen', prop: 'text', ref: { scope: 'page', name: 'countSeen' } },
    { type: 'addWidget', id: 'qty-capped', widgetType: 'CountController', parentId: 'inputs-col', props: { min: null, max: 3, shape: 'circle', width: 120, height: 120, incrementIcon: 'add_circle_outline', decrementIcon: 'remove_circle_outline' } },
    { type: 'setBinding', id: 'qty-capped', prop: 'initialValue', ref: { scope: 'page', name: 'unread' } },
    { type: 'addWidget', id: 'rate', widgetType: 'RatingBar', parentId: 'inputs-col', props: { initialValue: 2.5, iconSize: 30 } },
    { type: 'setActions', id: 'rate', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'stars' }, operation: 'set', value: { widget: 'rate' } }] },
    { type: 'addWidget', id: 'rate-seen', widgetType: 'Text', parentId: 'inputs-col' },
    { type: 'setBinding', id: 'rate-seen', prop: 'text', ref: { scope: 'page', name: 'stars' } },
    { type: 'addWidget', id: 'rate-show', widgetType: 'RatingBar', parentId: 'inputs-col', props: { interactive: false, iconCount: 3, icon: 'favorite', axis: 'vertical', iconPadding: 2, ratedColor: '#E91E63' } },
    { type: 'setBinding', id: 'rate-show', prop: 'initialValue', ref: { scope: 'page', name: 'stars' } },
    { type: 'addWidget', id: 'inputs-set', widgetType: 'Button', parentId: 'inputs-col', props: { label: 'Set inputs' } },
    { type: 'setActions', id: 'inputs-set', trigger: 'onTap', actions: [
      { type: 'setFormField', widget: 'qty', value: { literal: 99 } },
      { type: 'setFormField', widget: 'rate', value: { literal: 4 } },
    ] },
    { type: 'addWidget', id: 'inputs-reset', widgetType: 'Button', parentId: 'inputs-col', props: { label: 'Reset inputs' } },
    { type: 'setActions', id: 'inputs-reset', trigger: 'onTap', actions: [{ type: 'resetFormField', widget: 'qty' }, { type: 'resetFormField', widget: 'rate' }] },
    // Mouse regions: enter and exit actions with a cursor, and a non-opaque region without actions.
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'hovering', type: 'bool', initial: false } },
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'enters', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'zones', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'zone', widgetType: 'MouseRegion', parentId: 'zones', props: { cursor: 'click' } },
    { type: 'setActions', id: 'zone', trigger: 'onMouseEnter', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'hovering' }, operation: 'set', value: { literal: true } },
      { type: 'updateState', target: { scope: 'page', name: 'enters' }, operation: 'increment', value: { literal: 1 } },
    ] },
    { type: 'setActions', id: 'zone', trigger: 'onMouseExit', actions: [{ type: 'updateState', target: { scope: 'page', name: 'hovering' }, operation: 'set', value: { literal: false } }] },
    { type: 'addWidget', id: 'zone-box', widgetType: 'Container', parentId: 'zone', props: { width: 60, height: 40, color: '#B2DFDB' } },
    { type: 'addWidget', id: 'zone-pass', widgetType: 'MouseRegion', parentId: 'zones', props: { opaque: false, cursor: 'resizeLeftRight' } },
    { type: 'addWidget', id: 'zone-pass-box', widgetType: 'Container', parentId: 'zone-pass', props: { width: 60, height: 40 } },
    { type: 'addWidget', id: 'zone-state', widgetType: 'Text', parentId: 'zones' },
    { type: 'setBinding', id: 'zone-state', prop: 'text', ref: { scope: 'page', name: 'hovering' } },
    { type: 'addWidget', id: 'zone-enters', widgetType: 'Text', parentId: 'zones' },
    { type: 'setBinding', id: 'zone-enters', prop: 'text', ref: { scope: 'page', name: 'enters' } },
    // Timers: a countdown with hundredths and an On timer end action, a count-up to 2 s, and Start, Stop and Reset timer actions.
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'ended', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'page', pageId: 'catalog', variable: { name: 'readMs', type: 'int', initial: -1 } },
    { type: 'addWidget', id: 'timers', widgetType: 'Column', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'clock', widgetType: 'Timer', parentId: 'timers', props: { initialTime: 3000, format: 'ss.SS', fontSize: 30, fontWeight: 'w700', color: '#C62828' } },
    { type: 'setActions', id: 'clock', trigger: 'onTimerEnd', actions: [{ type: 'updateState', target: { scope: 'page', name: 'ended' }, operation: 'increment', value: { literal: 1 } }] },
    { type: 'addWidget', id: 'stopwatch', widgetType: 'Timer', parentId: 'timers', props: { timerType: 'countUp', initialTime: 0, endTime: 2000 } },
    { type: 'addWidget', id: 'clock-ended', widgetType: 'Text', parentId: 'timers' },
    { type: 'setBinding', id: 'clock-ended', prop: 'text', ref: { scope: 'page', name: 'ended' } },
    { type: 'addWidget', id: 'clock-read-text', widgetType: 'Text', parentId: 'timers' },
    { type: 'setBinding', id: 'clock-read-text', prop: 'text', ref: { scope: 'page', name: 'readMs' } },
    ...[['start', 'Start timers'], ['stop', 'Stop timers'], ['reset', 'Reset timers']].flatMap(([operation, label]) => [
      { type: 'addWidget', id: `timers-${operation}`, widgetType: 'Button', parentId: 'timers', props: { label } },
      { type: 'setActions', id: `timers-${operation}`, trigger: 'onTap', actions: [{ type: 'controlTimer', widget: 'clock', operation }, { type: 'controlTimer', widget: 'stopwatch', operation }] },
    ]),
    { type: 'addWidget', id: 'timers-read', widgetType: 'Button', parentId: 'timers', props: { label: 'Read timer' } },
    { type: 'setActions', id: 'timers-read', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'readMs' }, operation: 'set', value: { widget: 'clock' } }] },
    // Flippable cards and expandables with their fixed slots.
    { type: 'addWidget', id: 'cards', widgetType: 'Row', parentId: 'catalog-col' },
    { type: 'addWidget', id: 'flip', widgetType: 'FlippableCard', parentId: 'cards', props: { duration: 300 } },
    { type: 'addWidget', id: 'flip-v', widgetType: 'FlippableCard', parentId: 'cards', props: { direction: 'vertical', flipOnTap: false, editBack: true } },
    ...['flip', 'flip-v'].flatMap((card) => [
      { type: 'addWidget', id: `${card}-front`, widgetType: 'CardFront', parentId: card },
      { type: 'addWidget', id: `${card}-back`, widgetType: 'CardBack', parentId: card },
      { type: 'addWidget', id: `${card}-front-box`, widgetType: 'Container', parentId: `${card}-front`, props: { width: 80, height: 50, color: '#BBDEFB' } },
      { type: 'addWidget', id: `${card}-front-text`, widgetType: 'Text', parentId: `${card}-front-box`, props: { text: `${card} front` } },
      { type: 'addWidget', id: `${card}-back-box`, widgetType: 'Container', parentId: `${card}-back`, props: { width: 60, height: 70, color: '#FFCCBC' } },
      { type: 'addWidget', id: `${card}-back-text`, widgetType: 'Text', parentId: `${card}-back-box`, props: { text: `${card} back` } },
    ]),
    { type: 'addWidget', id: 'exp', widgetType: 'Expandable', parentId: 'catalog-col', props: { tapBodyToToggle: true, iconColor: '#3949AB', iconSize: 30, backgroundColor: '#F5F5F5' } },
    { type: 'addWidget', id: 'exp-open', widgetType: 'Expandable', parentId: 'catalog-col', props: { initiallyExpanded: true, showIcon: false, tapHeaderToToggle: false, headerAlignment: 'center' } },
    ...['exp', 'exp-open'].flatMap((section) => [
      { type: 'addWidget', id: `${section}-header`, widgetType: 'ExpandableHeader', parentId: section },
      { type: 'addWidget', id: `${section}-collapsed`, widgetType: 'ExpandableCollapsed', parentId: section },
      { type: 'addWidget', id: `${section}-expanded`, widgetType: 'ExpandableExpanded', parentId: section },
      { type: 'addWidget', id: `${section}-header-text`, widgetType: 'Text', parentId: `${section}-header`, props: { text: `${section} header` } },
      { type: 'addWidget', id: `${section}-collapsed-text`, widgetType: 'Text', parentId: `${section}-collapsed`, props: { text: `${section} summary` } },
      { type: 'addWidget', id: `${section}-expanded-text`, widgetType: 'Text', parentId: `${section}-expanded`, props: { text: `${section} details` } },
    ]),
    // A vector path with a dashed stroke, a page bottom bar, and a widget from the developer's own Dart file.
    { type: 'addWidget', id: 'vector', widgetType: 'VectorPath', parentId: 'catalog-col', props: { strokeColor: '#000000', dashPattern: '6 2 1' } },
    { type: 'addWidget', id: 'catalog-bar', widgetType: 'BottomBar', parentId: 'catalog-root', props: { backgroundColor: '#112233' } },
    { type: 'addWidget', id: 'catalog-bar-text', widgetType: 'Text', parentId: 'catalog-bar', props: { text: 'Checkout', color: '#FFFFFF' } },
    { type: 'setCustomWidget', custom: { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String', initial: '' }] } },
    { type: 'addWidget', id: 'ticker', widgetType: 'CustomWidget', parentId: 'catalog-col', props: { custom: 'ticker', height: 48 } },
    { type: 'setComponentArg', id: 'ticker', param: 'symbol', value: { literal: 'AAPL' } },
  ]);
  // Charts, calendar, PIN code, signature, barcode, Markdown, data table, carousel, drag and drop, pickers, loops,
  // parallel branches, gestures, animations, Hero transitions, accessibility settings and app lifecycle events.
  const set = (name, value) => ({ type: 'updateState', target: { scope: 'page', name }, operation: 'set', value });
  const count = (name) => ({ type: 'updateState', target: { scope: 'page', name }, operation: 'increment' });
  const button = (id, label, actions) => [{ type: 'addWidget', id, widgetType: 'Button', parentId: 'extras-col', props: { label } }, { type: 'setActions', id, trigger: 'onTap', actions }];
  const shown = (name) => [{ type: 'addWidget', id: `show-${name}`, widgetType: 'Text', parentId: 'extras-col' }, { type: 'setBinding', id: `show-${name}`, prop: 'text', ref: { scope: 'page', name } }];
  document = applyOperations(document, [
    { type: 'addPage', id: 'extras', rootId: 'extras-root', name: 'Extras', route: '/extras' },
    { type: 'addWidget', id: 'extras-scroll', widgetType: 'SingleChildScrollView', parentId: 'extras-root' },
    { type: 'addWidget', id: 'extras-col', widgetType: 'Column', parentId: 'extras-scroll', props: { crossAxisAlignment: 'stretch', spacing: 8 } },
    ...['day', 'pin', 'dropped', 'picked', 'clock', 'last', 'gesture'].map((name) => ({ type: 'addVariable', scope: 'page', pageId: 'extras', variable: { name, type: 'String', initial: name } })),
    ...['items', 'finished', 'resumed'].map((name) => ({ type: 'addVariable', scope: 'page', pageId: 'extras', variable: { name, type: 'int', initial: 0 } })),
    ...['slide', 'position'].map((name) => ({ type: 'addVariable', scope: 'page', pageId: 'extras', variable: { name, type: 'int', initial: 9 } })),
    { type: 'addVariable', scope: 'page', pageId: 'extras', variable: { name: 'signed', type: 'bool', initial: false } },
    ...['day', 'pin', 'dropped', 'picked', 'clock', 'last', 'gesture', 'items', 'finished', 'resumed', 'signed', 'slide', 'position'].flatMap(shown),
    { type: 'addWidget', id: 'bars', widgetType: 'BarChart', parentId: 'extras-col', props: { values: '4 -2 8', labels: 'Q1\nQ2\nQ3', showValues: true, valuePrefix: '$', decimals: 1, height: 120, barColor: 'theme.ink', semanticLabel: 'Sales per quarter' } },
    { type: 'addWidget', id: 'pie', widgetType: 'PieChart', parentId: 'extras-col', props: { values: '50 25 25', labels: 'One\nTwo\nThree', colors: '#FF0000\n#00FF00', hole: 0.5, diameter: 100 } },
    { type: 'addWidget', id: 'code', widgetType: 'Barcode', parentId: 'extras-col', props: { data: 'VF-2026' } },
    { type: 'addWidget', id: 'md', widgetType: 'Markdown', parentId: 'extras-col', props: { data: '# Title\nPlain **bold** text\n\n- First\n1. Second\n\n> Quote\n\n```\ncode\n```', fontSize: 15 } },
    { type: 'addWidget', id: 'table', widgetType: 'DataTable', parentId: 'extras-col', props: { columns: 'Name\nQty', rows: 'Tea | 12\nCoffee | 7\nJuice | 100', stripeColor: '#EEEEEE' } },
    { type: 'addWidget', id: 'carousel', widgetType: 'Carousel', parentId: 'extras-col', props: { height: 80, loop: false, autoPlay: 3000 } },
    ...['a', 'b', 'c'].map((name) => ({ type: 'addWidget', id: `slide-${name}`, widgetType: 'Text', parentId: 'carousel', props: { text: `Slide ${name}` } })),
    { type: 'setActions', id: 'carousel', trigger: 'onChanged', actions: [set('slide', { widget: 'carousel' })] },
    { type: 'addWidget', id: 'calendar', widgetType: 'Calendar', parentId: 'extras-col', props: { initialValue: '2026-12-18' } },
    { type: 'setActions', id: 'calendar', trigger: 'onChanged', actions: [set('day', { widget: 'calendar' })] },
    { type: 'addWidget', id: 'otp', widgetType: 'PinCode', parentId: 'extras-col', props: { length: 4, shape: 'underline' } },
    { type: 'setActions', id: 'otp', trigger: 'onCompleted', actions: [set('pin', { widget: 'otp' })] },
    { type: 'addWidget', id: 'sign', widgetType: 'Signature', parentId: 'extras-col' },
    { type: 'setActions', id: 'sign', trigger: 'onChanged', actions: [set('signed', { widget: 'sign' })] },
    { type: 'addWidget', id: 'drag-row', widgetType: 'Row', parentId: 'extras-col', props: { spacing: 20 } },
    ...['apple', 'stone'].flatMap((name) => [
      { type: 'addWidget', id: `drag-${name}`, widgetType: 'Draggable', parentId: 'drag-row', props: { data: name } },
      { type: 'addWidget', id: `drag-${name}-text`, widgetType: 'Text', parentId: `drag-${name}`, props: { text: name } },
    ]),
    { type: 'addWidget', id: 'zone-drop', widgetType: 'DragTarget', parentId: 'drag-row', props: { accepts: 'apple\npear' } },
    { type: 'addWidget', id: 'zone-drop-box', widgetType: 'Container', parentId: 'zone-drop', props: { width: 90, height: 50, color: '#DDDDDD' } },
    { type: 'setActions', id: 'zone-drop', trigger: 'onAccept', actions: [set('dropped', { widget: 'zone-drop' })] },
    ...button('reset-extras', 'Reset extras', ['calendar', 'otp', 'sign'].map((widget) => ({ type: 'resetFormField', widget }))),
    ...button('pick-date', 'Pick date', [{ type: 'pickDate', pick: 'date', initial: { literal: '2026-12-18' }, output: 'chosenDate' }, set('picked', { output: 'chosenDate' })]),
    ...button('pick-time', 'Pick time', [{ type: 'pickDate', pick: 'time', initial: { literal: '09:05' }, output: 'chosenTime' }, set('clock', { output: 'chosenTime' })]),
    { type: 'setApiCall', call: { id: 'people', name: 'List people', method: 'GET', url: 'https://example.com/people', headers: [], params: [], body: '', variables: [], paths: [{ name: 'people', path: '$.people', type: 'List' }] } },
    ...button('run-loop', 'Run loop', [
      { type: 'apiCall', call: 'people', args: {}, output: 'reply' },
      { type: 'loop', list: { output: 'reply', field: 'people' }, item: 'person', index: 'at', actions: [count('items'), set('last', { item: 'person', path: '$.name', type: 'String' }), set('position', { output: 'at' })] },
    ]),
    ...button('run-both', 'Run both', [
      { type: 'parallel', branches: ['First', 'Second'].map((name) => [{ type: 'alertDialog', title: { literal: name }, message: { literal: 'Waiting' }, dismiss: `Close ${name}` }]) },
      count('finished'),
    ]),
    { type: 'addWidget', id: 'gestures', widgetType: 'Container', parentId: 'extras-col', props: { height: 40, color: '#C5CAE9' } },
    ...[['onTap', 'tap'], ['onDoubleTap', 'double'], ['onLongPress', 'long']].map(([trigger, value]) => ({ type: 'setActions', id: 'gestures', trigger, actions: [set('gesture', { literal: value })] })),
    { type: 'setSemantics', id: 'gestures', semantics: { label: 'Gesture area', hint: 'Tap it' } },
    { type: 'addWidget', id: 'moving', widgetType: 'Text', parentId: 'extras-col', props: { text: 'Moving' } },
    { type: 'setAnimation', id: 'moving', animation: { effect: 'fade', trigger: 'action', duration: 400, delay: 0, curve: 'linear', repeat: false } },
    { type: 'addWidget', id: 'entering', widgetType: 'Text', parentId: 'extras-col', props: { text: 'Entering' } },
    { type: 'setAnimation', id: 'entering', animation: { effect: 'slideUp', trigger: 'load', duration: 500, delay: 100, curve: 'easeOut', repeat: false } },
    ...button('animate', 'Animate', [{ type: 'animate', widget: 'moving', operation: 'play' }]),
    ...button('animate-out', 'Animate out', [{ type: 'animate', widget: 'moving', operation: 'reverse' }]),
    { type: 'addWidget', id: 'heading', widgetType: 'Text', parentId: 'extras-col', props: { text: 'Chapter' } },
    { type: 'setSemantics', id: 'heading', semantics: { header: true } },
    { type: 'addWidget', id: 'ornament', widgetType: 'Text', parentId: 'extras-col', props: { text: 'Ornament' } },
    { type: 'setSemantics', id: 'ornament', semantics: { exclude: true } },
    { type: 'setPageActions', pageId: 'extras', trigger: 'onResume', actions: [count('resumed')] },
    { type: 'addPage', id: 'flight', rootId: 'flight-root', name: 'Flight', route: '/flight' },
    { type: 'addWidget', id: 'flight-col', widgetType: 'Column', parentId: 'flight-root' },
    { type: 'addWidget', id: 'photo-small', widgetType: 'Container', parentId: 'flight-col', props: { width: 40, height: 40, color: '#FF0000' } },
    { type: 'setHeroTag', id: 'photo-small', tag: 'photo' },
    { type: 'addPage', id: 'landing', rootId: 'landing-root', name: 'Landing', route: '/landing' },
    { type: 'addWidget', id: 'photo-large', widgetType: 'Container', parentId: 'landing-root', props: { width: 300, height: 300, color: '#FF0000' } },
    { type: 'setHeroTag', id: 'photo-large', tag: 'photo' },
    { type: 'setActions', id: 'photo-small', trigger: 'onTap', actions: [{ type: 'navigate', page: 'landing' }] },
    { type: 'addPage', id: 'rive', rootId: 'rive-root', name: 'Rive fixture', route: '/rive' },
    { type: 'addWidget', id: 'rive-col', widgetType: 'Column', parentId: 'rive-root' },
    { type: 'addWidget', id: 'rive-widget', widgetType: 'RiveAnimation', parentId: 'rive-col', props: { source: 'asset', path: 'assets/animations/loading.riv', stateMachine: 'button', autoAnimate: false, width: 120, height: 80, fit: 'contain', semanticLabel: 'Fixture Rive animation' } },
    // Cards that are swiped away, and headers that stick while their rows scroll.
    { type: 'addPage', id: 'decks', rootId: 'decks-root', name: 'Decks', route: '/decks' },
    { type: 'addWidget', id: 'decks-list', widgetType: 'ListView', parentId: 'decks-root' },
    ...['left', 'right'].map((name) => ({ type: 'addVariable', scope: 'page', pageId: 'decks', variable: { name, type: 'int', initial: 0 } })),
    ...['left', 'right'].flatMap((name) => [{ type: 'addWidget', id: `deck-${name}`, widgetType: 'Text', parentId: 'decks-list' }, { type: 'setBinding', id: `deck-${name}`, prop: 'text', ref: { scope: 'page', name } }]),
    { type: 'addWidget', id: 'deck', widgetType: 'SwipeableStack', parentId: 'decks-list', props: { height: 100, visibleCards: 2 } },
    ...['a', 'b', 'c'].map((name) => ({ type: 'addWidget', id: `card-${name}`, widgetType: 'Text', parentId: 'deck', props: { text: `Card ${name}` } })),
    { type: 'setActions', id: 'deck', trigger: 'onSwipeLeft', actions: [count('left')] },
    { type: 'setActions', id: 'deck', trigger: 'onSwipeRight', actions: [count('right')] },
    ...['one', 'two', 'three'].flatMap((name) => [
      { type: 'addWidget', id: `sticky-${name}`, widgetType: 'StickyHeader', parentId: 'decks-list' },
      { type: 'addWidget', id: `head-${name}`, widgetType: 'Container', parentId: `sticky-${name}`, props: { height: 40, color: '#C5CAE9' } },
      { type: 'addWidget', id: `head-${name}-tap`, widgetType: 'Text', parentId: `head-${name}`, props: { text: `Section ${name}` } },
      ...[1, 2].map((row) => ({ type: 'addWidget', id: `body-${name}-${row}`, widgetType: 'Container', parentId: `sticky-${name}`, props: { height: 150, color: '#FFFFFF' } })),
    ]),
    { type: 'setActions', id: 'head-one', trigger: 'onTap', actions: [count('left')] },
  ]);
  // The custom widget is the developer's own code: the Builder imports it and never generates it.
  await fs.mkdir(path.join(project, 'lib', 'custom'), { recursive: true });
  await fs.writeFile(path.join(project, 'lib', 'custom', 'stock_ticker.dart'), "import 'package:flutter/material.dart';\n\nclass StockTicker extends StatelessWidget {\n  const StockTicker({super.key, required this.symbol});\n\n  final String symbol;\n\n  @override\n  Widget build(BuildContext context) => Text('Ticker $symbol');\n}\n");
  const used = new Set(Object.values(document.widgets).map((widget) => widget.type));
  assert.deepEqual(registry.map((def) => def.type).filter((type) => !used.has(type)), [], 'the fixture covers every registry widget');

  const flutterBinary = process.platform === 'win32'
    ? (path.isAbsolute(flutter)
      ? flutter
      : (spawnSync('where.exe', [flutter], { encoding: 'utf8' }).stdout ?? '').split(/\r?\n/).find(Boolean) ?? flutter)
    : flutter;
  const dart = process.env.DART ?? (process.platform === 'win32'
    ? path.join(path.dirname(flutterBinary), 'cache', 'dart-sdk', 'bin', 'dart.exe')
    : spawnSync('which', ['dart'], { encoding: 'utf8' }).stdout.trim());
  const builder = makeFlutterBuilder({ formatter: makeDartFormatter(async () => dart) });
  // The API client and animation widgets use packages added explicitly to the disposable fixture.
  run(flutter, ['pub', 'add', 'http', '--offline', '--suppress-analytics']);
  run(flutter, ['pub', 'add', 'lottie', '--suppress-analytics']);
  run(flutter, ['pub', 'add', 'rive', '--suppress-analytics']);
  if (process.platform === 'win32') {
    // rive 0.14 uses a native Windows runtime; install it in the disposable fixture
    // so the behavioral test exercises the real asset path instead of a missing DLL.
    run(dart, ['run', 'rive_native:setup', '--verbose', '--clean', '--platform', 'windows']);
  }
  const riveCache = path.join(process.env.LOCALAPPDATA ?? '', 'Pub', 'Cache', 'hosted', 'pub.dev');
  const riveFolder = (await fs.readdir(riveCache)).filter((name) => name.startsWith('rive-0.14.')).sort().at(-1);
  assert.ok(riveFolder, 'the rive package cache is available for the local fixture');
  await fs.copyFile(path.join(riveCache, riveFolder, 'example', 'assets', 'button.riv'), path.join(project, 'assets', 'animations', 'loading.riv'));
  const result = await builder.handle({ action: 'generate', projectPath: project, files: generate(document) });
  assert.ok('data' in result, result.error);
  assert.equal(result.data.written.length, 55, JSON.stringify({ ...result.data, conflicts: result.data.conflicts?.map((entry) => entry.path) }));
  assert.equal(result.data.formatted, true);
  const entry = await builder.handle({ action: 'useEntry', projectPath: project, content: entryPoint() });
  assert.ok(entry.data?.backup, 'the template main.dart was backed up');

  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  await fs.mkdir(path.join(project, 'test'));
  await fs.writeFile(path.join(project, 'test', 'builder_test.dart'), `import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:builder_fixture/vibeforge/api_calls.dart';
import 'package:builder_fixture/vibeforge/app.dart';
import 'package:builder_fixture/vibeforge/app_colors.dart';
import 'package:builder_fixture/vibeforge/app_state.dart';
import 'package:builder_fixture/vibeforge/charts.dart';
import 'package:builder_fixture/vibeforge/shape_charts.dart';
import 'package:builder_fixture/vibeforge/count_controls.dart';
import 'package:builder_fixture/vibeforge/dividers.dart';
import 'package:builder_fixture/vibeforge/expandables.dart';
import 'package:builder_fixture/vibeforge/flip_cards.dart';
import 'package:builder_fixture/vibeforge/progress_bars.dart';
import 'package:builder_fixture/vibeforge/rating_bars.dart';
import 'package:builder_fixture/vibeforge/timers.dart';
import 'package:builder_fixture/vibeforge/tooltips.dart';

void main() {
  setUp(() => AppState.instance.reset());

  testWidgets('generated app renders, navigates and goes back', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.text('Fixture "Shop" \\$1'), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:title')), findsOneWidget);
    final title = tester.widget<Text>(find.byKey(const ValueKey('vf:title')));
    expect(title.data, 'It\\'s "quoted" \\$5\\nline two');
    expect(title.maxLines, 2);
    expect(title.style?.fontWeight, FontWeight.w700);
    expect(title.style?.color, const Color(0xFF1A237E));
    final box = tester.widget<Container>(find.byKey(const ValueKey('vf:box')));
    expect((box.decoration as BoxDecoration).borderRadius, BorderRadius.circular(8));
    expect(tester.widget<Expanded>(find.byKey(const ValueKey('vf:grow'))).flex, 2);
    final edges = tester.widget<Container>(find.byKey(const ValueKey('vf:edges')));
    expect(edges.padding, const EdgeInsets.fromLTRB(12, 10, 4, 4));
    expect(edges.margin, const EdgeInsets.fromLTRB(0, 0, 6, 0));
    expect((edges.decoration as BoxDecoration).borderRadius, const BorderRadius.only(topRight: Radius.circular(4), bottomRight: Radius.circular(12), bottomLeft: Radius.circular(4)));
    final edgesBox = tester.getRect(find.byKey(const ValueKey('vf:edges')));
    final edgesText = tester.getRect(find.text('Edges'));
    expect(edgesText.left - edgesBox.left, 12);
    expect(edgesText.top - edgesBox.top, 10);
    expect(find.bySemanticsLabel('Cart'), findsOneWidget);
    final image = tester.widget<Image>(find.byKey(const ValueKey('vf:image')));
    expect(image.alignment, Alignment.bottomRight);
    expect(image.fit, BoxFit.contain);
    expect(find.byType(FilledButton), findsOneWidget);
    expect(find.byType(OutlinedButton), findsOneWidget);
    expect(find.byType(TextButton), findsOneWidget);
    await tester.ensureVisible(find.byKey(const ValueKey('vf:go')));
    await tester.tap(find.byKey(const ValueKey('vf:go')));
    await tester.pumpAndSettle();
    expect(find.text('Order #42'), findsOneWidget);
    final details = tester.widget<Scaffold>(find.byKey(const ValueKey('vf:details-root')));
    expect(details.backgroundColor, const Color(0xFFFFF8E1));
    // Show default button off: a pushed page gets no automatic back button; the page's own Back button returns.
    expect(find.byType(BackButton), findsNothing);
    expect(tester.widget<AppBar>(find.byType(AppBar)).automaticallyImplyLeading, isFalse);
    await tester.tap(find.byKey(const ValueKey('vf:back')));
    await tester.pumpAndSettle();
    expect(find.text('Order #42'), findsNothing);
    expect(find.byKey(const ValueKey('vf:go')), findsOneWidget);
  });

  testWidgets('a styled button has its fill, text, shape, border, size and icon; a disabled one ignores taps; the theme is seeded and light', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
    expect(app.themeMode, ThemeMode.light);
    expect(app.theme?.colorScheme, ColorScheme.fromSeed(seedColor: const Color(0xFF00897B)));
    expect(app.darkTheme?.brightness, Brightness.dark);
    await tester.ensureVisible(find.byKey(const ValueKey('vf:go')));
    await tester.tap(find.byKey(const ValueKey('vf:go')));
    await tester.pumpAndSettle();
    final styled = find.byKey(const ValueKey('vf:styled'));
    final style = tester.widget<ElevatedButton>(styled).style!;
    expect(style.backgroundColor?.resolve(<WidgetState>{}), const Color(0xFF0038FF));
    expect(style.foregroundColor?.resolve(<WidgetState>{}), const Color(0xFFFFFFFF));
    expect(style.elevation?.resolve(<WidgetState>{}), 0);
    expect(style.padding?.resolve(<WidgetState>{}), const EdgeInsets.symmetric(horizontal: 20, vertical: 12));
    expect(style.shape?.resolve(<WidgetState>{}), RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)));
    expect(style.side?.resolve(<WidgetState>{}), const BorderSide(color: Color(0xFF001A80), width: 2));
    expect(style.textStyle?.resolve(<WidgetState>{})?.fontSize, 16);
    expect(style.textStyle?.resolve(<WidgetState>{})?.fontWeight, FontWeight.w600);
    expect(tester.getSize(find.byKey(const ValueKey('vf:styled'))).height, 52);
    expect(find.descendant(of: styled, matching: find.byIcon(Icons.shopping_cart)), findsOneWidget);
    final locked = tester.widget<ElevatedButton>(find.byKey(const ValueKey('vf:locked')));
    expect(locked.onPressed, isNull);
    expect(locked.style?.backgroundColor?.resolve({WidgetState.disabled}), const Color(0xFFE0E0E0));
    expect(locked.style?.foregroundColor?.resolve({WidgetState.disabled}), const Color(0xFF9E9E9E));
  });

  testWidgets('theme colors follow the theme mode, a tab bar shows the selected tab view, and a sparkline has its own width', (tester) async {
    Color? fill() => (tester.widget<Container>(find.byKey(const ValueKey('vf:themed-box'))).color);
    Color? ink() => tester.widget<Text>(find.byKey(const ValueKey('vf:themed-text'))).style?.color;
    await tester.pumpWidget(MaterialApp(theme: ThemeData(extensions: const [AppColors.light]), home: VibeForgeApp.pageFor('/catalog')!));
    expect(fill(), const Color(0xFFF5F6F8));
    expect(ink(), const Color(0xFF141414));
    await tester.pumpWidget(MaterialApp(theme: ThemeData(brightness: Brightness.dark, extensions: const [AppColors.dark]), home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    expect(fill(), const Color(0xFF1B1E24));
    expect(ink(), const Color(0xFFF2F4F7));
    // Without the extension the light colors apply.
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    expect(fill(), const Color(0xFFF5F6F8));
    // Tabs: Statistics is shown first; tapping News shows its view only, and the bar uses the set colors.
    expect(find.text('Market cap'), findsOneWidget);
    expect(find.text('No news today'), findsNothing);
    final bar = tester.widget<TabBar>(find.descendant(of: find.byKey(const ValueKey('vf:tabs')), matching: find.byType(TabBar)));
    expect(bar.labelColor, const Color(0xFF141414));
    expect(bar.indicatorColor, const Color(0xFF0038FF));
    await tester.ensureVisible(find.text('News'));
    await tester.tap(find.text('News'));
    await tester.pumpAndSettle();
    expect(find.text('No news today'), findsOneWidget);
    expect(find.text('Market cap'), findsNothing);
    expect(tester.getSize(find.byKey(const ValueKey('vf:tab-news'))).height, 90);
    // The sparkline keeps its own width beside the label in the Row.
    expect(tester.getSize(find.byKey(const ValueKey('vf:spark'))), const Size(56, 28));
    // Haptic feedback actions reach the platform channel in order.
    final haptics = <Object?>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'HapticFeedback.vibrate') haptics.add(call.arguments);
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
    await tester.ensureVisible(find.byKey(const ValueKey('vf:buzz')));
    await tester.tap(find.byKey(const ValueKey('vf:buzz')));
    await tester.pumpAndSettle();
    expect(haptics, ['HapticFeedbackType.mediumImpact', 'HapticFeedbackType.selectionClick']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('page parameters arrive from a Navigate action, default without one, and parse from a URL query', (tester) async {
    String shown(String name) => tester.widget<Text>(find.byKey(ValueKey('vf:details-$name'))).data!;
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('vf:go')));
    await tester.tap(find.byKey(const ValueKey('vf:go')));
    await tester.pumpAndSettle();
    expect([shown('orderId'), shown('note'), shown('ratio'), shown('rush')], ['42', 'none', '1.5', 'false']);
    await tester.tap(find.byKey(const ValueKey('vf:back')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('vf:go-args')));
    await tester.tap(find.byKey(const ValueKey('vf:go-args')));
    await tester.pumpAndSettle();
    expect([shown('orderId'), shown('note'), shown('ratio'), shown('rush')], ['7', 'Gift wrap', '0.25', 'true']);
    // A deep link carries the values as text; an invalid number falls back to the default.
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/orders?orderId=5&note=Hi%20there&ratio=x&rush=true')!));
    await tester.pumpAndSettle();
    expect([shown('orderId'), shown('note'), shown('ratio'), shown('rush')], ['5', 'Hi there', '1.5', 'true']);
  });

  testWidgets('Container gradients and box shadows render where and how they are configured', (tester) async {
    tester.view.physicalSize = const Size(400, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    BoxDecoration decoration(String id) => tester.widget<Container>(find.byKey(ValueKey('vf:$id'))).decoration! as BoxDecoration;
    expect(decoration('deco-band').color, isNull, reason: 'the gradient replaces the fill');
    final linear = decoration('deco-band').gradient! as LinearGradient;
    expect(linear.colors, const [Color(0xFF000000), Color(0xFFFFFFFF)]);
    expect(linear.stops, const [0.0, 1.0]);
    final radial = decoration('deco-glow').gradient! as RadialGradient;
    expect(radial.radius, 0.5);
    final shadow = decoration('deco-shadow').boxShadow!.single;
    expect(shadow.offset, const Offset(6, 6));
    expect(shadow.blurRadius, 0);
    // Rendered pixels: the band runs from dark to light left to right, and the hard shadow lies 6 px right of and below the box.
    final boundary = tester.renderObject<RenderRepaintBoundary>(find.ancestor(of: find.byKey(const ValueKey('vf:deco-band')), matching: find.byType(RepaintBoundary)).first);
    final origin = boundary.localToGlobal(Offset.zero);
    final bytes = (await tester.runAsync(() async => (await boundary.toImage()).toByteData()))!;
    int brightness(Offset global) {
      final local = global - origin;
      final index = (local.dy.floor() * boundary.size.width.round() + local.dx.floor()) * 4;
      return (bytes.getUint8(index) + bytes.getUint8(index + 1) + bytes.getUint8(index + 2)) ~/ 3;
    }
    final band = tester.getRect(find.byKey(const ValueKey('vf:deco-band')));
    expect(brightness(band.centerLeft + const Offset(2, 0)), lessThan(20));
    expect(brightness(band.center), inInclusiveRange(100, 155));
    expect(brightness(band.centerRight - const Offset(3, 0)), greaterThan(235));
    final glow = tester.getRect(find.byKey(const ValueKey('vf:deco-glow')));
    expect(brightness(glow.center), greaterThan(235), reason: 'the radial gradient starts white at its center');
    final box = tester.getRect(find.byKey(const ValueKey('vf:deco-shadow')));
    expect(brightness(box.bottomRight + const Offset(3, 3)), lessThan(20), reason: 'inside the offset shadow');
    expect(brightness(box.topRight + const Offset(3, 2)), greaterThan(200), reason: 'above where the offset shadow starts');
    expect(brightness(box.center), greaterThan(235), reason: 'the box itself is white');
  });

  testWidgets('catalog layout widgets build with their generated properties', (tester) async {
    tester.view.physicalSize = const Size(400, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    final stack = tester.widget<Stack>(find.byKey(const ValueKey('vf:stack')));
    expect(stack.alignment, AlignmentDirectional.center);
    final badge = tester.widget<Positioned>(find.byKey(const ValueKey('vf:badge')));
    expect([badge.top, badge.right, badge.left], [8, 8, null]);
    final stackBox = tester.getRect(find.byKey(const ValueKey('vf:stack')));
    final star = tester.getRect(find.byKey(const ValueKey('vf:badge-icon')));
    expect(stackBox.right - star.right, 8);
    expect(star.top - stackBox.top, 8);
    expect(tester.widget<Align>(find.byKey(const ValueKey('vf:corner'))).alignment, Alignment.bottomLeft);
    expect(tester.getRect(find.text('Corner')).left, stackBox.left);
    final list = tester.widget<ListView>(find.byKey(const ValueKey('vf:list')));
    expect(list.shrinkWrap, isTrue);
    expect(tester.getTopLeft(find.text('List two')).dy - tester.getBottomLeft(find.text('List one')).dy, 6);
    expect(tester.getSize(find.byKey(const ValueKey('vf:strip'))).height, 64);
    final strip = tester.widget<ListView>(find.descendant(of: find.byKey(const ValueKey('vf:strip')), matching: find.byType(ListView)));
    expect(strip.scrollDirection, Axis.horizontal);
    final card = tester.widget<Card>(find.byKey(const ValueKey('vf:strip-a')));
    expect(card.elevation, 3);
    expect(card.color, const Color(0xFFFFF3E0));
    final grid = tester.getSize(find.byKey(const ValueKey('vf:cell-1')));
    expect(grid.width / grid.height, closeTo(2, 0.01));
    expect(tester.getTopLeft(find.byKey(const ValueKey('vf:cell-4'))).dy, greaterThan(tester.getTopLeft(find.byKey(const ValueKey('vf:cell-1'))).dy));
    final wrap = tester.widget<Wrap>(find.byKey(const ValueKey('vf:tags')));
    expect([wrap.spacing, wrap.runSpacing, wrap.alignment], [8, 4, WrapAlignment.center]);
    final flexible = tester.widget<Flexible>(find.byKey(const ValueKey('vf:split-flex')));
    expect([flexible.flex, flexible.fit], [2, FlexFit.tight]);
    final row = tester.getSize(find.byKey(const ValueKey('vf:split')));
    final end = tester.getSize(find.text('End'));
    expect(tester.getSize(find.byKey(const ValueKey('vf:split-box'))).width, closeTo((row.width - end.width) * 2 / 3, 0.5));
    final ratio = tester.getSize(find.byKey(const ValueKey('vf:ratio')));
    expect(ratio.width / ratio.height, closeTo(4, 0.01));
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/orders')!));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('vf:media-image')), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:media-video')), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:lottie')), findsOneWidget);
    // The Rive page is generated and analyzed, but is kept off the VM test
    // routes because rive_native's Windows flutter_tester runtime is native.
    expect(VibeForgeApp.pageFor('/rive'), isNotNull);
    expect(find.text('Unsupported media type: video'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('dividers, transforms and blurs build with their reference properties', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    // A dashed divider 200 wide in a 20 high box, painted by the generated StyledDivider.
    expect(tester.getSize(key('rule-dash')), const Size(200, 20));
    final dashed = tester.widget<StyledDivider>(find.descendant(of: key('rule-dash'), matching: find.byType(StyledDivider)));
    expect([dashed.style, dashed.thickness, dashed.color, dashed.indent, dashed.endIndent], [LineStyle.dashed, 2, const Color(0xFFFF0000), 10, 10]);
    final solid = tester.widget<Divider>(key('rule-solid'));
    expect([solid.thickness, solid.indent, solid.color], [3, 8, const Color(0xFF00FF00)]);
    expect(tester.getSize(key('rule-solid')).height, 16, reason: 'the default space');
    // Vertical dividers fill the row height unless given a height.
    expect(tester.getSize(key('vrule')), const Size(24, 40));
    expect(tester.widget<StyledDivider>(key('vrule')).style, LineStyle.dotted);
    expect(tester.widget<StyledDivider>(key('vrule-dash-dot')).style, LineStyle.dashDotted);
    expect(tester.getSize(key('vrule-dash-dot')), const Size(16, 40));
    expect(tester.getSize(key('vrule-solid')), const Size(16, 20));
    expect(tester.widget<VerticalDivider>(find.descendant(of: key('vrule-solid'), matching: find.byType(VerticalDivider))).thickness, 2);
    // Rotate 90 degrees clockwise, scale from the top-left corner, skew, and translate by an offset.
    final spin = tester.widget<Transform>(key('spin')).transform.storage;
    expect([spin[0], spin[1]], [closeTo(0, 1e-9), closeTo(1, 1e-9)]);
    final grow = tester.widget<Transform>(key('enlarge'));
    expect([grow.transform.storage[0], grow.transform.storage[5], grow.alignment], [2, 0.5, const Alignment(-1, -1)]);
    expect(tester.getTopLeft(key('enlarge-box')), tester.getTopLeft(key('enlarge')), reason: 'scaling from the top-left corner keeps it in place');
    expect(tester.getBottomRight(key('enlarge-box')) - tester.getTopLeft(key('enlarge-box')), const Offset(80, 10));
    expect(tester.widget<Transform>(key('lean')).transform.storage[4], closeTo(0.5463, 1e-4), reason: 'tan of 0.5 radians');
    expect(tester.getTopLeft(key('shift-box')) - tester.getTopLeft(key('shift')), const Offset(30, -5));
    expect(tester.getSize(key('shift')), const Size(40, 20), reason: 'a transform does not change layout');
    // A backdrop blur clipped to a rounded rectangle; a child blur clipped to a circle, switched off by a variable.
    final frost = tester.widget<ClipRRect>(key('frost'));
    expect(frost.borderRadius, BorderRadius.circular(12));
    expect(tester.widget<BackdropFilter>(find.descendant(of: key('frost'), matching: find.byType(BackdropFilter))).enabled, isTrue);
    expect(find.descendant(of: key('soft'), matching: find.byType(ImageFiltered)), findsOneWidget);
    expect(tester.widget<ClipOval>(key('soft')), isNotNull);
    expect(tester.widget<ImageFiltered>(find.descendant(of: key('soft'), matching: find.byType(ImageFiltered))).enabled, isFalse);
    expect(tester.widget<ImageFiltered>(key('blur-plain')).enabled, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('badges sit on their corner with bound text and visibility; tooltips show by trigger, direction and timing', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    Finder pill(String id) => find.descendant(of: key(id), matching: find.byType(Material));
    // The bound count, centered on the top end corner, in the badge color with elevation.
    expect(find.descendant(of: key('badge-end'), matching: find.text('3')), findsOneWidget);
    expect(tester.getCenter(pill('badge-end')), tester.getTopRight(key('badge-end-box')));
    expect([tester.widget<Material>(pill('badge-end')).color, tester.widget<Material>(pill('badge-end')).elevation], [const Color(0xFF1565C0), 2]);
    // The start corner moved by the padding.
    expect(tester.getCenter(pill('badge-start')), tester.getTopLeft(key('badge-start-box')) + const Offset(4, 2));
    expect(find.text('New'), findsOneWidget);
    // Show badge bound to a false variable scales the badge to nothing and hides it from semantics.
    expect(tester.widget<AnimatedScale>(find.descendant(of: key('badge-off'), matching: find.byType(AnimatedScale))).scale, 0);

    await tester.ensureVisible(key('tips'));
    await tester.pumpAndSettle();
    final away = tester.getTopLeft(key('tips')) + const Offset(390, 20);
    // Long press shows the default tooltip above, the tail tip 4 above the child, while held and for 1500 ms after release.
    expect(find.text('Held'), findsNothing);
    final press = await tester.startGesture(tester.getCenter(key('tip-press-box')));
    await tester.pump(kLongPressTimeout + const Duration(milliseconds: 10));
    expect(find.text('Held'), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
    expect(find.text('Held'), findsOneWidget, reason: 'still held');
    await press.up();
    await tester.pump();
    final held = find.ancestor(of: find.text('Held'), matching: find.byType(Material)).first;
    expect(tester.getBottomLeft(held).dy, tester.getTopLeft(key('tip-press-box')).dy - 4);
    expect(tester.getCenter(held).dx, tester.getCenter(key('tip-press-box')).dx);
    await tester.pump(const Duration(milliseconds: 1499));
    expect(find.text('Held'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 2));
    expect(find.text('Held'), findsNothing);
    // A tap tooltip on the right with its offset, tail, color, elevation and radius; a tap elsewhere hides it.
    await tester.tap(key('tip-tap-box'));
    await tester.pump();
    final tapped = find.ancestor(of: find.text('Tapped'), matching: find.byType(Material)).first;
    expect(tester.getTopLeft(tapped).dx, tester.getTopRight(key('tip-tap-box')).dx + 6);
    expect(tester.getCenter(tapped).dy, tester.getCenter(key('tip-tap-box')).dy);
    final bubble = tester.widget<Material>(tapped);
    final shape = bubble.shape! as TailShape;
    expect([bubble.color, bubble.elevation, shape.direction, shape.tailLength, shape.radius], [const Color(0xFF263238), 4, TooltipDirection.right, 10, 8]);
    expect(tester.getTopLeft(find.text('Tapped')).dx - tester.getTopLeft(tapped).dx, 18, reason: 'padding plus the tail on the tail side');
    await tester.tapAt(away);
    await tester.pump();
    expect(find.text('Tapped'), findsNothing);
    // Hovering shows the tooltip below after the wait duration; leaving hides it.
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: away);
    addTearDown(mouse.removePointer);
    await mouse.moveTo(tester.getCenter(key('tip-hover-box')));
    await tester.pump(const Duration(milliseconds: 499));
    expect(find.text('Hovered'), findsNothing);
    await tester.pump(const Duration(milliseconds: 2));
    expect(find.text('Hovered'), findsOneWidget);
    final hovered = find.ancestor(of: find.text('Hovered'), matching: find.byType(Material)).first;
    expect(tester.getTopLeft(hovered).dy, tester.getBottomLeft(key('tip-hover-box')).dy + 4);
    await mouse.moveTo(away);
    await tester.pump();
    expect(find.text('Hovered'), findsNothing);
    final semantics = tester.ensureSemantics();
    await tester.pump();
    expect(tester.getSemantics(find.descendant(of: key('tip-hover'), matching: find.byType(Semantics)).first).tooltip, 'Hovered');
    semantics.dispose();
    expect(tester.takeException(), isNull);
  });

  testWidgets('progress bars draw circles and bars with their reference properties and animate their fill', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    double painted(String id) {
      final paint = tester.widget<CustomPaint>(find.descendant(of: key(id), matching: find.byType(CustomPaint)).first);
      return (paint.painter as dynamic).value as double;
    }
    // An animated bar starts empty and fills over 800 ms; the others show their value at once.
    await tester.pump();
    expect(painted('ring-anim'), 0);
    expect(painted('ring'), closeTo(0.68, 1e-9));
    await tester.pump(const Duration(milliseconds: 400));
    expect(painted('ring-anim'), allOf(greaterThan(0), lessThan(1)));
    await tester.pumpAndSettle();
    expect(painted('ring-anim'), 1);
    // Circular: diameter, thickness, start angle, round cap, color and centered text.
    expect(tester.getSize(key('ring')), const Size(60, 60));
    final ring = tester.widget<ValueProgressBar>(key('ring'));
    expect([ring.linear, ring.thickness, ring.startAngle, ring.strokeCap, ring.progressColor], [false, 6, 90, StrokeCap.round, const Color(0xFF2E7D32)]);
    expect(tester.getCenter(find.text('68%')), tester.getCenter(key('ring')));
    expect(tester.getSemantics(key('ring')).value, '68%');
    // Linear: bound progress and text, width, thickness and end radius; without a width it fills its parent.
    expect(tester.getSize(key('bar')), const Size(200, 10));
    expect(painted('bar'), 0.25);
    expect(find.descendant(of: key('bar'), matching: find.text('0.25')), findsOneWidget);
    expect(tester.widget<ValueProgressBar>(key('bar')).endRadius, 5);
    expect(tester.getSize(key('bar-fill')), Size(tester.getSize(key('rules-col')).width, 8));
    // Line chart: full width at its height, the series for done = 0.25, and a tap shows the nearest value.
    expect(tester.getSize(key('trend')), Size(tester.getSize(key('rules-col')).width, 80));
    expect(tester.widget<LineChartView>(key('trend')).values, [1.0, 3.0, 2.0, 5.0]);
    await tester.ensureVisible(key('trend'));
    await tester.pumpAndSettle();
    await tester.tapAt(tester.getTopRight(key('trend')) + const Offset(-2, 40));
    await tester.pumpAndSettle();
    expect(find.text('\\$5.0'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('count controllers and rating bars keep their value, run On change and follow form actions', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    Future<void> tap(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }
    Finder inside(String id, Finder finder) => find.descendant(of: key(id), matching: finder);
    IconButton button(String id, String tooltip) => tester.widget<IconButton>(inside(id, find.byWidgetPredicate((w) => w is IconButton && w.tooltip == tooltip)));
    String count(String id) => tester.widget<Text>(inside(id, find.byType(Text))).data!;
    // Initial count 4 between 0 and 5 with step 2: increment stops at 5 and disables; On change sets the page variable.
    expect(count('qty'), '4');
    expect(tester.getSize(key('qty')), const Size(160, 50));
    final box = tester.widget<CountControl>(key('qty'));
    expect([box.fillColor, box.borderRadius, box.elevation, box.fontWeight, box.circle], [const Color(0xFFFFF3E0), BorderRadius.circular(25), 1, FontWeight.w700, false]);
    await tap(inside('qty', find.byTooltip('Increase')));
    expect(count('qty'), '5');
    expect(tester.widget<Text>(key('qty-seen')).data, '5');
    expect(button('qty', 'Increase').onPressed, isNull);
    await tap(inside('qty', find.byTooltip('Decrease')));
    await tap(inside('qty', find.byTooltip('Decrease')));
    await tap(inside('qty', find.byTooltip('Decrease')));
    expect(count('qty'), '0');
    expect(button('qty', 'Decrease').onPressed, isNull);
    expect(tester.widget<Text>(key('qty-seen')).data, '0');
    // Bound initial count 3 with only a maximum of 3: increment is disabled, decrement goes below 0.
    expect(count('qty-capped'), '3');
    expect(tester.widget<CountControl>(key('qty-capped')).circle, isTrue);
    expect(button('qty-capped', 'Increase').onPressed, isNull);
    for (var i = 0; i < 4; i++) {
      await tap(inside('qty-capped', find.byTooltip('Decrease')));
    }
    expect(count('qty-capped'), '-1');
    // Rating 2.5 fills two icons and half of the third; tapping the fourth rates 4 and runs On change.
    final stars = inside('rate', find.byType(Align));
    expect(tester.widgetList<Align>(stars).map((align) => align.widthFactor), [1, 1, 0.5, 0, 0]);
    expect(tester.getSize(inside('rate', find.byType(Icon)).first), const Size(30, 30));
    await tap(inside('rate', find.byType(GestureDetector)).at(3));
    expect(tester.widget<IconRatingBar>(key('rate')).rating, 4);
    expect(tester.widget<Text>(key('rate-seen')).data, '4.0');
    // The display-only vertical rating follows the bound variable and ignores taps.
    final shown = tester.widget<IconRatingBar>(key('rate-show'));
    expect([shown.rating, shown.onChanged, shown.vertical, shown.count, shown.padding], [4, isNull, isTrue, 3, 2]);
    expect(tester.getSize(key('rate-show')), const Size(28, 84));
    await tap(inside('rate-show', find.byType(GestureDetector)).first);
    expect(tester.widget<IconRatingBar>(key('rate-show')).rating, 4);
    // Set form field clamps to the limits; Reset form field restores the initial values.
    await tap(find.text('Set inputs'));
    expect(count('qty'), '5');
    expect(tester.widget<IconRatingBar>(key('rate')).rating, 4);
    await tap(find.text('Reset inputs'));
    expect(count('qty'), '4');
    expect(tester.widget<IconRatingBar>(key('rate')).rating, 2.5);
    expect(tester.takeException(), isNull);
  });

  testWidgets('mouse regions run their enter and exit actions and set the cursor', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    await tester.ensureVisible(key('zones'));
    await tester.pumpAndSettle();
    final zone = tester.widget<MouseRegion>(key('zone'));
    expect([zone.cursor, zone.opaque, zone.onEnter != null, zone.onExit != null], [SystemMouseCursors.click, isTrue, isTrue, isTrue]);
    final pass = tester.widget<MouseRegion>(key('zone-pass'));
    expect([pass.cursor, pass.opaque, pass.onEnter, pass.onExit], [SystemMouseCursors.resizeLeftRight, isFalse, isNull, isNull]);
    String text(String id) => tester.widget<Text>(key(id)).data!;
    expect([text('zone-state'), text('zone-enters')], ['false', '0']);
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: tester.getTopLeft(key('zones')) - const Offset(0, 30));
    addTearDown(mouse.removePointer);
    await mouse.moveTo(tester.getCenter(key('zone-box')));
    await tester.pump();
    expect([text('zone-state'), text('zone-enters')], ['true', '1']);
    expect(RendererBinding.instance.mouseTracker.debugDeviceActiveCursor(1), SystemMouseCursors.click);
    await mouse.moveTo(tester.getCenter(key('zone-pass-box')));
    await tester.pump();
    expect([text('zone-state'), text('zone-enters')], ['false', '1']);
    expect(RendererBinding.instance.mouseTracker.debugDeviceActiveCursor(1), SystemMouseCursors.resizeLeftRight);
    await mouse.moveTo(tester.getCenter(key('zone-box')));
    await tester.pump();
    expect(text('zone-enters'), '2');
    expect(tester.takeException(), isNull);
  });

  testWidgets('timers count down and up, run On timer end once, and follow Start, Stop and Reset timer actions', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    String shown(String id) => tester.widget<Text>(find.descendant(of: key(id), matching: find.byType(Text))).data!;
    String text(String id) => tester.widget<Text>(key(id)).data!;
    Future<void> press(String label) async {
      await tester.ensureVisible(find.text(label));
      await tester.pump();
      await tester.tap(find.text(label));
      await tester.pump();
    }
    expect([shown('clock'), shown('stopwatch')], ['03.00', '00:00']);
    final style = tester.widget<Text>(find.descendant(of: key('clock'), matching: find.byType(Text))).style!;
    expect([style.fontSize, style.fontWeight, style.color], [30, FontWeight.w700, const Color(0xFFC62828)]);
    expect(tester.widget<CountTimer>(key('clock')).controller.tick, const Duration(milliseconds: 10));
    expect(tester.widget<CountTimer>(key('stopwatch')).controller.tick, const Duration(milliseconds: 100));
    // Start runs both; a second Start does not restart them.
    await press('Start timers');
    await tester.pump(const Duration(milliseconds: 1000));
    expect([shown('clock'), shown('stopwatch')], ['02.00', '00:01']);
    await press('Start timers');
    await tester.pump(const Duration(milliseconds: 500));
    expect(shown('clock'), '01.50');
    // Stop keeps the time; the timer value reads as milliseconds.
    await press('Stop timers');
    await tester.pump(const Duration(seconds: 1));
    expect(shown('clock'), '01.50');
    await press('Read timer');
    expect(text('clock-read-text'), '1500');
    // Starting again finishes the countdown at zero and runs On timer end once; the count-up stops at its end.
    await press('Start timers');
    await tester.pump(const Duration(milliseconds: 1600));
    expect([shown('clock'), shown('stopwatch'), text('clock-ended')], ['00.00', '00:02', '1']);
    await press('Start timers');
    await tester.pump(const Duration(seconds: 1));
    expect([shown('clock'), text('clock-ended')], ['00.00', '1'], reason: 'an ended timer does not start until reset');
    // Reset returns both to their initial time; a running timer is released with the page.
    await press('Reset timers');
    expect([shown('clock'), shown('stopwatch')], ['03.00', '00:00']);
    await press('Start timers');
    await tester.pump(const Duration(milliseconds: 250));
    expect(shown('clock'), '02.75');
    await tester.pumpWidget(const SizedBox());
    expect(formatTimer(4530000, 'HH:mm:ss.SS'), '01:15:30.00');
    expect(formatTimer(4530000, 'mm:ss'), '75:30');
    expect(tester.takeException(), isNull);
  });

  testWidgets('flippable cards turn over and expandables toggle by icon, header and body', (tester) async {
    // Keep the whole catalog in the test viewport. On Windows Flutter's test
    // binding reserves more scaffold space than the nominal view height,
    // which otherwise leaves the flippable cards outside the hit-test area.
    tester.view.physicalSize = const Size(400, 6000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/catalog')!));
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    int side(String id) => tester.widget<IndexedStack>(find.descendant(of: key(id), matching: find.byType(IndexedStack))).index!;
    Future<void> tap(Finder finder) async {
      await tester.scrollUntilVisible(finder.first, 200, maxScrolls: 50, scrollable: find.descendant(of: key('catalog-scroll'), matching: find.byType(Scrollable)).first);
      await tester.pumpAndSettle();
      await tester.tap(finder);
    }
    // The card keeps the larger side's size; a tap turns it in 300 ms, passing edge-on at the half.
    expect(side('flip'), 0);
    expect(tester.getSize(key('flip')), const Size(80, 70));
    expect(find.text('flip front').hitTestable(), findsOneWidget);
    expect(tester.widget<FlipCard>(key('flip')).duration, const Duration(milliseconds: 300));
    await tap(find.text('flip front'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(side('flip'), 0, reason: 'still turning the front away');
    await tester.pump(const Duration(milliseconds: 100));
    expect(side('flip'), 1);
    await tester.pumpAndSettle();
    expect(find.text('flip back').hitTestable(), findsOneWidget);
    expect(tester.getSize(key('flip')), const Size(80, 70));
    await tap(find.text('flip back'));
    await tester.pumpAndSettle();
    expect(side('flip'), 0);
    // Flip on tap off: a tap does nothing, but the card still turns from code, vertically. Edit back of card is canvas only.
    expect(side('flip-v'), 0);
    await tap(find.text('flip-v front'));
    await tester.pumpAndSettle();
    expect(side('flip-v'), 0);
    tester.state<FlipCardState>(key('flip-v')).flip();
    await tester.pumpAndSettle();
    expect([side('flip-v'), tester.widget<FlipCard>(key('flip-v')).vertical], [1, isTrue]);
    // Expandable: collapsed first; the icon, the header and the body (Tap body on) toggle it.
    Finder shown(String text) => find.text(text).hitTestable();
    expect([shown('exp summary'), shown('exp details')], [findsOneWidget, findsNothing]);
    final icon = tester.widget<IconButton>(find.descendant(of: key('exp'), matching: find.byType(IconButton)));
    expect([icon.iconSize, icon.color, icon.tooltip], [30, const Color(0xFF3949AB), 'Expand']);
    await tap(find.descendant(of: key('exp'), matching: find.byType(IconButton)));
    await tester.pumpAndSettle();
    expect([shown('exp summary'), shown('exp details')], [findsNothing, findsOneWidget]);
    expect(tester.state<ExpandableSectionState>(key('exp')).isExpanded, isTrue);
    await tap(find.text('exp header'));
    await tester.pumpAndSettle();
    expect(shown('exp summary'), findsOneWidget);
    await tap(find.text('exp summary'));
    await tester.pumpAndSettle();
    expect(shown('exp details'), findsOneWidget);
    expect(tester.widget<ColoredBox>(find.descendant(of: key('exp'), matching: find.byType(ColoredBox)).first).color, const Color(0xFFF5F5F5));
    // Initially expanded, no icon, header taps ignored, header centered.
    expect(shown('exp-open details'), findsOneWidget);
    expect(find.descendant(of: key('exp-open'), matching: find.byType(IconButton)), findsNothing);
    await tap(find.text('exp-open header'));
    await tester.pumpAndSettle();
    expect(shown('exp-open details'), findsOneWidget);
    expect(tester.getCenter(find.text('exp-open header')).dx, closeTo(tester.getCenter(key('exp-open')).dx, 0.5));
    expect(tester.takeException(), isNull);
  });

  testWidgets('every form input keeps and changes its own state', (tester) async {
    tester.view.physicalSize = const Size(400, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/sign-up')!));
    await tester.pumpAndSettle();
    TextField field(String id) => tester.widget<TextField>(find.byKey(ValueKey('vf:$id')));
    expect(field('email').keyboardType, TextInputType.emailAddress);
    expect(field('email').decoration?.hintText, 'you@example.com');
    await tester.enterText(find.byKey(const ValueKey('vf:email')), 'a@b.co');
    expect(field('email').controller!.text, 'a@b.co');
    expect(field('password').obscureText, isTrue);
    expect(field('password').controller!.text, 'secret');
    expect(field('notes').maxLines, isNull);
    expect(field('notes').enabled, isFalse);
    expect(find.byKey(const ValueKey('vf:credit-card')), findsOneWidget);
    expect(find.text('Card number'), findsOneWidget);
    expect(find.text('Expiration date'), findsOneWidget);
    expect(find.text('CVV'), findsOneWidget);

    expect(tester.widget<Switch>(find.byKey(const ValueKey('vf:switch'))).value, isFalse);
    await tester.tap(find.byKey(const ValueKey('vf:switch')));
    await tester.pump();
    expect(tester.widget<Switch>(find.byKey(const ValueKey('vf:switch'))).value, isTrue);
    expect(tester.widget<Switch>(find.byKey(const ValueKey('vf:switch'))).activeTrackColor, const Color(0xFF2E7D32));
    await tester.tap(find.byKey(const ValueKey('vf:check')));
    await tester.pump();
    expect(tester.widget<Checkbox>(find.byKey(const ValueKey('vf:check'))).value, isFalse);
    await tester.tap(find.text('Newsletter'));
    await tester.pump();
    expect(tester.widget<SwitchListTile>(find.byKey(const ValueKey('vf:news'))).value, isTrue);
    final terms = tester.widget<CheckboxListTile>(find.byKey(const ValueKey('vf:terms')));
    expect(terms.controlAffinity, ListTileControlAffinity.leading);
    await tester.tap(find.text('Accept terms'));
    await tester.pump();
    expect(tester.widget<CheckboxListTile>(find.byKey(const ValueKey('vf:terms'))).value, isTrue);

    bool topic(String name) => tester.widget<CheckboxListTile>(find.widgetWithText(CheckboxListTile, name)).value!;
    expect([topic('Dart'), topic('Rust')], [false, true]);
    await tester.tap(find.text('Dart'));
    await tester.tap(find.text('Rust'));
    await tester.pump();
    expect([topic('Dart'), topic('Rust')], [true, false]);

    final plan = find.byKey(const ValueKey('vf:plan'));
    expect(tester.widget<RadioGroup<String>>(plan).groupValue, 'Free');
    await tester.tap(find.text('Pro'));
    await tester.pump();
    expect(tester.widget<RadioGroup<String>>(plan).groupValue, 'Pro');

    bool chip(String name) => tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, name)).selected;
    expect([chip('Alpha'), chip('Beta')], [false, false]);
    await tester.tap(find.text('Beta'));
    await tester.pump();
    expect([chip('Alpha'), chip('Beta')], [false, true]);

    final size = find.byKey(const ValueKey('vf:size'));
    expect(tester.widget<DropdownButton<String>>(size).value, isNull);
    await tester.tap(size);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Large').last);
    await tester.pumpAndSettle();
    expect(tester.widget<DropdownButton<String>>(size).value, 'Large');

    final volume = find.byKey(const ValueKey('vf:volume'));
    expect(tester.widget<Slider>(volume).value, 5);
    await tester.drag(volume, const Offset(400, 0));
    await tester.pump();
    expect(tester.widget<Slider>(volume).value, 10);
    expect(tester.widget<Slider>(volume).divisions, 10);
    expect(tester.takeException(), isNull);
  });

  testWidgets('page and app state drive bound text, visibility and actions', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.text('Ada'), findsOneWidget, reason: 'home shows app state');
    final navigator = tester.state<NavigatorState>(find.byType(Navigator));
    navigator.pushNamed('/counter');
    await tester.pumpAndSettle();
    String text(String id) => tester.widget<Text>(find.byKey(ValueKey('vf:$id'))).data!;
    expect([text('taps-text'), text('cart-text')], ['2', '0']);
    expect(find.text('Promo on'), findsNothing);
    expect(tester.widget<Slider>(find.byKey(const ValueKey('vf:ratio-slider'))).value, 0.25);
    await tester.tap(find.byKey(const ValueKey('vf:tap')));
    await tester.pump();
    expect([text('taps-text'), text('cart-text')], ['5', '1']);
    expect(find.text('Promo on'), findsOneWidget);
    expect(AppState.instance.cartItems, 1);
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Ada')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('vf:tap')));
    await tester.pump();
    expect([text('taps-text'), text('cart-text')], ['8', '2']);
    expect(find.text('Promo on'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('vf:reset')));
    await tester.pumpAndSettle();
    expect(find.text('Order #42'), findsOneWidget, reason: 'the last action navigates');
    expect(AppState.instance.shopper, 'Grace');
    navigator.pop();
    await tester.pumpAndSettle();
    expect(text('taps-text'), '0');
    navigator.pop();
    await tester.pumpAndSettle();
    expect(find.text('Grace'), findsOneWidget, reason: 'home rebuilt from app state');
  });

  testWidgets('page load, input events, widget values, conditions and an alert dialog run in order', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    final navigator = tester.state<NavigatorState>(find.byType(Navigator));
    String text(String id) => tester.widget<Text>(find.byKey(ValueKey('vf:\$id'))).data!;
    Future<void> open() async {
      navigator.pushNamed('/signup');
      await tester.pumpAndSettle();
      expect(find.text('Welcome'), findsOneWidget, reason: 'On page load shows the dialog after the first frame');
      await tester.tap(find.text('Start'));
      await tester.pumpAndSettle();
      expect(find.text('Welcome'), findsNothing);
    }
    await open();
    await tester.tap(find.byKey(const ValueKey('vf:signup-go')));
    await tester.pumpAndSettle();
    expect(find.text('Check the form'), findsOneWidget, reason: 'an empty form takes the else branch');
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(text('signup-tries'), '1');
    expect(find.byKey(const ValueKey('vf:signup-root')), findsOneWidget, reason: 'the nested condition is still false');
    await tester.tap(find.byKey(const ValueKey('vf:signup-go')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('vf:signup-root')), findsNothing, reason: 'after the dialog closes the second try navigates back');
    await open();
    expect(text('signup-tries'), '0', reason: 'a new page instance starts from its initial state');
    await tester.enterText(find.byKey(const ValueKey('vf:signup-email')), 'a@b.co');
    await tester.pump();
    expect(text('signup-draft'), 'a@b.co', reason: 'On change copies the field value into page state');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.text('Submitted'), findsOneWidget, reason: 'On submit runs its action');
    ScaffoldMessenger.of(tester.element(find.byKey(const ValueKey('vf:signup-go')))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('vf:signup-agree')));
    await tester.pump();
    expect(AppState.instance.promo, isTrue, reason: 'the checkbox value is written to app state');
    await tester.tap(find.byKey(const ValueKey('vf:signup-go')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.text('Check the form'), findsNothing);
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('a@b.co')), findsOneWidget, reason: 'the then branch shows the field value');
  });

  testWidgets('a confirm dialog result picks the branch; dismissing it counts as cancel', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    tester.state<NavigatorState>(find.byType(Navigator)).pushNamed('/signup');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Start'));
    await tester.pumpAndSettle();
    String text(String id) => tester.widget<Text>(find.byKey(ValueKey('vf:\$id'))).data!;
    Future<void> snack(String message) async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 750));
      expect(find.descendant(of: find.byType(SnackBar), matching: find.text(message)), findsOneWidget);
      ScaffoldMessenger.of(tester.element(find.byKey(const ValueKey('vf:signup-clear')))).removeCurrentSnackBar();
      await tester.pumpAndSettle();
    }
    await tester.tap(find.byKey(const ValueKey('vf:signup-go')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(text('signup-tries'), '1');
    await tester.enterText(find.byKey(const ValueKey('vf:signup-email')), 'draft text');
    await tester.tap(find.byKey(const ValueKey('vf:signup-clear')));
    await tester.pumpAndSettle();
    expect(find.text('Clear tries?'), findsOneWidget);
    expect(find.text('draft text'), findsWidgets, reason: 'the message reads page state');
    await tester.tap(find.text('Keep'));
    await snack('Kept');
    expect(text('signup-tries'), '1');
    await tester.tap(find.byKey(const ValueKey('vf:signup-clear')));
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(5, 5));
    await snack('Kept');
    await tester.tap(find.byKey(const ValueKey('vf:signup-clear')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Clear'));
    await snack('Cleared');
    expect(text('signup-tries'), '0');
  });

  testWidgets('a Form blocks invalid input with the message of each rule; valid input runs the rest; reset restores fields', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    tester.state<NavigatorState>(find.byType(Navigator)).pushNamed('/register');
    await tester.pumpAndSettle();
    final save = find.byKey(const ValueKey('vf:reg-save'));
    Future<void> submit() async {
      await tester.tap(save);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 750));
    }
    TextEditingController controller(String id) => tester.widget<TextField>(find.descendant(of: find.byKey(ValueKey('vf:\$id')), matching: find.byType(TextField))).controller!;
    double level() => tester.widget<Slider>(find.byKey(const ValueKey('vf:reg-level'))).value;
    await submit();
    expect(find.text('Name is required'), findsOneWidget);
    expect(find.text('Invalid email'), findsOneWidget, reason: 'the initial text you@ is not an email');
    expect(find.text('Use ABC-12'), findsNothing, reason: 'an empty optional field passes');
    expect(find.text('Saved'), findsNothing, reason: 'validation failure stops the remaining actions');
    await tester.enterText(find.byKey(const ValueKey('vf:reg-name')), 'A');
    await submit();
    expect(find.text('At least 2 characters'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('vf:reg-name')), 'A very long name');
    await submit();
    expect(find.text('At most 12'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('vf:reg-name')), 'Ada');
    await tester.enterText(find.byKey(const ValueKey('vf:reg-mail')), 'ada@example.io');
    await tester.enterText(find.byKey(const ValueKey('vf:reg-code')), 'abc');
    await submit();
    expect(find.text('Use ABC-12'), findsOneWidget, reason: 'the custom regex rejects lowercase');
    await tester.enterText(find.byKey(const ValueKey('vf:reg-code')), 'ABC-12');
    await submit();
    expect(find.text('Name is required'), findsNothing);
    expect(find.text('Use ABC-12'), findsNothing);
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Saved')), findsOneWidget);
    expect(controller('reg-name').text, 'Done', reason: 'Set form field writes the field');
    expect(tester.widget<DropdownButton<String>>(find.byKey(const ValueKey('vf:reg-size'))).value, 'Large');
    expect(level(), 10.0, reason: 'a set value is clamped to the slider range');
    await tester.tap(find.byKey(const ValueKey('vf:reg-reset')));
    await tester.pump();
    expect(controller('reg-mail').text, 'you@', reason: 'reset restores the initial text');
    expect(controller('reg-name').text, 'Done', reason: 'reset leaves other fields alone');
    expect(tester.widget<DropdownButton<String>>(find.byKey(const ValueKey('vf:reg-size'))).value, isNull);
    expect(level(), 2.0);
  });

  testWidgets('component instances take their own values and keep separate state', (tester) async {
    AppState.instance.shopper = 'Grace';
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/team')!));
    await tester.pumpAndSettle();
    final a = find.byKey(const ValueKey('vf:team-a'));
    final b = find.byKey(const ValueKey('vf:team-b'));
    // Each card shows its name, and again in the component its instance chose for the tag widget builder.
    expect(find.descendant(of: a, matching: find.text('Ada')), findsNWidgets(2));
    expect(find.descendant(of: b, matching: find.text('Grace')), findsNWidgets(2));
    expect(find.descendant(of: find.descendant(of: a, matching: find.byKey(const ValueKey('vf:badge-root'))), matching: find.text('Ada')), findsOneWidget);
    expect(find.descendant(of: b, matching: find.byKey(const ValueKey('vf:label-root'))), findsOneWidget);
    expect(find.descendant(of: a, matching: find.byKey(const ValueKey('vf:label-root'))), findsNothing);
    // A parameter-bound visibility: only the lead card shows the nested badge with the value passed in.
    expect(find.descendant(of: a, matching: find.text('Lead')), findsOneWidget);
    expect(find.descendant(of: b, matching: find.text('Lead')), findsNothing);
    // A badge placed without values shows the parameter default.
    expect(find.descendant(of: find.byKey(const ValueKey('vf:team-c')), matching: find.text('Member')), findsOneWidget);
    await tester.tap(find.descendant(of: a, matching: find.text('Like')));
    await tester.tap(find.descendant(of: a, matching: find.text('Like')));
    await tester.pump();
    expect(find.descendant(of: a, matching: find.text('2')), findsOneWidget);
    expect(find.descendant(of: b, matching: find.text('0')), findsOneWidget);
    // The page handles the card's callback with the values it passes; the other card has no handler.
    expect(tester.widget<Text>(find.byKey(const ValueKey('vf:team-last'))).data, 'Ada');
    expect(tester.widget<Text>(find.byKey(const ValueKey('vf:team-total'))).data, '2');
    await tester.tap(find.descendant(of: b, matching: find.text('Like')));
    await tester.pump();
    expect(tester.widget<Text>(find.byKey(const ValueKey('vf:team-last'))).data, 'Ada');
    expect(find.text('Ada'), findsNWidgets(4), reason: 'the card, its tag builder, the snack bar reading the name parameter, and the page text set by the callback');
    await tester.enterText(find.descendant(of: b, matching: find.byType(TextField)), 'second');
    expect(find.descendant(of: a, matching: find.text('second')), findsNothing);
    // Changing app state rebuilds the card that receives it.
    AppState.instance.shopper = 'Linus';
    await tester.pump();
    expect(find.descendant(of: b, matching: find.text('Linus')), findsNWidgets(2), reason: 'the widget builder receives the new value too');
    // Child widgets: each card shows only the content its instance supplies, and that content acts on the page.
    expect(find.descendant(of: a, matching: find.text('Mark')), findsOneWidget);
    expect(find.descendant(of: b, matching: find.text('Mark')), findsNothing);
    expect(find.descendant(of: b, matching: find.text('Slot B')), findsOneWidget);
    expect(find.descendant(of: find.byKey(const ValueKey('vf:card-root')), matching: find.text('Slot B')), findsOneWidget, reason: 'the content sits inside the component tree');
    await tester.tap(find.descendant(of: a, matching: find.text('Mark')));
    await tester.pump();
    expect(tester.widget<Text>(find.byKey(const ValueKey('vf:team-last'))).data, 'marked');
  });

  testWidgets('a floating action button, a drawer opened and closed by actions, and an end drawer', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/shell')!));
    await tester.pumpAndSettle();
    String taps() => tester.widget<Text>(find.byKey(const ValueKey('vf:shell-taps'))).data!;
    expect(find.text('Start menu'), findsNothing);
    // The FAB runs its actions: count, then open the end drawer without opening the start drawer.
    await tester.tap(find.byTooltip('Add one'));
    await tester.pumpAndSettle();
    expect(taps(), '1');
    expect(find.text('End menu'), findsOneWidget);
    expect(find.text('Start menu'), findsNothing);
    final state = tester.state<ScaffoldState>(find.byType(Scaffold));
    expect(state.isEndDrawerOpen, isTrue);
    state.closeEndDrawer();
    await tester.pumpAndSettle();
    // An Open drawer action in the body, then Close drawers from inside the drawer, which then runs the next action.
    await tester.tap(find.text('Open menu'));
    await tester.pumpAndSettle();
    expect(state.isDrawerOpen, isTrue);
    expect(tester.widget<Drawer>(find.byKey(const ValueKey('vf:shell-drawer'))).width, 260);
    await tester.tap(find.text('Close menu'));
    await tester.pumpAndSettle();
    expect(state.isDrawerOpen, isFalse);
    expect(taps(), '11');
    // The app bar's own action replaces the end drawer's automatic menu button, as in Flutter; the leading one stays.
    final bar = tester.widget<AppBar>(find.byType(AppBar));
    expect(bar.centerTitle, isTrue);
    expect(bar.backgroundColor, const Color(0xFF3F51B5));
    expect(bar.foregroundColor, const Color(0xFFFFFFFF));
    expect(bar.elevation, 4.0);
    expect(find.byTooltip('Open navigation menu'), findsOneWidget);
    await tester.tap(find.byTooltip('Search'));
    await tester.pumpAndSettle();
    expect(taps(), '111');
    await tester.tap(find.byTooltip('Open navigation menu'));
    await tester.pumpAndSettle();
    expect(find.text('Start menu'), findsOneWidget);
  });


  testWidgets('a page view starts on its initial page, swipes, reports the page and moves by Control page view', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/shell')!));
    await tester.pumpAndSettle();
    String slide() => tester.widget<Text>(find.byKey(const ValueKey('vf:shell-slide'))).data!;
    double dot(int index) => tester.getSize(find.byType(AnimatedContainer).at(index)).width;
    expect(find.text('Slide Two'), findsOneWidget);
    expect(find.text('Slide One'), findsNothing);
    expect(tester.getSize(find.byKey(const ValueKey('vf:shell-pages'))).height, 160);
    // Dots are 6 wide, the current one 6 x 3, each with half the 6 spacing on both sides.
    expect([dot(0), dot(1), dot(2)], [12, 24, 12]);
    expect(tester.getSize(find.byType(AnimatedContainer).first).height, 4);
    // The indicator sits over the pages at its alignment: top right.
    final view = tester.getRect(find.byKey(const ValueKey('vf:shell-pages')));
    final dots = tester.getRect(find.byType(AnimatedContainer).last);
    expect(dots.right, view.right);
    expect(tester.getRect(find.byType(AnimatedContainer).first).top, view.top);
    expect(slide(), '-1', reason: 'On change runs only when the page changes');
    await tester.fling(find.text('Slide Two'), const Offset(-400, 0), 1000);
    await tester.pumpAndSettle();
    expect(find.text('Slide Three'), findsOneWidget);
    expect(slide(), '2');
    expect(dot(2), 24);
    // Keep page state alive: the page swiped away stays built offstage.
    expect(find.text('Slide Two'), findsNothing);
    expect(find.text('Slide Two', skipOffstage: false), findsOneWidget);
    await tester.tap(find.text('First slide'));
    await tester.pumpAndSettle();
    expect(find.text('Slide One'), findsOneWidget);
    expect(slide(), '0');
    await tester.tap(find.text('Next slide'));
    await tester.pumpAndSettle();
    expect(find.text('Slide Two'), findsOneWidget);
    expect(slide(), '1');
    await tester.tap(find.text('Last slide'));
    await tester.pumpAndSettle();
    expect(find.text('Slide Three'), findsOneWidget);
    expect(slide(), '2');
  });

  testWidgets('responsive visibility follows the theme breakpoints at each window width', (tester) async {
    addTearDown(tester.view.reset);
    tester.view.devicePixelRatio = 1;
    Future<List<bool>> shownAt(double width) async {
      tester.view.physicalSize = Size(width, 1200);
      await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/shell')!));
      await tester.pumpAndSettle();
      return [find.text('Narrow only').evaluate().isNotEmpty, find.text('Wide only').evaluate().isNotEmpty];
    }
    // Responsive values at the current width: the box width and the text font size.
    List<double> values() => [
      tester.getSize(find.byKey(const ValueKey('vf:shell-box'))).width,
      tester.widget<Text>(find.byKey(const ValueKey('vf:shell-sized'))).style!.fontSize!,
    ];
    expect(await shownAt(499), [true, false], reason: 'mobile');
    expect(values(), [100, 12]);
    expect(await shownAt(500), [true, false], reason: 'tablet starts at breakpoint small');
    expect(values(), [200, 12]);
    expect(await shownAt(800), [false, true], reason: 'tablet landscape starts at breakpoint medium');
    expect(values(), [200, 20], reason: 'Desktop falls back to the Tablet width');
    expect(await shownAt(1100), [false, true], reason: 'desktop');
    expect(values(), [400, 20], reason: 'Wide falls back to the Desktop font size');
  });

  testWidgets('action blocks run with their values, return a result and keep page and component state', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/blocks')!));
    await tester.pumpAndSettle();
    String text(String id) => tester.widget<Text>(find.byKey(ValueKey('vf:\$id'))).data!;
    expect(text('blocks-status'), 'idle');
    // The page block passes its parameter to the App level confirm block, which returns the choice.
    await tester.tap(find.text('Go'));
    await tester.pumpAndSettle();
    expect(find.text('Gift wrap'), findsOneWidget, reason: 'the confirm block shows the question it was given');
    await tester.tap(find.text('Yes'));
    await tester.pumpAndSettle();
    expect(text('blocks-status'), 'Gift wrap');
    expect(text('blocks-sales'), '1', reason: 'the App level sale block ran after a confirmed answer');
    expect(find.text('Gift wrap'), findsNWidgets(2), reason: 'the status and the snack bar of the sale block');
    // Without a value the parameter default is used; a declined answer takes the other branch and records no sale.
    await tester.tap(find.text('Default'));
    await tester.pumpAndSettle();
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('none')), findsOneWidget);
    await tester.tap(find.text('No'));
    await tester.pumpAndSettle();
    expect(text('blocks-status'), 'declined');
    expect(AppState.instance.sales, 1);
    // The component block changes its own instance's state by the step it is given.
    await tester.tap(find.text('Add'));
    await tester.pump();
    await tester.tap(find.text('Add'));
    await tester.pump();
    expect(text('tally-count'), '6');
  });

  Finder vf(String id) => find.byKey(ValueKey('vf:$id'));
  Future<void> openExtras(WidgetTester tester) async {
    tester.view.physicalSize = const Size(400, 3600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/extras')));
    await tester.pumpAndSettle();
  }

  String shown(WidgetTester tester, String name) => tester.widget<Text>(vf('show-$name')).data!;

  testWidgets('bar and pie charts, a barcode, Markdown and a data table render and sort', (tester) async {
    await openExtras(tester);
    final bars = tester.widget<BarChartView>(vf('bars'));
    expect([bars.values, bars.labels, bars.valuePrefix, bars.decimals], [[4.0, -2.0, 8.0], ['Q1', 'Q2', 'Q3'], r'$', 1]);
    expect(find.bySemanticsLabel('Sales per quarter'), findsOneWidget);
    expect(tester.widget<PieChartView>(vf('pie')).hole, 0.5);
    expect(find.textContaining('Three · 25%', findRichText: true), findsOneWidget);
    expect(find.text('VF-2026'), findsOneWidget);
    expect(find.text('Title', findRichText: true), findsOneWidget);
    expect(find.text('Plain bold text', findRichText: true), findsOneWidget);
    double top(String text) => tester.getTopLeft(find.text(text)).dy;
    expect(top('Tea') < top('Coffee'), isTrue);
    // Numbers sort by value: 7, 12, 100.
    await tester.tap(find.text('Qty'));
    await tester.pumpAndSettle();
    expect(top('Coffee') < top('Tea') && top('Tea') < top('Juice'), isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a carousel swipes and plays by itself', (tester) async {
    await openExtras(tester);
    double center(String text) => tester.getCenter(find.text(text)).dx;
    final start = center('Slide a');
    await tester.fling(vf('carousel'), const Offset(-200, 0), 800);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(center('Slide b'), closeTo(start, 60));
    expect(shown(tester, 'slide'), '1', reason: 'the page change passes the new index');
    await tester.pump(const Duration(seconds: 3));
    await tester.pump(const Duration(seconds: 1));
    expect(center('Slide c'), closeTo(start, 60));
  });

  testWidgets('a stack of cards swipes left and right, returns after a short drag and ends empty', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/decks')));
    await tester.pumpAndSettle();
    String counted(String side) => tester.widget<Text>(vf('deck-$side')).data!;
    expect([find.text('Card a').evaluate().length, find.text('Card b').evaluate().length, find.text('Card c').evaluate().length], [1, 1, 0]);
    final home = tester.getTopLeft(find.text('Card a'));
    await tester.drag(vf('deck'), const Offset(60, 0));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.text('Card a')), home);
    expect([counted('left'), counted('right')], ['0', '0']);
    await tester.drag(vf('deck'), const Offset(-400, 0));
    await tester.pumpAndSettle();
    expect([counted('left'), counted('right')], ['1', '0']);
    expect(find.text('Card a'), findsNothing);
    expect(tester.getTopLeft(find.text('Card b')), home);
    await tester.drag(vf('deck'), const Offset(400, 0));
    await tester.pumpAndSettle();
    await tester.drag(vf('deck'), const Offset(400, 0));
    await tester.pumpAndSettle();
    expect([counted('left'), counted('right')], ['1', '2']);
    expect(find.textContaining('Card'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a section header sticks to the top, is pushed out by the next one and stays tappable', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/decks')));
    await tester.pumpAndSettle();
    final list = find.byType(Scrollable).first;
    final top = tester.getTopLeft(list).dy;
    final position = tester.state<ScrollableState>(list).position;
    double header(String name) => tester.getTopLeft(vf('head-$name')).dy - top;
    final start = header('one');
    expect(start, greaterThan(100));
    position.jumpTo(start + 100);
    await tester.pump();
    expect(header('one'), 0);
    expect(tester.getTopLeft(vf('body-one-1')).dy - top, 40 - 100);
    await tester.tap(find.text('Section one'));
    await tester.pump();
    expect(find.text('Section one'), findsOneWidget);
    // 340 is the height of a section: the next header is now 15 px below the top.
    position.jumpTo(start + 340 - 15);
    await tester.pump();
    expect([header('one'), header('two')], [-25.0, 15.0]);
    position.jumpTo(0);
    await tester.pump();
    expect(header('one'), start);
    expect(tester.widget<Text>(vf('deck-left')).data, '1');
    expect(tester.takeException(), isNull);
  });

  testWidgets('calendar, PIN code, signature and drag and drop keep their values and run their events', (tester) async {
    await openExtras(tester);
    await tester.tap(find.descendant(of: vf('calendar'), matching: find.text('24')));
    await tester.pump();
    expect(shown(tester, 'day'), '2026-12-24');
    await tester.enterText(find.descendant(of: vf('otp'), matching: find.byType(EditableText)), '12a3');
    await tester.pump();
    expect(shown(tester, 'pin'), 'pin');
    await tester.enterText(find.descendant(of: vf('otp'), matching: find.byType(EditableText)), '1234');
    await tester.pump();
    expect(shown(tester, 'pin'), '1234');
    await tester.drag(vf('sign'), const Offset(60, 20));
    await tester.pump();
    expect(shown(tester, 'signed'), 'true');
    // The target takes apple and pear only.
    final zone = tester.getCenter(vf('zone-drop'));
    await tester.dragFrom(tester.getCenter(find.text('stone')), zone - tester.getCenter(find.text('stone')));
    await tester.pump();
    expect(shown(tester, 'dropped'), 'dropped');
    await tester.dragFrom(tester.getCenter(find.text('apple')), zone - tester.getCenter(find.text('apple')));
    await tester.pump();
    expect(shown(tester, 'dropped'), 'apple');
    await tester.tap(vf('reset-extras'));
    await tester.pump();
    await tester.tap(find.descendant(of: vf('calendar'), matching: find.text('18')));
    await tester.pump();
    expect(shown(tester, 'day'), '2026-12-18');
  });

  testWidgets('date and time pickers return their value, and empty text when cancelled', (tester) async {
    await openExtras(tester);
    await tester.tap(vf('pick-date'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(DatePickerDialog), matching: find.text('21')));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'picked'), '2026-12-21');
    await tester.tap(vf('pick-date'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'picked'), '');
    await tester.tap(vf('pick-time'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'clock'), '09:05');
  });

  testWidgets('a loop runs its actions once per item of an API list', (tester) async {
    await openExtras(tester);
    apiClient = MockClient((request) async => http.Response('{"people":[{"name":"Ana"},{"name":"Bo"},{"name":"Cy"}]}', 200));
    addTearDown(() => apiClient = http.Client());
    await tester.tap(vf('run-loop'));
    await tester.pumpAndSettle();
    expect([shown(tester, 'items'), shown(tester, 'last'), shown(tester, 'position')], ['3', 'Cy', '2']);
  });

  testWidgets('parallel branches start together and the list goes on after both', (tester) async {
    await openExtras(tester);
    await tester.tap(vf('run-both'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNWidgets(2));
    await tester.tap(find.text('Close Second'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'finished'), '0');
    await tester.tap(find.text('Close First'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'finished'), '1');
  });

  testWidgets('tap, double tap and long press run their own actions', (tester) async {
    await openExtras(tester);
    await tester.tap(vf('gestures'));
    await tester.pump(kDoubleTapTimeout);
    await tester.pump();
    expect(shown(tester, 'gesture'), 'tap');
    await tester.tap(vf('gestures'));
    await tester.pump(kDoubleTapMinTime);
    await tester.tap(vf('gestures'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'gesture'), 'double');
    await tester.longPress(vf('gestures'));
    await tester.pumpAndSettle();
    expect(shown(tester, 'gesture'), 'long');
  });

  testWidgets('animations play on load and by an action, and jump to their end when the device disables them', (tester) async {
    double opacity(String id) => tester.widget<Opacity>(find.ancestor(of: vf(id), matching: find.byType(Opacity)).first).opacity;
    tester.view.physicalSize = const Size(400, 3600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/extras')));
    expect([opacity('entering'), opacity('moving')], [0, 1]);
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(opacity('entering'), 1);
    await tester.tap(vf('animate'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(opacity('moving'), closeTo(0.5, 0.01));
    await tester.pumpAndSettle();
    expect(opacity('moving'), 1);
    await tester.tap(vf('animate-out'));
    await tester.pumpAndSettle();
    expect(opacity('moving'), 0);
    await tester.pumpWidget(const SizedBox());
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/extras')));
    await tester.pump();
    expect(opacity('entering'), 1);
  });

  testWidgets('accessibility settings name a tap target, mark a heading and hide decoration', (tester) async {
    final handle = tester.ensureSemantics();
    await openExtras(tester);
    expect(tester.getSemantics(find.bySemanticsLabel('Gesture area')), isSemantics(label: 'Gesture area', hint: 'Tap it', isButton: true, hasTapAction: true, hasLongPressAction: true));
    expect(tester.getSemantics(find.bySemanticsLabel('Chapter')), isSemantics(label: 'Chapter', isHeader: true));
    expect(find.bySemanticsLabel('Ornament'), findsNothing);
    handle.dispose();
  });

  testWidgets('On app resume runs when the app comes back', (tester) async {
    await openExtras(tester);
    for (final state in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused, AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pump();
    expect(shown(tester, 'resumed'), '1');
  });

  testWidgets('a Hero flies between two pages', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    tester.state<NavigatorState>(find.byType(Navigator)).pushNamed('/flight');
    await tester.pumpAndSettle();
    await tester.tap(vf('photo-small'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 150));
    // Mid-flight the photo is between its two sizes.
    final size = tester.getSize(find.byWidgetPredicate((widget) => widget is Container && widget.key.toString().contains('photo')).last);
    expect(size.width, inExclusiveRange(40, 300));
    await tester.pumpAndSettle();
    expect(tester.getSize(vf('photo-large')), const Size(300, 300));
    expect(tester.takeException(), isNull);
  });

  testWidgets('an unknown initial route falls back to the start page', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(VibeForgeApp.pageFor('/missing'), isNull);
    expect(VibeForgeApp.pageFor('/orders'), isNotNull);
  });
}
`);
  run(flutter, ['pub', 'get', '--offline', '--suppress-analytics']);
  const analysis = run(flutter, ['analyze', '--suppress-analytics']);
  assert.match(analysis, /No issues found/);
  run('dart', ['format', '--output=none', '--set-exit-if-changed', 'lib/vibeforge']);
  const tests = run(flutter, ['test', '--suppress-analytics']);
  assert.match(tests, /All tests passed/);

  // Regeneration with no change is a no-op; the managed files stayed byte-stable through tooling.
  const again = await builder.handle({ action: 'generate', projectPath: project, files: generate(document) });
  assert.deepEqual(again.data.written, []);
  assert.equal(again.data.unchanged.length, 55);

  // Languages: the same project regenerated from an app with translations, a switch and the languages' own text direction.
  run(flutter, ['pub', 'add', 'shared_preferences', '--offline', '--suppress-analytics']);
  run(flutter, ['pub', 'add', 'flutter_localizations', '--sdk=flutter', '--offline', '--suppress-analytics']);
  let id = 0;
  const single = createDocument('Languages', () => `l${++id}`);
  const [languagePage] = single.pages;
  const languageBody = single.widgets[languagePage.rootId].children[0];
  const say = (widget, prop, language, text) => ({ type: 'setTranslation', id: widget, prop, language, text });
  const languages = applyOperations(single, [
    { type: 'setLanguages', languages: ['en', 'fr', 'ar'] },
    { type: 'updateProps', id: languagePage.rootId, props: { showAppBar: true, appBarTitle: 'Home' } }, say(languagePage.rootId, 'appBarTitle', 'fr', 'Accueil'),
    { type: 'addWidget', id: 'hello', widgetType: 'Text', parentId: languageBody, props: { text: 'Hello' } }, say('hello', 'text', 'fr', "Bonjour, l'ami à $5"), say('hello', 'text', 'ar', 'مرحبا'),
    { type: 'addWidget', id: 'plain', widgetType: 'Text', parentId: languageBody, props: { text: 'Only English' } },
    { type: 'addWidget', id: 'field', widgetType: 'TextField', parentId: languageBody, props: { label: 'Name' } }, say('field', 'label', 'fr', 'Nom'),
    ...[['supportEmail', 'String', 'help@example.com'], ['brand', 'Color', '#336699'], ['limit', 'double', 2.5], ['beta', 'bool', true]].map(([name, type, initial]) => ({ type: 'addVariable', scope: 'app', variable: { name, type, initial, constant: true } })),
    { type: 'addWidget', id: 'mail', widgetType: 'Text', parentId: languageBody }, { type: 'setBinding', id: 'mail', prop: 'text', ref: { scope: 'app', name: 'supportEmail' } }, { type: 'setBinding', id: 'mail', prop: 'color', ref: { scope: 'app', name: 'brand' } },
    { type: 'addVariable', scope: 'app', variable: { name: 'photo', type: 'String', initial: '' } },
    { type: 'addWidget', id: 'photo', widgetType: 'Image', parentId: languageBody, props: { width: 40, height: 40 } },
    { type: 'setBinding', id: 'photo', prop: 'url', ref: { scope: 'app', name: 'photo' } },
    ...['fr', 'ar', ''].flatMap((code) => [
      { type: 'addWidget', id: `to-${code || 'device'}`, widgetType: 'Button', parentId: languageBody, props: { label: `to ${code || 'device'}` } },
      { type: 'setActions', id: `to-${code || 'device'}`, trigger: 'onTap', actions: [{ type: 'setLanguage', language: code }] },
    ]),
  ]);
  // A converted design with a grid, a baseline row, a wrapping row, stacked fills and a cropped image.
  const node = (id, fields, parent) => {
    const [x, y] = [(parent?.matrix[4] ?? 0) + fields.x, (parent?.matrix[5] ?? 0) + fields.y];
    return { id, pageId: 'p', parentId: parent?.id ?? null, name: id, visible: true, opacity: 1, rotation: 0, cornerRadius: 0, strokeWidth: 1, closed: false, horizontalSizing: 'fixed', verticalSizing: 'fixed', layoutAbsolute: false, alpha: 1, matrix: [1, 0, 0, 1, x, y], ...fields };
  };
  const auto = (layout) => ({ direction: 'horizontal', gap: 10, counterGap: 6, padding: [10, 10, 10, 10], primaryAlign: 'start', counterAlign: 'start', ...layout });
  const screen = node('Design', { kind: 'frame', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff', extraFills: [{ gradient: { angle: 90, stops: [{ color: '#0000ff20', position: 0 }, { color: '#0000ff00', position: 1 }] } }] });
  const grid = node('Grid', { kind: 'frame', x: 0, y: 60, width: 375, height: 120, layout: auto({ columns: 2, counterGap: 12, primaryAlign: 'center' }) }, screen);
  const prices = node('Prices', { kind: 'frame', x: 0, y: 220, width: 375, height: 70, layout: auto({ counterAlign: 'baseline' }) }, screen);
  const tags = node('Tags', { kind: 'frame', x: 0, y: 320, width: 375, height: 80, layout: auto({ wrap: true }) }, screen);
  const clipped = node('Clipped', { kind: 'frame', x: 20, y: 540, width: 200, height: 60, cornerRadius: 12, fill: '#eeeeee', clipsContent: true }, screen);
  const sticker = node('Sticker', { kind: 'rectangle', x: 20, y: 40, width: 60, height: 60, fill: '#ff0000' }, clipped);
  const photo = node('Photo', { kind: 'frame', x: 20, y: 430, width: 335, height: 80, cornerRadius: 12, assetId: 'missing', imageCrop: { zoom: 2, x: 0.2, y: 0.8 }, extraFills: [{ fill: '#00000060' }], layout: auto({}) }, screen);
  const box = (id, x, y, width, height, parent, more = {}) => node(id, { kind: 'rectangle', x, y, width, height, fill: '#cccccc', ...more }, parent);
  const label = (id, text, x, fontSize, parent) => node(id, { kind: 'text', text, x, y: 10, width: 120, height: fontSize * 1.2, fontSize, fill: '#111111', horizontalSizing: 'hug', verticalSizing: 'hug' }, parent);
  const design = convertFrame({ frameId: 'Design', nodes: [screen, grid, box('CellA', 10, 10, 172.5, 40, grid, { horizontalSizing: 'fill' }), box('CellB', 200, 10, 100, 40, grid), box('CellC', 10, 62, 60, 40, grid),
    prices, label('Large', '$152', 10, 32, prices), label('Small', 'USD', 140, 14, prices), tags, ...[0, 1, 2, 3].map((index) => box(`Tag${index}`, 10 + index * 110, 10, 100, 24, tags)), photo, label('Caption', 'On the photo', 10, 14, photo), clipped, sticker,
    node('Wrapped', { kind: 'text', text: 'aaaa bbbb cccc dddd eeee', x: 20, y: 620, width: 120, height: 60, fontSize: 10, lineHeight: 20, fill: '#111111' }, screen),
    node('Network', { kind: 'vector', x: 20, y: 700, width: 40, height: 40, stroke: '#111111', strokeWidth: 2, fill: '#ff0000', closed: true, path: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 40 }], branches: [{ from: 0, to: 1, points: [{ x: 20, y: 20 }] }] }, screen)] },
  { route: '/design', assets: new Map([['missing', 'assets/missing.png']]), newId: () => `d${++id}` });
  const combined = applyOperations(languages, design.operations);
  const keyOf = (name) => Object.keys(combined.widgets).find((key) => combined.widgets[key].name === name);
  const translated = await builder.handle({ action: 'generate', projectPath: project, files: generate(combined) });
  assert.ok('data' in translated, translated.error);
  assert.ok(translated.data.written.includes('lib/vibeforge/localization.dart'));
  await fs.writeFile(path.join(project, 'test', 'builder_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:builder_fixture/vibeforge/app.dart';
import 'package:builder_fixture/vibeforge/app_state.dart';
import 'package:builder_fixture/vibeforge/localization.dart';

void main() {
  testWidgets('the app starts in the saved language, switches, falls back and remembers', (tester) async {
    SharedPreferences.setMockInitialValues({'vibeforge.language': 'fr'});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.text("Bonjour, l'ami à \\$5"), findsOneWidget);
    expect(find.text('Accueil'), findsOneWidget);
    expect(find.text('Nom'), findsOneWidget);
    expect(find.text('Only English'), findsOneWidget);
    TextDirection direction() => Directionality.of(tester.element(find.text('Only English')));
    expect(direction(), TextDirection.ltr);

    await tester.enterText(find.byType(TextField), 'kept');
    await tester.tap(find.text('to ar'));
    await tester.pumpAndSettle();
    expect(find.text('مرحبا'), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
    expect(direction(), TextDirection.rtl);
    expect(find.text('kept'), findsOneWidget);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('vibeforge.language'), 'ar');

    await tester.tap(find.text('to device'));
    await tester.pumpAndSettle();
    expect(find.text('Hello'), findsOneWidget);
    expect(preferences.getString('vibeforge.language'), isNull);
    // Without a choice the app follows the device, and a language it does not have falls back to the first.
    tester.platformDispatcher.localesTestValue = const [Locale('fr', 'CA')];
    addTearDown(tester.platformDispatcher.clearLocalesTestValue);
    await tester.pumpAndSettle();
    expect(find.text('Accueil'), findsOneWidget);
    tester.platformDispatcher.localesTestValue = const [Locale('de')];
    await tester.pumpAndSettle();
    expect(find.text('Hello'), findsOneWidget);
    expect(AppLocale.supported, hasLength(3));
    // A constant is a compile-time value, so it can be used in a const expression.
    const constants = [AppState.supportEmail, AppState.brand, AppState.limit, AppState.beta];
    expect(tester.widget<Text>(find.text('help@example.com')).style?.color, constants[1]);
  });

  testWidgets('the app also shows at once in a second test of the same file', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.byType(Navigator), findsOneWidget);
  });

  for (final width in const [320.0, 375.0, 800.0]) {
    testWidgets('the converted design keeps its grid, baseline, wrap and layered fills at $width', (tester) async {
      tester.view.physicalSize = Size(width, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/design')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      Rect box(String id) => tester.getRect(find.byKey(ValueKey('vf:$id')));
      final [a, b, c] = [box('${keyOf('CellA')}'), box('${keyOf('CellB')}'), box('${keyOf('CellC')}')];
      final cell = (width - 20 - 10) / 2;
      expect(a.width, closeTo(cell, 0.01));
      expect(b.center.dx, closeTo(10 + cell * 1.5 + 10, 0.01));
      expect(c.center.dx, closeTo(a.center.dx, 0.01));
      expect(c.top - a.bottom, 12);
      double baseline(String text) {
        final paragraph = tester.renderObject<RenderParagraph>(find.text(text));
        return paragraph.localToGlobal(Offset(0, paragraph.getDryBaseline(paragraph.constraints, TextBaseline.alphabetic)!)).dy;
      }

      expect(baseline('USD'), closeTo(baseline('\\$152'), 0.5));
      expect(box('${keyOf('Tag3')}').top > box('${keyOf('Tag0')}').top, width < 800);
      expect(find.text('On the photo'), findsOneWidget);
      // A text box keeps its width, so its text breaks into the lines the design shows.
      expect(tester.getSize(find.text('aaaa bbbb cccc dddd eeee')), const Size(120, 60));
      expect(box('${keyOf('NetworkBranches')}'), box('${keyOf('Network')}'));
      // The frame keeps its height and cuts what sticks out below it.
      final clipped = tester.widget<Container>(find.byKey(const ValueKey('vf:${keyOf('Clipped')}')));
      expect(clipped.clipBehavior, Clip.antiAlias);
      expect(box('${keyOf('Clipped')}').height, 60);
      expect(box('${keyOf('Sticker')}').bottom, greaterThan(box('${keyOf('Clipped')}').bottom));
    });
  }
}
`);
  // In its own file: the image loader keeps one HTTP client for all tests of a file.
  await fs.writeFile(path.join(project, 'test', 'image_test.dart'), `import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:builder_fixture/vibeforge/app.dart';
import 'package:builder_fixture/vibeforge/app_state.dart';

void main() {
  testWidgets('a bound image URL paints, and a missing or broken one shows the fallback icon', (tester) async {
    HttpOverrides.global = null;
    debugNetworkImageHttpClientProvider = HttpClient.new;
    final server = (await tester.runAsync(() => HttpServer.bind(InternetAddress.loopbackIPv4, 0)))!;
    addTearDown(() => server.close(force: true));
    final png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
    await tester.runAsync(() async => server.listen((request) {
      final response = request.response..persistentConnection = false;
      if (request.uri.path == '/ok.png') {
        response.add(png);
      } else if (request.uri.path == '/broken.png') {
        response.write('not an image');
      } else {
        response.statusCode = 404;
      }
      response.close();
    }));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    final image = find.byKey(const ValueKey('vf:photo'));
    bool painted() => tester.widgetList<RawImage>(find.descendant(of: image, matching: find.byType(RawImage))).any((raw) => raw.image != null);
    for (final (path, good) in const [('ok.png', true), ('missing.png', false), ('broken.png', false), ('ok.png', true)]) {
      AppState.instance.photo = 'http://127.0.0.1:\${server.port}/\$path';
      await tester.pump();
      // The request runs on the real event loop, its callbacks in the test's.
      for (var round = 0; round < 50; round++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump();
      }
      expect(painted(), good, reason: path);
      expect(find.descendant(of: image, matching: find.byIcon(Icons.broken_image)), good ? findsNothing : findsOneWidget, reason: path);
      expect(tester.takeException(), isNull);
    }
    debugNetworkImageHttpClientProvider = null;
  });
}
`);
  assert.match(run(flutter, ['analyze', '--suppress-analytics']), /No issues found/);
  run('dart', ['format', '--output=none', '--set-exit-if-changed', 'lib/vibeforge']);
  assert.match(run(flutter, ['test', '--suppress-analytics']), /All tests passed/);
  console.log(`\nGenerated Flutter app verified with ${registry.length} widget types, ${document.pages.length} routes, ${document.components.length} components, app and page state, actions, conditions, dialogs, input events, forms, analyzer, formatter and widget tests.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (keep) console.log(`Kept ${project}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
