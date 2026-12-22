// Flutter Builder application document, widget registry and validated operations.
// Pure and self-contained so Node tests, the renderer and the generator share it.
import { languageNames, languagesProblem, translatableProps, type Translations } from './localization.ts';
import { checkTests, type AppTest } from './app-tests.ts';
import { checkEnvironments, type Environment, type Environments, type EnvironmentVariable } from './environments.ts';
import { findVariable, refsIn, allBlocks, blockHolder, functionCallsIn, type LogicHolder, checkActionBlocks, checkBlockCycles, type ActionBlock, apiCallUsed, checkCallbacks, checkSlots, checkPageLogic, checkVariables, scalarFits, eachAction, renameOutput, type ComponentCallback, checkWidgetLogic, remapWidgetSources, renameApiFields, renameRefs, statefulTypes, usersOf, type Action, type Condition, type ItemBinding, type StateVariable, type ValueSource, type VarRef, type VarScope, type VarType, type WidgetQuery, varTypes } from './logic.ts';
import { applyDataType, applyEnum, checkTypes, typeLabel, typeUsers, type DataTypeDef, type EnumDef } from './data-types.ts';
import { extraWidgets } from './extra-widgets.ts';
import { materialIconNames } from './material-icon-catalog.ts';
import { authProvider, checkBackend, type BackendSettings } from './backend.ts';
import { checkApi, type ApiCall, type ApiDefinitions, type ApiGroup } from './api.ts';
import { stateManagements, type StateManagement } from './state-management.ts';

export const BUILDER_VERSION = 1;
export const MAX_WIDGETS = 5000;
export const MAX_PAGES = 200;
export const MAX_COMPONENTS = 200;

export type PropType = 'string' | 'text' | 'number' | 'color' | 'enum' | 'boolean' | 'route' | 'component' | 'slot' | 'customWidget';
export type PropValue = string | number | boolean | null;
export type PropDef = {
  name: string;
  label: string;
  type: PropType;
  default: PropValue;
  options?: readonly string[];
  min?: number;
  max?: number;
  integer?: boolean;
  nullable?: boolean;
  /** Can be bound to a state variable instead of a fixed value. */
  bindable?: boolean;
  /** Per-side or per-corner overrides share the name of their uniform property. */
  group?: string;
  /** Only shown and generated when another property has this value, or one of `values`. */
  when?: { name: string; value: PropValue; values?: readonly PropValue[] };
};
export type ChildRule = 'none' | 'one' | 'many';
export type WidgetDef = {
  type: string;
  label: string;
  category: 'Layout' | 'Base' | 'Form' | 'Navigation' | 'Page' | 'Component';
  description: string;
  children: ChildRule;
  props: readonly PropDef[];
  /** Restrict the direct parent type. */
  parents?: readonly string[];
  /** Direct parents that would give this widget unbounded width, which Flutter refuses at runtime. */
  excludedParents?: readonly string[];
  /** A number property that, once set, gives the widget its own width, so it may sit directly in an excluded parent (a sparkline in a Row). */
  ownWidth?: string;
  /** Rejects property combinations Flutter refuses at runtime. */
  check?: (props: Record<string, PropValue>) => string | undefined;
  /** Fixed child slots: the children are exactly one widget of each of these types, in order (the reference Card front and Card back). */
  slots?: readonly string[];
  /** A fixed slot of another widget: not in the palette, created and removed with its owner. */
  slot?: true;
};

const alignMain = ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly'] as const;
const alignCross = ['start', 'center', 'end', 'stretch'] as const;
/** A Row can also line texts up by their baseline; a Column has none to share. */
const alignCrossRow = [...alignCross, 'baseline'] as const;
const weights = ['w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900'] as const;
export const icons = materialIconNames;
const alignments = ['none', 'topLeft', 'topCenter', 'topRight', 'centerLeft', 'center', 'centerRight', 'bottomLeft', 'bottomCenter', 'bottomRight'] as const;
const directional = ['topStart', 'topCenter', 'topEnd', 'centerStart', 'center', 'centerEnd', 'bottomStart', 'bottomCenter', 'bottomEnd'] as const;
const gap = (name: string, label: string, fallback = 0): PropDef => ({ name, label, type: 'number', default: fallback, min: 0, max: 10_000 });
const inset = (name: string, label: string): PropDef => ({ name, label, type: 'number', default: null, nullable: true, min: -100_000, max: 100_000 });
const size = (name: 'width' | 'height', label: string): PropDef => ({ name, label, type: 'number', default: null, nullable: true, min: 0, max: 100_000 });
export const sideNames = ['Left', 'Top', 'Right', 'Bottom'] as const;
export const cornerNames = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'] as const;
/** A uniform value plus nullable per-side (or per-corner) overrides; null means "use the uniform value". */
const edges = (name: string, label: string, fallback: number, parts: readonly string[] = sideNames): PropDef[] => [
  { name, label, type: 'number', default: fallback, min: 0, max: 10_000, group: name },
  ...parts.map((part): PropDef => ({ name: `${name}${part}`, label: `${label} ${part.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`, type: 'number', default: null, nullable: true, min: 0, max: 10_000, group: name })),
];
export type GradientStop = { color: string; stop: number | null };
/** Gradient colors, one per line: `#RRGGBB` or `#RRGGBBAA`, optionally followed by a stop from 0 to 1. */
export function gradientStops(value: PropValue): GradientStop[] {
  return typeof value === 'string' ? value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [color, stop] = line.split(/\s+/);
    return { color, stop: stop === undefined ? null : Number(stop) };
  }) : [];
}
/** Why gradient colors are invalid, if they are. */
export function gradientProblem(value: PropValue): string | undefined {
  const stops = gradientStops(value);
  if (stops.length < 2 || stops.length > 10) return 'A gradient needs 2–10 colors.';
  const bad = stops.find((entry) => !/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(entry.color));
  if (bad) return `Gradient color ${bad.color} must be #RRGGBB or #RRGGBBAA.`;
  const given = stops.filter((entry) => entry.stop !== null);
  if (given.length && given.length !== stops.length) return 'Give a stop for every gradient color, or for none.';
  if (given.some((entry) => !Number.isFinite(entry.stop) || entry.stop! < 0 || entry.stop! > 1)) return 'Gradient stops must be numbers from 0 to 1.';
  if (given.some((entry, index) => index > 0 && entry.stop! < given[index - 1].stop!)) return 'Gradient stops must not decrease.';
  return undefined;
}
export type PathCommand = { op: 'M' | 'L'; x: number; y: number } | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number } | { op: 'Z' };
/** Parse absolute M, L, C and Z path commands (SVG syntax, numbers separated by spaces or commas). */
export function parsePath(value: PropValue): PathCommand[] | undefined {
  if (typeof value !== 'string' || value.length > 200_000) return undefined;
  const tokens = value.match(/[MLCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens || value.replace(/[MLCZmlcz\s,]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g, '') !== '') return undefined;
  const commands: PathCommand[] = [];
  let index = 0;
  const take = (count: number) => {
    const numbers = tokens.slice(index, index + count).map(Number);
    if (numbers.length !== count || numbers.some((entry) => !Number.isFinite(entry))) return undefined;
    index += count;
    return numbers;
  };
  while (index < tokens.length) {
    const op = tokens[index++].toUpperCase();
    if (op === 'Z') { commands.push({ op: 'Z' }); continue; }
    const count = op === 'C' ? 6 : op === 'M' || op === 'L' ? 2 : -1;
    if (count < 0) return undefined;
    const numbers = take(count);
    if (!numbers) return undefined;
    commands.push(op === 'C'
      ? { op: 'C', x1: numbers[0], y1: numbers[1], x2: numbers[2], y2: numbers[3], x: numbers[4], y: numbers[5] }
      : { op: op as 'M' | 'L', x: numbers[0], y: numbers[1] });
  }
  return commands.length && commands[0].op === 'M' && commands.length <= 10_000 ? commands : undefined;
}
/** One extra box shadow of a Container. */
export type ExtraShadow = { color: string; blur: number; spread: number; x: number; y: number };
export const MAX_MORE_SHADOWS = 8;
/** A Container's extra shadows from their text lines (`#0000001A 8 0 0 2`); undefined when a line is invalid. */
export function shadowList(value: PropValue): ExtraShadow[] | undefined {
  if (value === null || value === undefined) return [];
  if (typeof value !== 'string') return undefined;
  const lines = value.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length > MAX_MORE_SHADOWS) return undefined;
  const shadows: ExtraShadow[] = [];
  for (const line of lines) {
    const [color, ...rest] = line.split(/\s+/);
    const numbers = rest.map(Number);
    if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(color) || numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n) || Math.abs(n) > 1000) || numbers[0] < 0) return undefined;
    const [blur, spread, x, y] = numbers;
    shadows.push({ color, blur, spread, x, y });
  }
  return shadows;
}
/** Dash lengths for a stroke, `4 2` style: drawn, skipped, drawn… Empty is a solid stroke. */
export function dashLengths(value: PropValue): number[] | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = value.trim().split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return [];
  const lengths = parts.map(Number);
  return lengths.length <= 16 && lengths.every((length) => Number.isFinite(length) && length >= 0 && length <= 10_000) && lengths.some((length) => length > 0) ? lengths : undefined;
}
export function pathProblem(value: PropValue): string | undefined {
  return parsePath(value) ? undefined : 'A path starts with M and uses only absolute M x y, L x y, C x1 y1 x2 y2 x y and Z commands.';
}
/** Newline-separated choices, trimmed, without blanks. */
export function optionList(value: PropValue): string[] {
  return typeof value === 'string' ? value.split('\n').map((line) => line.trim()).filter(Boolean) : [];
}
export const MIN_CHART_POINTS = 2;
export const MAX_CHART_POINTS = 200;
/** A Line chart's data points: 2 to 200 finite numbers separated by spaces or commas, or undefined when invalid. */
export function chartValues(value: PropValue): number[] | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  const parts = value.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length < MIN_CHART_POINTS || parts.length > MAX_CHART_POINTS) return undefined;
  const numbers = parts.map((part) => (/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part) ? Number(part) : NaN));
  return numbers.every((entry) => Number.isFinite(entry) && Math.abs(entry) <= 1e12) ? numbers : undefined;
}
const optionsProp: PropDef = { name: 'options', label: 'Options (one per line)', type: 'text', default: 'Option 1\nOption 2\nOption 3' };
const checkOptions = (props: Record<string, PropValue>, initial?: string): string | undefined => {
  const options = optionList(props.options);
  if (!options.length || options.length > 100) return 'Give 1–100 options, one per line.';
  if (new Set(options).size !== options.length) return 'Options must be unique.';
  if (options.some((option) => option.length > 200)) return 'Each option can have at most 200 characters.';
  if (initial !== undefined) {
    const chosen = initial === 'initialValues' ? optionList(props.initialValues) : [String(props[initial] ?? '')].filter(Boolean);
    const missing = chosen.find((value) => !options.includes(value));
    if (missing) return `The initial value ${missing} is not one of the options.`;
  }
  return undefined;
};
const unbounded = ['Row'] as const;
const color = (name: string, label: string, fallback: string | null = null, bindable = false): PropDef => ({ name, label, type: 'color', default: fallback, nullable: true, ...(bindable && { bindable }) });
/** A color that a Color variable or component parameter can set. */
const boundColor = (name: string, label: string) => color(name, label, null, true);
/** The reference divider properties; `space` is the box across the line (Divider height, Vertical divider width). */
const dividerProps = (space: 'height' | 'width', spaceLabel: string): PropDef[] => [
  { name: 'lineStyle', label: 'Line style', type: 'enum', default: 'solid', options: ['solid', 'dotted', 'dashed', 'dashDotted'] },
  color('color', 'Color'),
  { name: 'thickness', label: 'Thickness', type: 'number', default: 1, min: 0, max: 100 },
  { name: space, label: spaceLabel, type: 'number', default: 16, min: 0, max: 10_000 },
  // The reference Width (horizontal) or Height (vertical): the line's length; empty fills the parent.
  { name: space === 'height' ? 'width' : 'height', label: space === 'height' ? 'Width' : 'Height', type: 'number', default: null, nullable: true, min: 0, max: 100_000 },
  { name: 'indent', label: space === 'height' ? 'Indent' : 'Indent (top)', type: 'number', default: 0, min: 0, max: 10_000 },
  { name: 'endIndent', label: space === 'height' ? 'End indent' : 'End indent (bottom)', type: 'number', default: 0, min: 0, max: 10_000 },
];
const flex = (axis: 'Column' | 'Row'): WidgetDef => ({
  type: axis, label: axis, category: 'Layout', children: 'many',
  description: axis === 'Column' ? 'Arranges children vertically.' : 'Arranges children horizontally.',
  props: [
    { name: 'mainAxisAlignment', label: 'Main axis alignment', type: 'enum', default: 'start', options: alignMain },
    { name: 'crossAxisAlignment', label: 'Cross axis alignment', type: 'enum', default: 'center', options: axis === 'Row' ? alignCrossRow : alignCross },
    { name: 'mainAxisSize', label: 'Main axis size', type: 'enum', default: 'max', options: ['min', 'max'] },
    { name: 'spacing', label: 'Spacing', type: 'number', default: 0, min: 0, max: 10_000 },
  ],
});

export const registry: readonly WidgetDef[] = [
  {
    // Children: one body, plus at most one each of the page parts in `scaffoldParts`.
    type: 'Scaffold', label: 'Page', category: 'Page', children: 'many', description: 'Page root with an optional app bar.', parents: [],
    props: [
      { name: 'showAppBar', label: 'Show app bar', type: 'boolean', default: true },
      { name: 'appBarTitle', label: 'App bar title', type: 'string', default: '', when: { name: 'showAppBar', value: true } },
      // The reference's Show Default Button: the automatic back or menu button.
      { name: 'appBarDefaultButton', label: 'Show default button', type: 'boolean', default: true, when: { name: 'showAppBar', value: true } },
      { name: 'appBarCenterTitle', label: 'Center title', type: 'boolean', default: false, when: { name: 'showAppBar', value: true } },
      { ...color('appBarColor', 'App bar color'), when: { name: 'showAppBar', value: true } },
      { ...color('appBarForegroundColor', 'App bar text and icon color'), when: { name: 'showAppBar', value: true } },
      { name: 'appBarElevation', label: 'App bar elevation', type: 'number', default: null, nullable: true, min: 0, max: 100, when: { name: 'showAppBar', value: true } },
      color('backgroundColor', 'Background color'),
      { name: 'safeArea', label: 'Safe area', type: 'boolean', default: true },
    ],
  },
  flex('Column'),
  flex('Row'),
  {
    type: 'Container', label: 'Container', category: 'Layout', children: 'one', description: 'Box with size, color, padding and corner radius.',
    props: [
      size('width', 'Width'), size('height', 'Height'), boundColor('color', 'Color'),
      ...edges('padding', 'Padding', 0),
      ...edges('margin', 'Margin', 0),
      ...edges('borderRadius', 'Corner radius', 0, cornerNames),
      boundColor('borderColor', 'Border color'),
      { name: 'borderWidth', label: 'Border width', type: 'number', default: 1, min: 0, max: 1000, when: { name: 'borderColor', value: '*' } },
      // Dash lengths around the border, repeated: drawn, skipped, drawn… Empty is a solid border.
      { name: 'borderDash', label: 'Border dash pattern (lengths)', type: 'string', default: '', when: { name: 'borderColor', value: '*' } },
      { name: 'alignment', label: 'Child alignment', type: 'enum', default: 'none', options: alignments },
      { name: 'clipContent', label: 'Clip content to the box', type: 'boolean', default: false },
      // Box shadow, like the reference: color, blur, spread and offset.
      color('shadowColor', 'Shadow color'),
      { name: 'shadowBlur', label: 'Shadow blur radius', type: 'number', default: 4, min: 0, max: 1000, when: { name: 'shadowColor', value: '*' } },
      { name: 'shadowSpread', label: 'Shadow spread radius', type: 'number', default: 0, min: -1000, max: 1000, when: { name: 'shadowColor', value: '*' } },
      { name: 'shadowOffsetX', label: 'Shadow offset X', type: 'number', default: 0, min: -1000, max: 1000, when: { name: 'shadowColor', value: '*' } },
      { name: 'shadowOffsetY', label: 'Shadow offset Y', type: 'number', default: 2, min: -1000, max: 1000, when: { name: 'shadowColor', value: '*' } },
      // Shadows painted after the first, one per line: color, blur, spread, offset x and y.
      { name: 'moreShadows', label: 'More shadows (color blur spread x y, one per line)', type: 'text', default: '', when: { name: 'shadowColor', value: '*' } },
      // A gradient replaces the fill color; its colors are ordered stops.
      { name: 'gradient', label: 'Gradient', type: 'enum', default: 'none', options: ['none', 'linear', 'radial'] },
      { name: 'gradientStops', label: 'Gradient colors', type: 'text', default: '#3F51B5 0\n#00BCD4 1', when: { name: 'gradient', value: '*' } },
      { name: 'gradientAngle', label: 'Gradient angle (degrees)', type: 'number', default: 90, min: -360, max: 360, when: { name: 'gradient', value: 'linear' } },
      { name: 'gradientCenter', label: 'Gradient center', type: 'enum', default: 'center', options: alignments.filter((entry) => entry !== 'none'), when: { name: 'gradient', value: 'radial' } },
      { name: 'gradientRadius', label: 'Gradient radius', type: 'number', default: 0.5, min: 0.01, max: 10, when: { name: 'gradient', value: 'radial' } },
    ],
    check: (props) => (props.gradient === 'none' ? undefined : gradientProblem(props.gradientStops))
      ?? (dashLengths(props.borderDash ?? '') ? undefined : 'A border dash pattern is up to 16 lengths from 0 to 10000, separated by spaces, with at least one above 0, such as 4 2.')
      ?? (shadowList(props.moreShadows) ? undefined : `More shadows takes up to ${MAX_MORE_SHADOWS} lines of a #RRGGBB or #RRGGBBAA color, a blur from 0 to 1000, then spread, x and y from -1000 to 1000, such as #0000001A 8 0 0 2.`),
  },
  {
    type: 'Padding', label: 'Padding', category: 'Layout', children: 'one', description: 'Insets its child on every side.',
    props: edges('padding', 'Padding', 8),
  },
  { type: 'Center', label: 'Center', category: 'Layout', children: 'one', description: 'Centers its child.', props: [] },
  {
    type: 'SizedBox', label: 'Sized box', category: 'Layout', children: 'one', description: 'Fixed-size box or spacer.',
    props: [size('width', 'Width'), size('height', 'Height')],
  },
  {
    type: 'Expanded', label: 'Expanded', category: 'Layout', children: 'one', description: 'Fills the remaining space in a Row or Column.', parents: ['Row', 'Column'],
    props: [{ name: 'flex', label: 'Flex', type: 'number', default: 1, min: 1, max: 1000, integer: true }],
  },
  {
    type: 'SingleChildScrollView', label: 'Scroll view', category: 'Layout', children: 'one', description: 'Scrolls a single child.',
    props: [{ name: 'direction', label: 'Direction', type: 'enum', default: 'vertical', options: ['vertical', 'horizontal'] }],
  },
  {
    type: 'Stack', label: 'Stack', category: 'Layout', children: 'many', description: 'Layers children on top of each other.',
    props: [
      { name: 'alignment', label: 'Alignment', type: 'enum', default: 'topStart', options: directional },
      { name: 'fit', label: 'Fit', type: 'enum', default: 'loose', options: ['loose', 'expand', 'passthrough'] },
    ],
  },
  {
    type: 'Positioned', label: 'Positioned', category: 'Layout', children: 'one', description: 'Places its child at offsets inside a Stack.', parents: ['Stack'],
    props: [inset('left', 'Left'), inset('top', 'Top'), inset('right', 'Right'), inset('bottom', 'Bottom'), size('width', 'Width'), size('height', 'Height')],
    check: (props) => {
      const set = (names: string[]) => names.filter((name) => props[name] !== null).length;
      if (set(['left', 'right', 'width']) > 2) return 'Positioned can set at most two of Left, Right and Width.';
      if (set(['top', 'bottom', 'height']) > 2) return 'Positioned can set at most two of Top, Bottom and Height.';
      return undefined;
    },
  },
  {
    type: 'Align', label: 'Align', category: 'Layout', children: 'one', description: 'Aligns its child inside the available space.',
    props: [{ name: 'alignment', label: 'Alignment', type: 'enum', default: 'center', options: alignments.slice(1) }],
  },
  {
    type: 'ListView', label: 'List view', category: 'Layout', children: 'many', description: 'Scrollable list of children.',
    props: [
      { name: 'direction', label: 'Direction', type: 'enum', default: 'vertical', options: ['vertical', 'horizontal'] },
      { name: 'height', label: 'List height', type: 'number', default: 120, min: 1, max: 100_000, when: { name: 'direction', value: 'horizontal' } },
      gap('padding', 'Padding'), gap('spacing', 'Spacing'),
      { name: 'shrinkWrap', label: 'Size to children', type: 'boolean', default: true },
    ],
  },
  {
    // The reference TabBar: a row of tabs over the tab views; each child is the view of one tab, labelled by the
    // matching line of Tab labels.
    type: 'TabBar', label: 'Tab bar', category: 'Layout', children: 'many', description: 'Tabs over their views, one child per tab.', excludedParents: unbounded,
    props: [
      { name: 'labels', label: 'Tab labels (one per line)', type: 'text', default: 'Tab 1\nTab 2' },
      { name: 'initialIndex', label: 'Initial tab index', type: 'number', default: 0, min: 0, max: 49, integer: true },
      // Only the canvas: which tab's view the editor shows; the app starts on the initial tab.
      { name: 'activeTab', label: 'Active tab on canvas', type: 'number', default: null, nullable: true, min: 0, max: 49, integer: true },
      { name: 'isScrollable', label: 'Scrollable tabs', type: 'boolean', default: false },
      { name: 'labelFontSize', label: 'Label font size', type: 'number', default: 14, min: 1, max: 200 },
      { name: 'labelFontWeight', label: 'Label font weight', type: 'enum', default: 'w500', options: weights },
      color('labelColor', 'Selected label color'),
      color('unselectedLabelColor', 'Unselected label color'),
      color('indicatorColor', 'Indicator color'),
      { name: 'indicatorWeight', label: 'Indicator thickness', type: 'number', default: 2, min: 0.5, max: 20 },
      { name: 'indicatorSize', label: 'Indicator width', type: 'enum', default: 'tab', options: ['tab', 'label'] },
      color('dividerColor', 'Divider color'),
      { name: 'viewSpacing', label: 'Space above views', type: 'number', default: 0, min: 0, max: 10_000 },
      // None sizes the views area to the selected tab's view; a height makes the views swipeable.
      { name: 'viewHeight', label: 'Views height', type: 'number', default: null, nullable: true, min: 1, max: 100_000 },
    ],
    check: (props) => {
      const labels = String(props.labels).split('\n').map((line) => line.trim());
      if (!labels.length || labels.length > 50 || labels.some((label) => !label || label.length > 60)) return 'Give 1–50 tab labels, one per line, each 1–60 characters.';
      return typeof props.activeTab === 'number' && props.activeTab >= labels.length ? 'The active tab on canvas must be one of the tabs.' : undefined;
    },
  },
  {
    // The reference PageView: swipeable pages with a dot indicator; the current page is an int widget value.
    type: 'PageView', label: 'Page view', category: 'Layout', children: 'many', description: 'Swipeable pages, one child per page, with a page indicator.',
    props: [
      { name: 'direction', label: 'Direction', type: 'enum', default: 'horizontal', options: ['horizontal', 'vertical'] },
      { name: 'height', label: 'Height', type: 'number', default: 300, min: 1, max: 100_000 },
      { name: 'initialPage', label: 'Initial page index', type: 'number', default: 0, min: 0, max: 999, integer: true },
      // Editor only, like the reference's Active Page: which page the canvas shows; generation ignores it.
      { name: 'activePage', label: 'Active page on canvas', type: 'number', default: null, nullable: true, min: 0, max: 999, integer: true },
      { name: 'allowSwipe', label: 'Allow swipe scrolling', type: 'boolean', default: true },
      // Keeps each viewed page built with its state (scroll position, component state); memory grows per page.
      { name: 'keepAlive', label: 'Keep page state alive', type: 'boolean', default: false },
      { name: 'pageSnapping', label: 'Snap to pages', type: 'boolean', default: true },
      ...edges('margin', 'Margin', 0),
      // The reference's indicator properties: dots laid over the pages at an alignment, the active one expanded.
      { name: 'showIndicator', label: 'Show indicator', type: 'boolean', default: true },
      ...[
        { name: 'indicatorX', label: 'Indicator horizontal alignment', type: 'number', default: 0, min: -1, max: 1 } as PropDef,
        { name: 'indicatorY', label: 'Indicator vertical alignment', type: 'number', default: 1, min: -1, max: 1 } as PropDef,
        ...edges('indicatorPadding', 'Indicator padding', 12),
        { ...color('activeIndicatorColor', 'Active color', '#6750A4'), nullable: false },
        { ...color('indicatorColor', 'Inactive color', '#CAC4D0'), nullable: false },
        { name: 'dotWidth', label: 'Dot width', type: 'number', default: 8, min: 1, max: 1_000 } as PropDef,
        { name: 'dotHeight', label: 'Dot height', type: 'number', default: 8, min: 1, max: 1_000 } as PropDef,
        { name: 'expansionFactor', label: 'Expansion factor', type: 'number', default: 3, min: 1, max: 100 } as PropDef,
        { name: 'dotSpacing', label: 'Spacing', type: 'number', default: 8, min: 0, max: 1_000 } as PropDef,
        { name: 'dotRadius', label: 'Border radius', type: 'number', default: 16, min: 0, max: 1_000 } as PropDef,
        { name: 'indicatorOutline', label: 'Outline', type: 'boolean', default: false } as PropDef,
      ].map((prop): PropDef => ({ ...prop, when: { name: 'showIndicator', value: true } })),
    ],
  },
  {
    type: 'GridView', label: 'Grid view', category: 'Layout', children: 'many', description: 'Scrollable grid with a fixed number of columns.',
    props: [
      { name: 'crossAxisCount', label: 'Columns', type: 'number', default: 2, min: 1, max: 24, integer: true },
      gap('mainAxisSpacing', 'Row spacing'), gap('crossAxisSpacing', 'Column spacing'),
      { name: 'childAspectRatio', label: 'Child aspect ratio', type: 'number', default: 1, min: 0.01, max: 100 },
      gap('padding', 'Padding'),
      { name: 'shrinkWrap', label: 'Size to children', type: 'boolean', default: true },
    ],
  },
  {
    type: 'Wrap', label: 'Wrap', category: 'Layout', children: 'many', description: 'Flows children onto new lines when they run out of room.',
    props: [
      { name: 'direction', label: 'Direction', type: 'enum', default: 'horizontal', options: ['horizontal', 'vertical'] },
      gap('spacing', 'Spacing'), gap('runSpacing', 'Line spacing'),
      { name: 'alignment', label: 'Alignment', type: 'enum', default: 'start', options: ['start', 'end', 'center', 'spaceBetween', 'spaceAround', 'spaceEvenly'] },
      { name: 'crossAxisAlignment', label: 'Alignment in a line', type: 'enum', default: 'start', options: ['start', 'center', 'end'] },
    ],
  },
  {
    type: 'Card', label: 'Card', category: 'Layout', children: 'one', description: 'Material card with elevation and rounded corners.',
    props: [color('color', 'Color'), { name: 'elevation', label: 'Elevation', type: 'number', default: 1, min: 0, max: 100 }, ...edges('borderRadius', 'Corner radius', 12, cornerNames), ...edges('margin', 'Margin', 4)],
  },
  {
    type: 'Flexible', label: 'Flexible', category: 'Layout', children: 'one', description: 'Shares Row or Column space; can stay smaller than its share.', parents: ['Row', 'Column'],
    props: [
      { name: 'flex', label: 'Flex', type: 'number', default: 1, min: 1, max: 1000, integer: true },
      { name: 'fit', label: 'Fit', type: 'enum', default: 'loose', options: ['loose', 'tight'] },
    ],
  },
  {
    type: 'Spacer', label: 'Spacer', category: 'Layout', children: 'none', description: 'Empty flexible space in a Row or Column.', parents: ['Row', 'Column'],
    props: [{ name: 'flex', label: 'Flex', type: 'number', default: 1, min: 1, max: 1000, integer: true }],
  },
  {
    type: 'AspectRatio', label: 'Aspect ratio', category: 'Layout', children: 'one', description: 'Sizes its child to a width-to-height ratio.',
    props: [{ name: 'aspectRatio', label: 'Width ÷ height', type: 'number', default: 1.5, min: 0.01, max: 100 }],
  },
  {
    type: 'Text', label: 'Text', category: 'Base', children: 'none', description: 'Styled text.',
    props: [
      { name: 'text', label: 'Text', type: 'text', default: 'Text', bindable: true },
      { name: 'fontSize', label: 'Font size', type: 'number', default: 14, min: 1, max: 1000 },
      { name: 'fontWeight', label: 'Font weight', type: 'enum', default: 'w400', options: weights },
      boundColor('color', 'Color'),
      { name: 'textAlign', label: 'Alignment', type: 'enum', default: 'start', options: ['start', 'center', 'end', 'justify'] },
      { name: 'maxLines', label: 'Max lines', type: 'number', default: null, nullable: true, min: 1, max: 10_000, integer: true },
      { name: 'overflow', label: 'Overflow', type: 'enum', default: 'clip', options: ['clip', 'ellipsis', 'fade', 'visible'] },
      // A font installed on the device or declared in pubspec.yaml; empty uses the theme font.
      { name: 'fontFamily', label: 'Font family', type: 'string', default: '' },
      // Line height as a multiple of the font size; empty is the font's own.
      { name: 'lineHeight', label: 'Line height (x font size)', type: 'number', default: null, nullable: true, min: 0.1, max: 100 },
    ],
    check: (props) => (typeof props.fontFamily === 'string' && (props.fontFamily.length > 64 || /[\u0000-\u001f'"\\$;{}]/.test(props.fontFamily)) ? 'A font family has at most 64 characters and no quotes, $, ; or braces.' : undefined),
  },
  {
    type: 'Icon', label: 'Icon', category: 'Base', children: 'none', description: 'Material icon.',
    props: [
      { name: 'icon', label: 'Icon', type: 'enum', default: 'star', options: icons },
      { name: 'size', label: 'Size', type: 'number', default: 24, min: 1, max: 1000 },
      boundColor('color', 'Color'),
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
  },
  {
    type: 'Image', label: 'Image', category: 'Base', children: 'none', description: 'Network or asset image.',
    props: [
      { name: 'source', label: 'Source', type: 'enum', default: 'network', options: ['network', 'asset'] },
      { name: 'url', label: 'Image URL', type: 'string', default: 'https://picsum.photos/400/300', bindable: true, when: { name: 'source', value: 'network' } },
      // A file in the project's assets/ folder, declared in pubspec.yaml.
      { name: 'asset', label: 'Asset path', type: 'string', default: '', when: { name: 'source', value: 'asset' } },
      size('width', 'Width'), size('height', 'Height'),
      { name: 'fit', label: 'Fit', type: 'enum', default: 'cover', options: ['cover', 'contain', 'fill', 'fitWidth', 'fitHeight', 'none', 'scaleDown'] },
      // Where the image sits in its box when the fit leaves room or crops it.
      { name: 'alignment', label: 'Image alignment', type: 'enum', default: 'center', options: alignments.slice(1) },
      // A crop: zoom past covering the box, around a point given as fractions of the box; a set point replaces the alignment.
      { name: 'zoom', label: 'Zoom', type: 'number', default: 1, min: 1, max: 100 },
      { name: 'focusX', label: 'Focus, left to right (0 to 1)', type: 'number', default: null, nullable: true, min: 0, max: 1 },
      { name: 'focusY', label: 'Focus, top to bottom (0 to 1)', type: 'number', default: null, nullable: true, min: 0, max: 1 },
      { name: 'borderRadius', label: 'Corner radius', type: 'number', default: 0, min: 0, max: 10_000 },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
    check: (props) => {
      if (props.source !== 'asset') return undefined;
      const asset = String(props.asset);
      return /^assets\/[A-Za-z0-9_\-./]{1,200}\.(?:png|jpe?g|gif|webp)$/.test(asset) && !asset.includes('..')
        ? undefined : 'An asset path is a PNG, JPEG, GIF or WebP file under assets/, such as assets/images/photo.png.';
    },
  },
  {
    type: 'LottieAnimation', label: 'Lottie animation', category: 'Base', children: 'none', description: 'Lottie JSON animation from a network URL or app asset.',
    props: [
      { name: 'source', label: 'Animation source', type: 'enum', default: 'network', options: ['network', 'asset'] },
      { name: 'path', label: 'Lottie JSON path', type: 'string', default: 'https://assets10.lottiefiles.com/packages/lf20_touohxv0.json', bindable: true },
      { name: 'animationType', label: 'Animation type', type: 'enum', default: 'loop', options: ['once', 'loop', 'boomerang'] },
      { name: 'autoAnimate', label: 'Auto animate', type: 'boolean', default: true },
      size('width', 'Width'), size('height', 'Height'),
      { name: 'fit', label: 'Fit', type: 'enum', default: 'contain', options: ['cover', 'contain', 'fill', 'fitWidth', 'fitHeight', 'none', 'scaleDown'] },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
    check: (props) => {
      if (props.source !== 'asset') return undefined;
      const asset = String(props.path);
      return /^assets\/[A-Za-z0-9_\-./]{1,200}\.json$/.test(asset) && !asset.includes('..')
        ? undefined : 'An asset path is a Lottie JSON file under assets/, such as assets/animations/loading.json.';
    },
  },
  {
    type: 'RiveAnimation', label: 'Rive animation', category: 'Base', children: 'none', description: 'Rive animation from a network URL or app asset with an optional state machine.',
    props: [
      { name: 'source', label: 'Animation source', type: 'enum', default: 'network', options: ['network', 'asset'] },
      { name: 'path', label: 'Rive file path', type: 'string', default: 'https://public.rive.app/community/runtime-files/1199-2317-jack-olantern.riv', bindable: true },
      { name: 'artboard', label: 'Artboard', type: 'string', default: '' },
      { name: 'stateMachine', label: 'State machine', type: 'string', default: '' },
      { name: 'autoAnimate', label: 'Auto animate', type: 'boolean', default: true },
      size('width', 'Width'), size('height', 'Height'),
      { name: 'fit', label: 'Fit', type: 'enum', default: 'contain', options: ['cover', 'contain', 'fill', 'fitWidth', 'fitHeight', 'none', 'scaleDown', 'layout'] },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
    check: (props) => {
      if (props.source !== 'asset') return undefined;
      const asset = String(props.path);
      return /^assets\/[A-Za-z0-9_\-./]{1,200}\.riv$/.test(asset) && !asset.includes('..')
        ? undefined : 'An asset path is a Rive .riv file under assets/, such as assets/animations/loading.riv.';
    },
  },
  {
    // A vector shape from Design Studio: path commands in its own box, painted with CustomPaint.
    type: 'VectorPath', label: 'Vector', category: 'Base', children: 'none', description: 'Vector path with fill, gradient and stroke.',
    props: [
      { name: 'pathData', label: 'Path (M, L, C, Z commands)', type: 'text', default: 'M0 24 L12 0 L24 24 Z' },
      { name: 'width', label: 'Width', type: 'number', default: 24, min: 0, max: 100_000 },
      { name: 'height', label: 'Height', type: 'number', default: 24, min: 0, max: 100_000 },
      // Stretch to width: the vector fills the available width, its path scaled across (stroke width unchanged),
      // like a chart that follows the screen. Width is then the design width the path is drawn in.
      { name: 'fit', label: 'Fit', type: 'enum', default: 'none', options: ['none', 'width'] },
      color('fillColor', 'Fill color', '#000000'),
      color('strokeColor', 'Stroke color'),
      { name: 'strokeWidth', label: 'Stroke width', type: 'number', default: 1, min: 0, max: 1000, when: { name: 'strokeColor', value: '*' } },
      { name: 'strokeCap', label: 'Stroke cap', type: 'enum', default: 'round', options: ['butt', 'round', 'square'], when: { name: 'strokeColor', value: '*' } },
      // Dash lengths along the path, repeated: drawn, skipped, drawn… Empty is solid.
      { name: 'dashPattern', label: 'Dash pattern (lengths)', type: 'string', default: '', when: { name: 'strokeColor', value: '*' } },
      { name: 'gradient', label: 'Fill gradient', type: 'enum', default: 'none', options: ['none', 'linear'] },
      { name: 'gradientStops', label: 'Gradient colors', type: 'text', default: '#3F51B5 0\n#00BCD4 1', when: { name: 'gradient', value: '*' } },
      { name: 'gradientAngle', label: 'Gradient angle (degrees)', type: 'number', default: 90, min: -360, max: 360, when: { name: 'gradient', value: 'linear' } },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
    check: (props) => pathProblem(props.pathData)
      ?? (dashLengths(props.dashPattern) ? undefined : 'A dash pattern is up to 16 lengths from 0 to 10000, separated by spaces, with at least one above 0, such as 4 2.')
      ?? (props.gradient === 'none' ? undefined : gradientProblem(props.gradientStops)),
  },
  {
    // The reference's line Chart: a data-driven line over evenly spaced values, scaled to their own range, with an
    // optional area fill and a touch tooltip. Data points can take a conditional value, so state can switch the series.
    type: 'LineChart', label: 'Line chart', category: 'Base', children: 'none', description: 'Line chart of a series of numbers, with area fill and a touch tooltip.', excludedParents: unbounded, ownWidth: 'width',
    props: [
      { name: 'values', label: 'Data points', type: 'string', default: '3 5 4 7 6 9 8' },
      // A fixed width makes a compact chart, such as a sparkline in a list row; None fills the available width.
      { name: 'width', label: 'Width', type: 'number', default: null, nullable: true, min: 1, max: 100_000 },
      { name: 'height', label: 'Height', type: 'number', default: 200, min: 1, max: 100_000 },
      { ...color('lineColor', 'Line color', '#16A34A'), nullable: false },
      { name: 'lineWidth', label: 'Line width', type: 'number', default: 2, min: 0.5, max: 100 },
      { name: 'curved', label: 'Curved line', type: 'boolean', default: true },
      // The area under the line is filled with this color, fading to transparent at the bottom; None leaves it empty.
      color('areaColor', 'Area fill color'),
      { name: 'showDots', label: 'Show points', type: 'boolean', default: false },
      { name: 'tooltip', label: 'Show value on touch', type: 'boolean', default: true },
      { name: 'valuePrefix', label: 'Value prefix', type: 'string', default: '', when: { name: 'tooltip', value: true } },
      { name: 'decimals', label: 'Value decimals', type: 'number', default: 2, min: 0, max: 6, integer: true, when: { name: 'tooltip', value: true } },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
    ],
    check: (props) => (chartValues(props.values) ? undefined : `Data points are ${MIN_CHART_POINTS} to ${MAX_CHART_POINTS} numbers separated by spaces or commas, such as 3 5 4 7.`)
      ?? (typeof props.valuePrefix === 'string' && props.valuePrefix.length > 8 ? 'A value prefix has at most 8 characters, such as $.' : undefined),
  },
  { type: 'Divider', label: 'Divider', category: 'Base', children: 'none', description: 'Horizontal line with space above and below.', props: dividerProps('height', 'Height (space)') },
  { type: 'VerticalDivider', label: 'Vertical divider', category: 'Base', children: 'none', description: 'Vertical line with space on each side.', props: dividerProps('width', 'Width (space)') },
  {
    type: 'Transform', label: 'Transform', category: 'Layout', children: 'one', description: 'Rotates, scales, skews or moves its child when painting, without changing layout.',
    props: [
      { name: 'transformType', label: 'Transform type', type: 'enum', default: 'rotate', options: ['rotate', 'scale', 'skew', 'translate'] },
      { name: 'rotate', label: 'Rotate (degrees)', type: 'number', default: 0, min: -36_000, max: 36_000, when: { name: 'transformType', value: 'rotate' } },
      { name: 'scaleX', label: 'Scale X', type: 'number', default: 1, min: -1000, max: 1000, when: { name: 'transformType', value: 'scale' } },
      { name: 'scaleY', label: 'Scale Y', type: 'number', default: 1, min: -1000, max: 1000, when: { name: 'transformType', value: 'scale' } },
      { name: 'skewX', label: 'Skew X (radians)', type: 'number', default: 0, min: -100, max: 100, when: { name: 'transformType', value: 'skew' } },
      { name: 'skewY', label: 'Skew Y (radians)', type: 'number', default: 0, min: -100, max: 100, when: { name: 'transformType', value: 'skew' } },
      { name: 'translateX', label: 'Translate X', type: 'number', default: 0, min: -100_000, max: 100_000, when: { name: 'transformType', value: 'translate' } },
      { name: 'translateY', label: 'Translate Y', type: 'number', default: 0, min: -100_000, max: 100_000, when: { name: 'transformType', value: 'translate' } },
      ...(['originX', 'originY'] as const).map((name): PropDef => ({ name, label: name === 'originX' ? 'Origin alignment X' : 'Origin alignment Y', type: 'number', default: 0, min: -1, max: 1, when: { name: 'transformType', value: 'rotate', values: ['rotate', 'scale', 'skew'] } })),
      ...(['originOffsetX', 'originOffsetY'] as const).map((name): PropDef => ({ name, label: name === 'originOffsetX' ? 'Origin horizontal offset' : 'Origin vertical offset', type: 'number', default: 0, min: -100_000, max: 100_000, when: { name: 'transformType', value: 'rotate', values: ['rotate', 'scale', 'skew'] } })),
    ],
  },
  {
    type: 'Badge', label: 'Badge', category: 'Base', children: 'one', description: 'A small count or label over the corner of its child.',
    props: [
      { name: 'text', label: 'Text', type: 'string', default: '1', bindable: true },
      { name: 'showBadge', label: 'Show badge', type: 'boolean', default: true, bindable: true },
      color('badgeColor', 'Badge color', '#B3261E'),
      color('textColor', 'Text color', '#FFFFFF'),
      { name: 'fontSize', label: 'Font size', type: 'number', default: 11, min: 1, max: 1000 },
      { name: 'elevation', label: 'Elevation', type: 'number', default: 0, min: 0, max: 100 },
      { name: 'position', label: 'Position', type: 'enum', default: 'end', options: ['end', 'start'] },
      { name: 'paddingX', label: 'Padding (horizontal)', type: 'number', default: 0, min: -10_000, max: 10_000 },
      { name: 'paddingY', label: 'Padding (vertical)', type: 'number', default: 0, min: -10_000, max: 10_000 },
      { name: 'animate', label: 'Animate', type: 'boolean', default: true },
    ],
  },
  {
    type: 'ProgressBar', label: 'Progress bar', category: 'Base', children: 'none', description: 'Shows a progress value from 0 to 1 as a circle or a bar, with optional center text.',
    props: [
      { name: 'shape', label: 'Progress bar shape', type: 'enum', default: 'circular', options: ['circular', 'linear'] },
      { name: 'progress', label: 'Progress value', type: 'number', default: 0.5, min: 0, max: 1, bindable: true },
      { name: 'animate', label: 'Animate progress', type: 'boolean', default: false },
      color('progressColor', 'Progress color', '#6750A4'),
      color('backgroundColor', 'Background color', '#E7E0EC'),
      { name: 'text', label: 'Text', type: 'string', default: '', bindable: true },
      color('textColor', 'Text color', '#1D1B20'),
      { name: 'fontSize', label: 'Font size', type: 'number', default: 14, min: 1, max: 1000 },
      { name: 'diameter', label: 'Diameter', type: 'number', default: 100, min: 1, max: 10_000, when: { name: 'shape', value: 'circular' } },
      { name: 'diameterPercent', label: 'Diameter (% of available width)', type: 'number', default: null, nullable: true, min: 1, max: 1000, when: { name: 'shape', value: 'circular' } },
      { name: 'startAngle', label: 'Start angle (degree)', type: 'number', default: 0, min: -360, max: 360, when: { name: 'shape', value: 'circular' } },
      { name: 'strokeCap', label: 'Stroke cap', type: 'enum', default: 'butt', options: ['butt', 'round', 'square'], when: { name: 'shape', value: 'circular' } },
      { name: 'width', label: 'Width', type: 'number', default: null, nullable: true, min: 1, max: 10_000, when: { name: 'shape', value: 'linear' } },
      { name: 'widthPercent', label: 'Width (% of available width)', type: 'number', default: null, nullable: true, min: 1, max: 1000, when: { name: 'shape', value: 'linear' } },
      { name: 'endRadius', label: 'End radius', type: 'number', default: 0, min: 0, max: 10_000, when: { name: 'shape', value: 'linear' } },
      { name: 'thickness', label: 'Thickness', type: 'number', default: 8, min: 0.1, max: 10_000 },
      { name: 'fontWeight', label: 'Text font weight', type: 'enum', default: 'w400', options: ['w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900'] },
      { name: 'fontFamily', label: 'Text font family', type: 'string', default: '' },
      { name: 'lineHeight', label: 'Text line height (x font size)', type: 'number', default: null, nullable: true, min: 0.1, max: 100 },
      { name: 'letterSpacing', label: 'Text letter spacing', type: 'number', default: 0, min: -1000, max: 1000 },
      { name: 'textAlign', label: 'Text alignment', type: 'enum', default: 'center', options: ['start', 'center', 'end', 'justify'] },
    ],
  },
  {
    type: 'FlippableCard', label: 'Flippable card', category: 'Layout', children: 'many', description: 'A card with a front and a back that flips with a 3D turn, on tap or not.',
    slots: ['CardFront', 'CardBack'],
    props: [
      { name: 'direction', label: 'Flip direction', type: 'enum', default: 'horizontal', options: ['horizontal', 'vertical'] },
      { name: 'duration', label: 'Flip animation duration (ms)', type: 'number', default: 400, min: 0, max: 60_000, integer: true },
      { name: 'flipOnTap', label: 'Flip on tap', type: 'boolean', default: true },
      // Canvas only, as in the reference: shows the back for editing without changing the app.
      { name: 'editBack', label: 'Edit back of card', type: 'boolean', default: false },
    ],
  },
  { type: 'CardFront', label: 'Card front', category: 'Layout', children: 'one', description: 'The side a Flippable card shows first.', parents: ['FlippableCard'], slot: true, props: [] },
  { type: 'CardBack', label: 'Card back', category: 'Layout', children: 'one', description: 'The side a Flippable card shows after flipping.', parents: ['FlippableCard'], slot: true, props: [] },
  {
    type: 'Expandable', label: 'Expandable', category: 'Layout', children: 'many', description: 'A header with a collapsed and an expanded view, toggled by its icon, the header or the body.', excludedParents: unbounded,
    slots: ['ExpandableHeader', 'ExpandableCollapsed', 'ExpandableExpanded'],
    props: [
      { name: 'initiallyExpanded', label: 'Initially expanded', type: 'boolean', default: false },
      { name: 'tapHeaderToToggle', label: 'Tap header to toggle', type: 'boolean', default: true },
      { name: 'tapBodyToToggle', label: 'Tap body to expand/collapse', type: 'boolean', default: false },
      color('backgroundColor', 'Background color'),
      { name: 'headerAlignment', label: 'Header alignment', type: 'enum', default: 'left', options: ['left', 'center', 'right'] },
      { name: 'showIcon', label: 'Show icon', type: 'boolean', default: true },
      { name: 'iconSize', label: 'Icon size', type: 'number', default: 24, min: 1, max: 1000, when: { name: 'showIcon', value: true } },
      color('iconColor', 'Icon color'),
      // Canvas only, as in the reference Active View.
      { name: 'activeView', label: 'Active view', type: 'enum', default: 'collapsed', options: ['collapsed', 'expanded'] },
    ],
  },
  { type: 'ExpandableHeader', label: 'Header', category: 'Layout', children: 'one', description: 'The always visible header of an Expandable.', parents: ['Expandable'], slot: true, props: [] },
  { type: 'ExpandableCollapsed', label: 'Collapsed view', category: 'Layout', children: 'one', description: 'What an Expandable shows when collapsed.', parents: ['Expandable'], slot: true, props: [] },
  { type: 'ExpandableExpanded', label: 'Expanded view', category: 'Layout', children: 'one', description: 'What an Expandable shows when expanded.', parents: ['Expandable'], slot: true, props: [] },
  {
    type: 'Timer', label: 'Timer', category: 'Base', children: 'none', description: 'A countdown or count-up time display controlled by Start, Stop and Reset timer actions.',
    props: [
      { name: 'timerType', label: 'Timer type', type: 'enum', default: 'countdown', options: ['countdown', 'countUp'] },
      { name: 'initialTime', label: 'Initial time (ms)', type: 'number', default: 60_000, min: 0, max: 359_999_999, integer: true },
      { name: 'endTime', label: 'Count up to (ms)', type: 'number', default: null, nullable: true, min: 1, max: 359_999_999, integer: true, when: { name: 'timerType', value: 'countUp' } },
      { name: 'format', label: 'Display format', type: 'enum', default: 'mm:ss', options: ['HH:mm:ss', 'mm:ss', 'ss', 'HH:mm:ss.SS', 'mm:ss.SS', 'ss.SS'] },
      { name: 'fontSize', label: 'Font size', type: 'number', default: 24, min: 1, max: 1000 },
      { name: 'fontWeight', label: 'Font weight', type: 'enum', default: 'w400', options: ['w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900'] },
      color('color', 'Color'),
    ],
    check: (props) => (props.timerType === 'countUp' && props.endTime !== null && (props.endTime as number) <= (props.initialTime as number) ? 'Timer Count up to must be more than Initial time.' : undefined),
  },
  {
    type: 'MouseRegion', label: 'Mouse region', category: 'Base', children: 'one', description: 'Runs actions when a mouse pointer enters or leaves its child, and sets the cursor over it (web and desktop).',
    props: [
      { name: 'cursor', label: 'Mouse cursor', type: 'enum', default: 'defer', options: ['defer', 'basic', 'click', 'text', 'forbidden', 'wait', 'progress', 'help', 'move', 'grab', 'grabbing', 'precise', 'cell', 'contextMenu', 'alias', 'copy', 'none', 'zoomIn', 'zoomOut', 'resizeLeftRight', 'resizeUpDown', 'resizeColumn', 'resizeRow'] },
      { name: 'opaque', label: 'Opaque', type: 'boolean', default: true },
    ],
  },
  {
    type: 'Tooltip', label: 'Tooltip', category: 'Base', children: 'one', description: 'Shows a message bubble with a tail next to its child on long press, tap, hover or focus.',
    props: [
      { name: 'tooltipType', label: 'Tooltip content', type: 'enum', default: 'text', options: ['text', 'component'] },
      { name: 'message', label: 'Message', type: 'string', default: 'Tooltip', bindable: true },
      { name: 'component', label: 'Custom component', type: 'component', default: null, nullable: true, when: { name: 'tooltipType', value: 'component' } },
      color('textColor', 'Text color', '#FFFFFF'),
      { name: 'fontSize', label: 'Font size', type: 'number', default: 14, min: 1, max: 1000 },
      { name: 'triggerMode', label: 'Trigger mode', type: 'enum', default: 'longPress', options: ['longPress', 'tap'] },
      { name: 'showOnFocus', label: 'Show tooltip on focus', type: 'boolean', default: false },
      { name: 'direction', label: 'Preferred direction', type: 'enum', default: 'above', options: ['above', 'below', 'left', 'right'] },
      { name: 'tailWidth', label: 'Tail base width', type: 'number', default: 16, min: 0, max: 1000 },
      { name: 'tailLength', label: 'Tail length', type: 'number', default: 8, min: 0, max: 1000 },
      { name: 'offset', label: 'Offset', type: 'number', default: 4, min: -10_000, max: 10_000 },
      color('backgroundColor', 'Background color', '#616161'),
      { name: 'borderRadius', label: 'Border radius', type: 'number', default: 4, min: 0, max: 10_000 },
      { name: 'elevation', label: 'Elevation', type: 'number', default: 0, min: 0, max: 100 },
      { name: 'paddingX', label: 'Padding (horizontal)', type: 'number', default: 8, min: 0, max: 10_000 },
      { name: 'paddingY', label: 'Padding (vertical)', type: 'number', default: 4, min: 0, max: 10_000 },
      { name: 'waitDuration', label: 'Wait duration (ms)', type: 'number', default: 100, min: 0, max: 600_000, integer: true },
      { name: 'showDuration', label: 'Show duration (ms)', type: 'number', default: 1500, min: 0, max: 600_000, integer: true },
      { name: 'customShadows', label: 'Custom shadows (color blur spread x y, one per line)', type: 'text', default: '' },
    ],
    check: (props) => props.tooltipType === 'component' && !props.component
      ? 'Choose a custom component for a component tooltip.'
      : shadowList(props.customShadows)
        ? undefined
        : `Custom shadows takes up to ${MAX_MORE_SHADOWS} lines of a #RRGGBB or #RRGGBBAA color, a blur from 0 to 1000, then spread, x and y from -1000 to 1000, such as #0000001A 8 0 0 2.`,
  },
  {
    type: 'Blur', label: 'Blur', category: 'Layout', children: 'one', description: 'Blurs its child, or with Backdrop the content behind it.',
    props: [
      { name: 'sigmaX', label: 'Sigma X', type: 'number', default: 4, min: 0, max: 1000 },
      { name: 'sigmaY', label: 'Sigma Y', type: 'number', default: 4, min: 0, max: 1000 },
      { name: 'backdrop', label: 'Backdrop', type: 'boolean', default: false },
      { name: 'applyBlur', label: 'Should apply blur', type: 'boolean', default: true, bindable: true },
      { name: 'clip', label: 'Apply clip', type: 'enum', default: 'rectangle', options: ['none', 'rectangle', 'circle'] },
      { name: 'borderRadius', label: 'Border radius', type: 'number', default: 0, min: 0, max: 10_000, when: { name: 'clip', value: 'rectangle' } },
    ],
  },
  {
    type: 'TextField', label: 'Text field', category: 'Form', children: 'none', description: 'Editable text input with a label.', excludedParents: unbounded,
    props: [
      { name: 'label', label: 'Label', type: 'string', default: 'Label' },
      { name: 'hint', label: 'Hint', type: 'string', default: '' },
      { name: 'initialValue', label: 'Initial text', type: 'text', default: '', bindable: true },
      { name: 'keyboardType', label: 'Keyboard', type: 'enum', default: 'text', options: ['text', 'number', 'emailAddress', 'phone', 'url', 'multiline'] },
      { name: 'obscureText', label: 'Hide text (password)', type: 'boolean', default: false },
      { name: 'maxLines', label: 'Max lines', type: 'number', default: 1, nullable: true, min: 1, max: 10_000, integer: true },
      { name: 'enabled', label: 'Enabled', type: 'boolean', default: true },
      // Validation, checked by a Validate form action on the enclosing Form (reference: Form → Validate).
      { name: 'required', label: 'Required', type: 'boolean', default: false },
      { name: 'requiredMessage', label: 'Error message', type: 'string', default: 'Field is required', when: { name: 'required', value: true } },
      { name: 'minLength', label: 'Min required characters', type: 'number', default: null, nullable: true, min: 1, max: 100_000, integer: true },
      { name: 'minLengthMessage', label: 'Minimum characters error text', type: 'string', default: 'Too short', when: { name: 'minLength', value: '*' } },
      { name: 'maxLength', label: 'Max allowed characters', type: 'number', default: null, nullable: true, min: 1, max: 100_000, integer: true },
      { name: 'maxLengthMessage', label: 'Maximum allowed characters error text', type: 'string', default: 'Too long', when: { name: 'maxLength', value: '*' } },
      { name: 'validator', label: 'Text validator', type: 'enum', default: null, nullable: true, options: ['username', 'email', 'website', 'regex'] },
      { name: 'pattern', label: 'Regex (Dart/JS)', type: 'string', default: '', when: { name: 'validator', value: 'regex' } },
      { name: 'patternMessage', label: 'Invalid text error text', type: 'string', default: 'Invalid value', when: { name: 'validator', value: '*' } },
      { name: 'autovalidate', label: 'Automatically validate', type: 'boolean', default: false },
    ],
    check: (props) => {
      if (props.obscureText === true && props.maxLines !== 1) return 'A hidden (password) field must have Max lines 1.';
      if (props.minLength !== null && props.maxLength !== null && (props.minLength as number) > (props.maxLength as number)) return 'Min required characters cannot exceed Max allowed characters.';
      if (props.validator === 'regex') {
        if (!props.pattern) return 'Enter a regular expression for the Custom Regex validator.';
        try { new RegExp(props.pattern as string); } catch { return 'The validation regex is not valid.'; }
      }
      for (const name of ['requiredMessage', 'minLengthMessage', 'maxLengthMessage', 'patternMessage'] as const) {
        if (props[name] === '') return 'Validation error texts cannot be empty.';
      }
      return undefined;
    },
  },
  {
    type: 'MediaDisplay', label: 'Media display', category: 'Base', children: 'none',
    description: 'Displays an image URL and explicitly explains video or unsupported media without silently failing.', excludedParents: unbounded,
    props: [
      { name: 'mediaPath', label: 'Media path', type: 'string', default: 'https://picsum.photos/400/300', bindable: true },
      { name: 'mediaType', label: 'Media type', type: 'enum', default: 'auto', options: ['auto', 'image', 'video', 'unsupported'] },
      size('width', 'Width'), size('height', 'Height'),
      { name: 'fit', label: 'Fit', type: 'enum', default: 'cover', options: ['cover', 'contain', 'fill', 'fitWidth', 'fitHeight', 'none', 'scaleDown'] },
      { name: 'alignment', label: 'Media alignment', type: 'enum', default: 'center', options: alignments.slice(1) },
      { name: 'borderRadius', label: 'Corner radius', type: 'number', default: 0, min: 0, max: 10_000 },
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' },
      { name: 'showUnsupportedMessage', label: 'Show unsupported message', type: 'boolean', default: true },
    ],
  },
  {
    type: 'CreditCardForm', label: 'Credit card form', category: 'Form', children: 'none',
    description: 'A local card-number, expiration and CVV form with client-side format checks. It never processes or stores payment data.', excludedParents: unbounded,
    props: [
      { name: 'obscureCardNumber', label: 'Obscure card number', type: 'boolean', default: true },
      { name: 'obscureCvv', label: 'Obscure CVV', type: 'boolean', default: true },
      { name: 'lineSpacing', label: 'Line spacing', type: 'number', default: 16, min: 0, max: 10_000 },
      color('textColor', 'Text color', '#1D1B20'),
      { name: 'fontSize', label: 'Font size', type: 'number', default: 16, min: 1, max: 1000 },
      { name: 'fontWeight', label: 'Font weight', type: 'enum', default: 'w400', options: weights },
      { name: 'fontFamily', label: 'Font family', type: 'string', default: '' },
      { name: 'lineHeight', label: 'Line height', type: 'number', default: 1.3, min: 0.5, max: 10 },
      { name: 'letterSpacing', label: 'Letter spacing', type: 'number', default: 0, min: -100, max: 100 },
      { name: 'textAlign', label: 'Text alignment', type: 'enum', default: 'start', options: ['start', 'center', 'end'] },
      { name: 'borderType', label: 'Border type', type: 'enum', default: 'outline', options: ['outline', 'underline', 'none'] },
      { name: 'filled', label: 'Filled', type: 'boolean', default: false },
      color('borderColor', 'Border color', '#79747E'),
      color('fillColor', 'Fill color', '#FFFFFF'),
      { name: 'borderWidth', label: 'Border width', type: 'number', default: 1, min: 0, max: 100 },
      ...edges('borderRadius', 'Border radius', 4, cornerNames),
      { name: 'paddingX', label: 'Content padding (horizontal)', type: 'number', default: 12, min: 0, max: 10_000 },
      { name: 'paddingY', label: 'Content padding (vertical)', type: 'number', default: 14, min: 0, max: 10_000 },
      { name: 'dense', label: 'Dense fields', type: 'boolean', default: false },
    ],
  },
  {
    type: 'Form', label: 'Form', category: 'Form', children: 'one', description: 'Groups inputs so a Validate form action checks them together.', props: [],
  },
  {
    type: 'Switch', label: 'Switch', category: 'Form', children: 'none', description: 'On/off toggle with its own state.',
    props: [{ name: 'initialValue', label: 'Initially on', type: 'boolean', default: false, bindable: true }, color('activeTrackColor', 'Active track color')],
  },
  {
    type: 'SwitchListTile', label: 'Switch list tile', category: 'Form', children: 'none', description: 'Switch with a title and subtitle.', excludedParents: unbounded,
    props: [
      { name: 'title', label: 'Title', type: 'string', default: 'Switch' },
      { name: 'subtitle', label: 'Subtitle', type: 'string', default: '' },
      { name: 'initialValue', label: 'Initially on', type: 'boolean', default: false, bindable: true },
      color('activeTrackColor', 'Active track color'),
    ],
  },
  {
    type: 'Checkbox', label: 'Checkbox', category: 'Form', children: 'none', description: 'Checkbox with its own state.',
    props: [{ name: 'initialValue', label: 'Initially checked', type: 'boolean', default: false, bindable: true }, color('activeColor', 'Active color')],
  },
  {
    type: 'CheckboxListTile', label: 'Checkbox list tile', category: 'Form', children: 'none', description: 'Checkbox with a title and subtitle.', excludedParents: unbounded,
    props: [
      { name: 'title', label: 'Title', type: 'string', default: 'Checkbox' },
      { name: 'subtitle', label: 'Subtitle', type: 'string', default: '' },
      { name: 'initialValue', label: 'Initially checked', type: 'boolean', default: false, bindable: true },
      { name: 'controlAffinity', label: 'Checkbox position', type: 'enum', default: 'platform', options: ['platform', 'leading', 'trailing'] },
      color('activeColor', 'Active color'),
    ],
  },
  {
    type: 'CheckboxGroup', label: 'Checkbox group', category: 'Form', children: 'none', description: 'Several options; any number can be checked.', excludedParents: unbounded,
    props: [optionsProp, { name: 'initialValues', label: 'Initially checked (one per line)', type: 'text', default: '' }, color('activeColor', 'Active color')],
    check: (props) => checkOptions(props, 'initialValues'),
  },
  {
    type: 'RadioButton', label: 'Radio buttons', category: 'Form', children: 'none', description: 'Several options; exactly one can be chosen.', excludedParents: unbounded,
    props: [optionsProp, { name: 'initialValue', label: 'Initial choice', type: 'string', default: '' }],
    check: (props) => checkOptions(props, 'initialValue'),
  },
  {
    type: 'ChoiceChips', label: 'Choice chips', category: 'Form', children: 'none', description: 'A row of chips; one can be selected.',
    props: [optionsProp, { name: 'initialValue', label: 'Initial choice', type: 'string', default: '' }, gap('spacing', 'Spacing', 8)],
    check: (props) => checkOptions(props, 'initialValue'),
  },
  {
    type: 'Dropdown', label: 'Dropdown', category: 'Form', children: 'none', description: 'Pick one option from a menu.', excludedParents: unbounded,
    props: [optionsProp, { name: 'initialValue', label: 'Initial choice', type: 'string', default: '' }, { name: 'hint', label: 'Hint', type: 'string', default: 'Select…' }],
    check: (props) => checkOptions(props, 'initialValue'),
  },
  {
    type: 'CountController', label: 'Count controller', category: 'Form', children: 'none', description: 'A count with decrement and increment buttons (the reference Count Button).',
    props: [
      { name: 'initialValue', label: 'Initial count', type: 'number', default: 0, min: -1_000_000_000, max: 1_000_000_000, integer: true, bindable: true },
      { name: 'stepSize', label: 'Step size', type: 'number', default: 1, min: 1, max: 1_000_000_000, integer: true },
      { name: 'min', label: 'Minimum', type: 'number', default: 0, nullable: true, min: -1_000_000_000, max: 1_000_000_000, integer: true },
      { name: 'max', label: 'Maximum', type: 'number', default: null, nullable: true, min: -1_000_000_000, max: 1_000_000_000, integer: true },
      { name: 'decrementIcon', label: 'Decrement icon', type: 'enum', default: 'remove', options: icons },
      { name: 'incrementIcon', label: 'Increment icon', type: 'enum', default: 'add', options: icons },
      { name: 'iconSize', label: 'Icon size', type: 'number', default: 24, min: 1, max: 1000 },
      color('iconColor', 'Icon color', '#1D1B20'),
      color('disabledIconColor', 'Disabled icon color', '#1D1B2061'),
      color('textColor', 'Count text color', '#1D1B20'),
      { name: 'fontSize', label: 'Count font size', type: 'number', default: 16, min: 1, max: 1000 },
      { name: 'fontWeight', label: 'Count font weight', type: 'enum', default: 'w400', options: ['w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900'] },
      { name: 'shape', label: 'Shape', type: 'enum', default: 'rectangle', options: ['rectangle', 'circle'] },
      { name: 'width', label: 'Width', type: 'number', default: 160, min: 1, max: 10_000 },
      { name: 'height', label: 'Height', type: 'number', default: 50, min: 1, max: 10_000 },
      color('fillColor', 'Fill color', '#FFFFFF'),
      color('borderColor', 'Border color', '#79747E'),
      ...edges('borderRadius', 'Border radius', 8, cornerNames),
      { name: 'borderWidth', label: 'Border width', type: 'number', default: 1, min: 0, max: 1000 },
      { name: 'elevation', label: 'Elevation', type: 'number', default: 0, min: 0, max: 100 },
      { name: 'gradient', label: 'Gradient', type: 'enum', default: 'none', options: ['none', 'linear', 'radial'] },
      { name: 'gradientStops', label: 'Gradient colors', type: 'text', default: '#3F51B5 0\n#00BCD4 1', when: { name: 'gradient', value: '*' } },
      { name: 'gradientAngle', label: 'Gradient angle (degrees)', type: 'number', default: 90, min: -360, max: 360, when: { name: 'gradient', value: 'linear' } },
      { name: 'gradientCenter', label: 'Gradient center', type: 'enum', default: 'center', options: alignments.filter((entry) => entry !== 'none'), when: { name: 'gradient', value: 'radial' } },
      { name: 'gradientRadius', label: 'Gradient radius', type: 'number', default: 0.5, min: 0.01, max: 10, when: { name: 'gradient', value: 'radial' } },
      { name: 'fontFamily', label: 'Count font family', type: 'string', default: '' },
      { name: 'lineHeight', label: 'Count line height (x font size)', type: 'number', default: null, nullable: true, min: 0.1, max: 100 },
      { name: 'letterSpacing', label: 'Count letter spacing', type: 'number', default: 0, min: -1000, max: 1000 },
      { name: 'textAlign', label: 'Count text alignment', type: 'enum', default: 'center', options: ['start', 'center', 'end', 'justify'] },
    ],
    check: (props) => {
      const [value, min, max] = [props.initialValue, props.min, props.max] as (number | null)[];
      if (min !== null && max !== null && min >= max) return 'Count controller Minimum must be less than Maximum.';
      if ((min !== null && value! < min) || (max !== null && value! > max)) return 'Count controller Initial count must be between Minimum and Maximum.';
      return props.gradient === 'none' ? undefined : gradientProblem(props.gradientStops);
    },
  },
  {
    type: 'RatingBar', label: 'Rating bar', category: 'Form', children: 'none', description: 'A row or column of icons showing a rating, which the user can set when interactive.',
    props: [
      { name: 'interactive', label: 'Interactive', type: 'boolean', default: true },
      { name: 'initialValue', label: 'Rating (initial rating when interactive)', type: 'number', default: 3, min: 0, max: 100, bindable: true },
      { name: 'iconCount', label: 'Icon count', type: 'number', default: 5, min: 1, max: 100, integer: true },
      { name: 'iconSize', label: 'Icon size', type: 'number', default: 24, min: 1, max: 1000 },
      { name: 'icon', label: 'Icon', type: 'enum', default: 'star_rounded', options: icons },
      color('ratedColor', 'Rated color', '#FFA000'),
      color('unratedColor', 'Unrated color', '#E0E0E0'),
      { name: 'iconPadding', label: 'Icon padding', type: 'number', default: 0, min: 0, max: 1000 },
      { name: 'axis', label: 'Axis', type: 'enum', default: 'horizontal', options: ['horizontal', 'vertical'] },
    ],
    check: (props) => ((props.initialValue as number) > (props.iconCount as number) ? 'Rating bar Rating must not be more than Icon count.' : undefined),
  },
  {
    type: 'Slider', label: 'Slider', category: 'Form', children: 'none', description: 'Choose a number in a range.',
    props: [
      { name: 'initialValue', label: 'Initial value', type: 'number', default: 0.5, min: -1_000_000, max: 1_000_000, bindable: true },
      { name: 'min', label: 'Minimum', type: 'number', default: 0, min: -1_000_000, max: 1_000_000 },
      { name: 'max', label: 'Maximum', type: 'number', default: 1, min: -1_000_000, max: 1_000_000 },
      { name: 'divisions', label: 'Steps', type: 'number', default: null, nullable: true, min: 1, max: 1000, integer: true },
      color('activeColor', 'Active color'),
    ],
    check: (props) => {
      const [value, min, max] = [props.initialValue, props.min, props.max] as number[];
      if (min >= max) return 'Slider Minimum must be less than Maximum.';
      if (value < min || value > max) return 'Slider Initial value must be between Minimum and Maximum.';
      return undefined;
    },
  },
  {
    type: 'Button', label: 'Button', category: 'Form', children: 'none', description: 'Material button with an action.',
    props: [
      { name: 'label', label: 'Label', type: 'string', default: 'Button', bindable: true },
      { name: 'variant', label: 'Style', type: 'enum', default: 'elevated', options: ['elevated', 'filled', 'outlined', 'text'] },
      { name: 'action', label: 'On tap', type: 'enum', default: 'none', options: ['none', 'navigate', 'back'] },
      { name: 'route', label: 'Destination page', type: 'route', default: null, nullable: true, when: { name: 'action', value: 'navigate' } },
      // Button style, like the reference's button properties: each one left empty keeps the Material default of the style.
      { name: 'icon', label: 'Icon', type: 'enum', default: 'none', options: ['none', ...icons] },
      boundColor('backgroundColor', 'Fill color'),
      boundColor('foregroundColor', 'Text and icon color'),
      { name: 'fontSize', label: 'Font size', type: 'number', default: null, nullable: true, min: 1, max: 1000 },
      { name: 'fontWeight', label: 'Font weight', type: 'enum', default: 'w500', options: weights },
      { name: 'width', label: 'Width', type: 'number', default: null, nullable: true, min: 0, max: 100_000 },
      { name: 'height', label: 'Height', type: 'number', default: null, nullable: true, min: 0, max: 100_000 },
      { name: 'paddingHorizontal', label: 'Horizontal padding', type: 'number', default: null, nullable: true, min: 0, max: 10_000 },
      { name: 'paddingVertical', label: 'Vertical padding', type: 'number', default: null, nullable: true, min: 0, max: 10_000 },
      { name: 'borderRadius', label: 'Corner radius', type: 'number', default: null, nullable: true, min: 0, max: 10_000 },
      color('borderColor', 'Border color'),
      { name: 'borderWidth', label: 'Border width', type: 'number', default: 1, min: 0, max: 1000, when: { name: 'borderColor', value: '*' } },
      { name: 'elevation', label: 'Elevation', type: 'number', default: null, nullable: true, min: 0, max: 100 },
      // Disabled: the button ignores taps and shows its disabled colors; a Boolean variable can decide it.
      { name: 'disabled', label: 'Disabled', type: 'boolean', default: false, bindable: true },
      color('disabledBackgroundColor', 'Disabled fill color'),
      color('disabledForegroundColor', 'Disabled text color'),
    ],
  },
  {
    type: 'FloatingActionButton', label: 'Floating action button', category: 'Navigation', children: 'none', parents: ['Scaffold'],
    description: 'A button floating over the page, with an icon and an optional label (extended).',
    props: [
      { name: 'icon', label: 'Icon', type: 'enum', default: 'add', options: icons },
      { name: 'label', label: 'Label (extended button)', type: 'string', default: '' },
      { name: 'tooltip', label: 'Tooltip', type: 'string', default: '' },
      color('backgroundColor', 'Background color'),
      color('foregroundColor', 'Icon and label color'),
      { name: 'location', label: 'Location', type: 'enum', default: 'endFloat', options: ['endFloat', 'centerFloat', 'startFloat', 'endDocked', 'centerDocked', 'startDocked', 'endTop', 'centerTop', 'startTop'] },
    ],
  },
  {
    type: 'AppBarAction', label: 'App bar action', category: 'Navigation', children: 'none', parents: ['Scaffold'],
    description: 'An icon button at the end of the app bar, with its own On tap actions.',
    props: [
      { name: 'icon', label: 'Icon', type: 'enum', default: 'search', options: icons },
      { name: 'tooltip', label: 'Tooltip', type: 'string', default: '' },
    ],
  },
  {
    type: 'Drawer', label: 'Drawer', category: 'Navigation', children: 'one', parents: ['Scaffold'],
    description: 'A panel that slides in from the start edge; the app bar shows a menu button for it.',
    props: [size('width', 'Width'), color('backgroundColor', 'Background color')],
  },
  {
    type: 'EndDrawer', label: 'End drawer', category: 'Navigation', children: 'one', parents: ['Scaffold'],
    description: 'A panel that slides in from the end edge; the app bar shows a button for it.',
    props: [size('width', 'Width'), color('backgroundColor', 'Background color')],
  },
  {
    // Generated as the Scaffold's bottomNavigationBar: it stays at the bottom however short or long the body is.
    type: 'BottomBar', label: 'Bottom bar', category: 'Navigation', children: 'one', parents: ['Scaffold'],
    description: 'Your own bar pinned to the bottom of the page, under the scrolling body, such as a custom navigation or checkout bar.',
    props: [color('backgroundColor', 'Background color'), { name: 'safeArea', label: 'Clear the bottom safe area', type: 'boolean', default: true }],
  },
  {
    // Placed from the Components list of the palette, never as a generic widget.
    // Its children are the builder-managed SlotFill widgets, one per child widget of the component.
    type: 'ComponentInstance', label: 'Component', category: 'Component', children: 'many', description: 'A reusable component with its own parameters.',
    props: [{ name: 'component', label: 'Component', type: 'component', default: null }],
  },
  {
    // Placed from the Custom code panel: a Dart widget class the developer writes in a file the Builder never generates.
    type: 'CustomWidget', label: 'Custom widget', category: 'Component', children: 'none', description: 'A widget class from your own Dart code, placed with the values it takes.',
    props: [
      { name: 'custom', label: 'Custom widget', type: 'customWidget', default: null },
      { name: 'width', label: 'Width', type: 'number', default: null, nullable: true, min: 0 },
      { name: 'height', label: 'Height', type: 'number', default: null, nullable: true, min: 0 },
    ],
  },
  {
    // Placed inside a component from the palette, where an instance shows the widget it supplies.
    type: 'ChildSlot', label: 'Child widget placeholder', category: 'Component', children: 'none', description: 'Shows the widget each instance supplies for a child widget.',
    props: [{ name: 'slot', label: 'Child widget', type: 'slot', default: '' }],
  },
  {
    // Placed inside a component: shows the component each instance chose for a widget builder, with the values given here.
    type: 'BuilderSlot', label: 'Widget builder placeholder', category: 'Component', children: 'none', description: 'Builds the component each instance chooses for a widget builder.',
    props: [
      { name: 'builder', label: 'Widget builder', type: 'slot', default: '' },
      { name: 'preview', label: 'Preview component', type: 'component', default: null, nullable: true },
    ],
  },
  {
    // Kept by the builder: one per child widget under each instance, holding that instance's content.
    type: 'SlotFill', label: 'Child widget', category: 'Component', children: 'one', description: 'The widget this instance supplies for a child widget of its component.', parents: ['ComponentInstance'],
    props: [{ name: 'slot', label: 'Child widget', type: 'slot', default: '' }],
  },
  ...extraWidgets,
];

export const widgetDef = (type: string) => registry.find((entry) => entry.type === type);
/** Allowed parent types by their labels, for messages. */
const parentLabels = (types: readonly string[]) => types.map((type) => widgetDef(type)?.label ?? type).join(' or ');
/** Page parts a Scaffold holds besides its single body. */
export const scaffoldParts = ['FloatingActionButton', 'Drawer', 'EndDrawer', 'BottomBar', 'AppBarAction'] as const;
/** App bar actions are the one page part a page can have several of. */
export const MAX_APP_BAR_ACTIONS = 10;
const isPart = (type: string | undefined) => (scaffoldParts as readonly (string | undefined)[]).includes(type);
/** A page's body widget ID, if it has one. */
export const bodyOf = (document: BuilderDocument, rootId: string) => document.widgets[rootId]?.children.find((child) => !isPart(document.widgets[child]?.type));

export const effects = ['fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'scale', 'rotate', 'shake'] as const;
export const effectLabels: Record<typeof effects[number], string> = {
  fade: 'Fade in', slideUp: 'Slide up', slideDown: 'Slide down', slideLeft: 'Slide left', slideRight: 'Slide right', scale: 'Scale up', rotate: 'Rotate', shake: 'Shake',
};
export const effectCurves = ['linear', 'ease', 'easeIn', 'easeOut', 'easeInOut', 'bounceOut', 'elasticOut'] as const;
/** An animation of a whole widget, started when it is shown or by a Widget animation action. Times are in milliseconds. */
export type WidgetAnimation = { effect: typeof effects[number]; trigger: 'load' | 'action'; duration: number; delay: number; curve: typeof effectCurves[number]; repeat: boolean };
export const defaultAnimation: WidgetAnimation = { effect: 'fade', trigger: 'load', duration: 600, delay: 0, curve: 'easeInOut', repeat: false };
/** What assistive technology announces: `header` marks a heading, `exclude` hides the widget's own content from it. */
export type WidgetSemantics = { label?: string; hint?: string; header?: true; exclude?: true };

/** Editor names follow Dart identifier rules so they can name generated keys and code. */
export const widgetNamePattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export type Widget = {
  type: string; props: Record<string, PropValue>; children: string[];
  /** The editor name shown in the widget tree and inspector, such as StartCookingButton; left out for the type label. */
  name?: string;
  /** Opacity from 0 (transparent) to below 1; generated as an Opacity wrapper. Left out when fully opaque. */
  opacity?: number;
  semantics?: WidgetSemantics;
  /** Translations of its fixed texts, by property and language; used for the languages the app has. */
  translations?: Translations;
  animation?: WidgetAnimation;
  /** A widget with the same tag on the next page flies to its place there (a Hero transition). */
  heroTag?: string;
  /** Property name → state variable shown instead of the fixed value. */
  bindings?: Record<string, VarRef>;
  /** Shown only while this bool variable is true. */
  visibleWhen?: VarRef;
  /** Responsive visibility: the screen sizes the widget is hidden on. */
  hiddenOn?: ScreenSize[];
  /** Responsive values: property → values for wider screen sizes; the property's own value is the Mobile value. */
  responsive?: Record<string, ResponsiveValues>;
  /** Conditional values: property → cases checked in order; the first whose condition holds wins, else the property's own value. */
  conditional?: Record<string, ConditionalCase[]>;
  /** Trigger (for example onTap) → actions run in order. */
  actions?: Record<string, Action[]>;
  /** Repeat the single child for each item of an API call's List path. */
  query?: WidgetQuery;
  /** A component instance's values by parameter name; a parameter left out uses its default. */
  args?: Record<string, ValueSource>;
  /** Property name → field of the current item of a repeating ancestor. */
  itemBindings?: Record<string, ItemBinding>;
  /** A component instance's chosen component for each widget builder. */
  builders?: Record<string, string>;
};
export type Page = {
  id: string; name: string; route: string; rootId: string; state?: StateVariable[];
  /** Page events (On page load) → actions run in order. */
  actions?: Record<string, Action[]>;
  /** Only on a component seen as a page (`asPage`): its read-only parameters. Never stored on a page. */
  params?: StateVariable[];
  /** Marks a component seen as a page. Never stored on a page. */
  component?: true;
  /** Page level action blocks (on a component seen as a page, its Component level blocks). */
  actionBlocks?: ActionBlock[];
  /**
   * Show on Nav Bar: the page is a tab of the app's navigation bar. Tab pages share one shell that keeps each tab's state;
   * navigating to a tab switches to it instead of pushing a new route.
   */
  navBar?: NavBarItem;
  /** While nobody is signed in, the app shows its sign-in page here instead. */
  requiresSignIn?: true;
};
/** The app's theme modes, like MaterialApp.themeMode. */
export const themeModes = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof themeModes)[number];
/** One file of a project font: a TTF or OTF under fonts/ with its weight and style, declared in pubspec.yaml. */
export type FontFile = { asset: string; weight: number; italic?: true };
/** A font bundled with the project, with the licence file it is distributed under. */
export type ProjectFont = { family: string; files: FontFile[]; license?: string };
/**
 * The app theme. `seedColor` generates the Material color scheme; `mode` picks light, dark or the device setting;
 * `fontFamily` is the app's default font, a bundled project font or one the platform has.
 */
/**
 * A named app color with a value for light and one for dark mode, like the reference's theme colors. A widget color
 * set to `theme.<name>` follows the app's theme mode.
 */
export type ThemeColor = { name: string; light: string; dark: string };
export type AppTheme = { seedColor?: string; mode?: ThemeMode; fontFamily?: string; fonts?: ProjectFont[]; colors?: ThemeColor[] };
export const MAX_THEME_COLORS = 40;
export const themeColorNamePattern = /^[a-z][A-Za-z0-9]{0,39}$/;
/** Names the generated AppColors class already uses. */
const reservedThemeColorNames = new Set(['light', 'dark', 'of', 'copyWith', 'lerp', 'type', 'hashCode', 'runtimeType', 'toString', 'noSuchMethod']);
/** The theme color a color value refers to (`theme.<name>`), if it does. */
export function themeColorName(value: string): string | undefined {
  const match = /^theme\.([a-z][A-Za-z0-9]{0,39})$/.exec(value);
  return match?.[1];
}
/** A color value for a theme color. */
export const themeColorRef = (name: string) => `theme.${name}`;
/**
 * A color value as #RRGGBB(AA): a theme color resolves to its value in the mode the theme starts in (dark for the
 * dark mode, light otherwise, as the editor has no device setting); anything else is returned as it is.
 */
export function resolveColor(theme: AppTheme | undefined, value: string, mode: 'light' | 'dark' = theme?.mode === 'dark' ? 'dark' : 'light'): string {
  const name = themeColorName(value);
  if (name === undefined) return value;
  const entry = theme?.colors?.find((color) => color.name === name);
  return entry ? entry[mode] : '#00000000';
}
export const MAX_PROJECT_FONTS = 20;
export const MAX_FONT_FILES = 18;
export const fontFamilyPattern = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
export const fontAssetPattern = /^fonts\/[a-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,96}\.(?:ttf|otf)$/;
/** The theme's default, or an empty theme without fields left out. */
export const defaultSeedColor = '#3F51B5';
/** Why a theme is invalid, if it is. */
export function themeProblem(theme: AppTheme): string | undefined {
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return 'The theme is invalid.';
  const extra = Object.keys(theme).find((key) => !['seedColor', 'mode', 'fontFamily', 'fonts', 'colors'].includes(key));
  if (extra) return `The theme has an unknown setting ${extra}.`;
  if (theme.seedColor !== undefined && !/^#[0-9a-fA-F]{6}$/.test(theme.seedColor)) return 'The theme seed color must be #RRGGBB.';
  if (theme.mode !== undefined && !themeModes.includes(theme.mode)) return 'The theme mode must be light, dark or system.';
  if (theme.fontFamily !== undefined && !fontFamilyPattern.test(theme.fontFamily)) return 'A font family has 1–64 letters, numbers, spaces, _ or -.';
  if (theme.colors !== undefined) {
    if (!Array.isArray(theme.colors) || !theme.colors.length || theme.colors.length > MAX_THEME_COLORS) return `A theme has 1–${MAX_THEME_COLORS} colors; leave the list out when it has none.`;
    const names = new Set<string>();
    for (const entry of theme.colors) {
      if (!entry || typeof entry.name !== 'string' || !themeColorNamePattern.test(entry.name) || reservedThemeColorNames.has(entry.name)) return 'A theme color name starts with a lowercase letter and uses letters and digits, up to 40 characters, such as primaryText.';
      if (names.has(entry.name)) return `The theme color ${entry.name} is listed twice.`;
      names.add(entry.name);
      if (Object.keys(entry).some((key) => !['name', 'light', 'dark'].includes(key))) return `The theme color ${entry.name} has an unknown setting.`;
      if (typeof entry.light !== 'string' || !colorPattern.test(entry.light) || typeof entry.dark !== 'string' || !colorPattern.test(entry.dark)) return `The theme color ${entry.name} needs a light and a dark value, each #RRGGBB or #RRGGBBAA.`;
    }
  }
  if (theme.fonts !== undefined) {
    if (!Array.isArray(theme.fonts) || !theme.fonts.length || theme.fonts.length > MAX_PROJECT_FONTS) return `A project has 1–${MAX_PROJECT_FONTS} fonts; leave the list out when it has none.`;
    const families = new Set<string>();
    const assets = new Set<string>();
    for (const font of theme.fonts) {
      if (!font || typeof font.family !== 'string' || !fontFamilyPattern.test(font.family)) return 'A font family has 1–64 letters, numbers, spaces, _ or -.';
      if (families.has(font.family.toLowerCase())) return `The font ${font.family} is listed twice.`;
      families.add(font.family.toLowerCase());
      if (font.license !== undefined && (typeof font.license !== 'string' || !/^fonts\/[a-z0-9_-]{1,64}\/(?!\.)[A-Za-z0-9_.-]{1,96}$/.test(font.license))) return `The licence file of ${font.family} must be under fonts/.`;
      if (!Array.isArray(font.files) || !font.files.length || font.files.length > MAX_FONT_FILES) return `${font.family} needs 1–${MAX_FONT_FILES} font files.`;
      const faces = new Set<string>();
      for (const file of font.files) {
        if (!file || typeof file.asset !== 'string' || !fontAssetPattern.test(file.asset)) return `A font file of ${font.family} must be a .ttf or .otf under fonts/.`;
        if (assets.has(file.asset)) return `The font file ${file.asset} is listed twice.`;
        assets.add(file.asset);
        if (!Number.isInteger(file.weight) || file.weight < 100 || file.weight > 900 || file.weight % 100) return 'A font weight is 100, 200, … or 900.';
        if (file.italic !== undefined && file.italic !== true) return 'A font file is italic or left as upright.';
        const face = `${file.weight}${file.italic ? 'i' : ''}`;
        if (faces.has(face)) return `${font.family} has two files for weight ${file.weight}${file.italic ? ' italic' : ''}.`;
        faces.add(face);
      }
    }
  }
  return undefined;
}
/** A tab of the navigation bar: its label and Material icon. */
export type NavBarItem = { label: string; icon: string };
/**
 * How the navigation bar is drawn: `material` shows a Material 3 NavigationBar under the tab pages; `custom` shows none,
 * because each tab page draws its own bar (as designs imported from Design Studio do) and its items navigate to the tabs.
 */
export const navBarStyles = ['material', 'custom'] as const;
export type NavBarStyle = (typeof navBarStyles)[number];
/** The tab pages in navigation bar order (page order); the shell is generated only with two or more. */
export const navBarPages = (document: BuilderDocument): Page[] => document.pages.filter((page) => page.navBar);
/** A reusable widget tree with typed parameters and its own state, placed on pages through ComponentInstance widgets. */
export type LibraryReference = { libraryId: string; version: string; componentId: string };
export type LibraryDependency = { id: string; name: string; version: string };
export type Component = { id: string; name: string; rootId: string; library?: LibraryReference; params?: StateVariable[]; state?: StateVariable[]; callbacks?: ComponentCallback[]; slots?: string[];
  /** Widget builders: each instance chooses a component, built with the values the component's placeholders pass. */
  builders?: ComponentCallback[];
  /** Component level action blocks. */
  actionBlocks?: ActionBlock[] };
/** A component in the shape editors, checks and the generator use for pages: route is empty and `component` is set. */
export const asPage = (component: Component): Page => ({
  id: component.id, name: component.name, route: '', rootId: component.rootId, state: component.state, params: component.params ?? [], component: true,
  actionBlocks: component.actionBlocks,
});
/** What a design layer becomes when it is converted: the widget the user chose instead of the shape as drawn. */
export const designRoles = ['button', 'textField', 'switch', 'checkbox', 'lineChart', 'divider', 'omit'] as const;
export type DesignRole = (typeof designRoles)[number];
const MAX_DESIGN_MAPPINGS = 5000;

export type BuilderDocument = {
  version: number;
  revision: number;
  appName: string;
  /** The state-management adapter used by generated Flutter code; omitted means Flutter Native. */
  stateManagement?: StateManagement;
  startPageId: string;
  pages: Page[];
  widgets: Record<string, Widget>;
  /** App-wide state shared by every page. */
  appState?: StateVariable[];
  /** Custom types that state variables can have: enums, and records with named, typed fields. */
  enums?: EnumDef[];
  dataTypes?: DataTypeDef[];
  /** Tests recorded on the canvas, generated into test/vibeforge. */
  tests?: AppTest[];
  /** The app's environments, the values each one has, and the one the app is generated with. */
  environments?: Environment[];
  environmentVariables?: EnvironmentVariable[];
  activeEnvironment?: string;
  /** API groups and calls that actions can run. */
  api?: ApiDefinitions;
  /** Supabase, Firebase, the local database, the private API server and the sign-in page. */
  backend?: BackendSettings;
  /** Reusable components. */
  components?: Component[];
  /** Version-pinned local library dependencies used by imported components. */
  libraries?: LibraryDependency[];
  /** Theme breakpoints, the screen widths where Tablet, Tablet landscape and Desktop start; left out for the defaults. */
  breakpoints?: Breakpoints;
  /** App theme: seed color, light/dark mode, app font and the font files bundled with the project; left out for the defaults. */
  theme?: AppTheme;
  /** Secure Persisted Fields: persisted app state is kept in platform secure storage instead of plain preferences. */
  securePersisted?: true;
  /** App level action blocks, which any page or component can run. */
  actionBlocks?: ActionBlock[];
  /** Navigation bar style; left out for `material`. */
  navBarStyle?: NavBarStyle;
  /** The app's languages, the one its texts are written in first; left out for a single language. */
  languages?: string[];
  /** Accepted widget choices for design layers, by design and layer ID, offered again when the design is converted again. */
  designMappings?: Record<string, Record<string, DesignRole>>;
  /** Widgets written by hand in the project's own Dart files, which pages place through CustomWidget widgets. */
  customWidgets?: CustomWidgetDef[];
  /** Functions written by hand in the project's own Dart files, which actions run through Run custom code action. */
  customActions?: CustomActionDef[];
  /** Custom code functions: synchronous Dart functions in developer-owned files whose results are values. */
  customFunctions?: CustomFunctionDef[];
};
/**
 * A developer-owned action: a top-level Dart function `Future<T> name(BuildContext context, {params})` in `lib/<file>`,
 * where T is `returns` or void. The Builder imports and awaits it, and never writes over the file.
 */
export type CustomActionDef = { id: string; name: string; file: string; params?: StateVariable[]; returns?: VarType };
/** A custom function always returns a value, and takes no BuildContext: it computes from its parameters. */
export type CustomFunctionDef = { id: string; name: string; file: string; params?: StateVariable[]; returns: VarType };
/**
 * A developer-owned widget: a Dart class `name` in `lib/<file>`, which the Builder imports but never writes over.
 * Its constructor takes the named parameters `params`; a placement's width and height size it from outside with a SizedBox.
 */
export type CustomWidgetDef = { id: string; name: string; file: string; params?: StateVariable[] };
/** A project file under lib/ for custom code, outside the generated lib/vibeforge folder. */
export const customFilePattern = /^(?!vibeforge\/)[a-z0-9_]{1,64}(?:\/[a-z0-9_]{1,64}){0,4}\.dart$/;
const dartKeywords = new Set(['abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'do', 'dynamic', 'else', 'enum', 'export', 'extends', 'false', 'final', 'finally', 'for', 'function', 'if', 'import', 'in', 'is', 'late', 'library', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'var', 'void', 'while', 'with', 'yield', 'context', 'main', 'print', 'setState', 'build']);
const dartReserved = new Set(['Widget', 'State', 'Text', 'Container', 'Row', 'Column', 'Icon', 'Image', 'Scaffold', 'Colors', 'Icons', 'Theme', 'Navigator', 'MaterialApp', 'VibeForgeApp', 'NavBarShell', 'AppState', 'ActionBlocks']);
/** The reference's responsive screen sizes, from narrowest to widest. */
export const screenSizes = ['mobile', 'tablet', 'tabletLandscape', 'desktop'] as const;
export type ScreenSize = (typeof screenSizes)[number];
export const screenSizeLabels: Record<ScreenSize, string> = { mobile: 'Mobile', tablet: 'Tablet', tabletLandscape: 'Tablet (landscape)', desktop: 'Desktop' };
/** Mobile is narrower than small, Tablet than medium, Tablet landscape than large; Desktop is the rest. */
export type Breakpoints = { small: number; medium: number; large: number };
export const defaultBreakpoints: Breakpoints = { small: 600, medium: 900, large: 1200 };
export const breakpointsOf = (document: BuilderDocument): Breakpoints => document.breakpoints ?? defaultBreakpoints;
/** A responsive value for each screen size wider than Mobile; a size left out uses the next narrower one. */
export type ResponsiveValues = Partial<Record<Exclude<ScreenSize, 'mobile'>, number>>;
/** The reference's Responsive Value labels: Mobile, Tablet, Desktop and Wide, on the same breakpoint bands. */
export const responsiveLabels: Record<ScreenSize, string> = { mobile: 'Mobile', tablet: 'Tablet', tabletLandscape: 'Desktop', desktop: 'Wide' };
/** Number properties that can take a responsive value, by widget type: sizes, padding, font size and spacing. */
export const responsiveProps: Record<string, readonly string[]> = {
  Container: ['width', 'height', 'padding'], SizedBox: ['width', 'height'], Padding: ['padding'], Text: ['fontSize'], Icon: ['size'], Column: ['spacing'], Row: ['spacing'],
};
/** One case of a conditional value: while the condition holds, the property takes this value (null clears a nullable one). */
export type ConditionalCase = { condition: Condition; value: PropValue };
export const MAX_CONDITIONAL_CASES = 10;
/** Properties that can take a conditional value, by widget type: fills, borders, text, icon colors and chart series. */
export const conditionalProps: Record<string, readonly string[]> = {
  Container: ['color', 'borderColor', 'borderWidth'], Text: ['text', 'color'], Icon: ['color'], LineChart: ['values', 'lineColor', 'areaColor'],
};
/** The value a widget property has at a screen size. */
export function responsiveValueAt(widget: Widget, prop: string, size: ScreenSize, base: PropValue): PropValue {
  const values = widget.responsive?.[prop];
  if (!values || size === 'mobile') return base;
  const order = ['tablet', 'tabletLandscape', 'desktop'] as const;
  for (let index = order.indexOf(size); index >= 0; index -= 1) {
    const value = values[order[index]];
    if (value !== undefined) return value;
  }
  return base;
}
/** The screen size a width falls in. */
export function screenSizeAt(breakpoints: Breakpoints, width: number): ScreenSize {
  return width < breakpoints.small ? 'mobile' : width < breakpoints.medium ? 'tablet' : width < breakpoints.large ? 'tabletLandscape' : 'desktop';
}

export class BuilderError extends Error {}

/** Whether a widget needs its parent to bound its width: it has excluded parents and no width of its own set. */
export function needsBoundedWidth(def: WidgetDef, props: Record<string, PropValue>): boolean {
  if (!def.excludedParents?.length) return false;
  return !(def.ownWidth && typeof props[def.ownWidth] === 'number');
}
/** Default width a widget with its own width gets when it is placed in a parent that needs it, such as a chart in a Row. */
export const PLACED_OWN_WIDTH = 120;
/**
 * Props a new widget of `type` takes when it is added to `parentId`: a widget that can size its own width gets one
 * in a Row, so it can be placed there at all (a sparkline beside text); otherwise `props` unchanged.
 */
export function placementProps(document: BuilderDocument, type: string, parentId: string, props?: Record<string, PropValue>): Record<string, PropValue> | undefined {
  const def = widgetDef(type);
  const parent = document.widgets[parentId]?.type;
  if (!def?.ownWidth || !parent || !def.excludedParents?.includes(parent) || typeof props?.[def.ownWidth] === 'number') return props;
  return { ...props, [def.ownWidth]: PLACED_OWN_WIDTH };
}
const fail = (message: string): never => { throw new BuilderError(message); };

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const routePattern = /^\/(?:[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*)?$/;
const colorPattern = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const componentNamePattern = /^[A-Z][A-Za-z0-9]{0,63}$/;
/** Component names whose generated `<Name>Widget` class would clash with a Flutter framework class or the generated app. */
function checkSemantics(value: WidgetSemantics, fail: (message: string) => never) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).some((key) => !['label', 'hint', 'header', 'exclude'].includes(key))) fail('The accessibility settings are invalid.');
  for (const key of ['label', 'hint'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 500)) fail(`An accessibility ${key} is 1 to 500 characters.`);
  }
  if ((value.header !== undefined && value.header !== true) || (value.exclude !== undefined && value.exclude !== true)) fail('The accessibility settings are invalid.');
}
function checkAnimation(value: WidgetAnimation, fail: (message: string) => never) {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join() !== 'curve,delay,duration,effect,repeat,trigger') fail('The animation is invalid.');
  if (!effects.includes(value.effect) || !effectCurves.includes(value.curve) || !['load', 'action'].includes(value.trigger) || typeof value.repeat !== 'boolean') fail('The animation is invalid.');
  if (!Number.isSafeInteger(value.duration) || value.duration < 1 || value.duration > 60_000) fail('An animation lasts 1 to 60000 ms.');
  if (!Number.isSafeInteger(value.delay) || value.delay < 0 || value.delay > 60_000) fail('An animation delay is 0 to 60000 ms.');
}

const reservedComponentNames = new Set([
  'Stateless', 'Stateful', 'Inherited', 'Proxy', 'ParentData', 'RenderObject', 'LeafRenderObject', 'SingleChildRenderObject', 'MultiChildRenderObject',
  'Error', 'PreferredSize', 'Animated', 'ImplicitlyAnimated', 'Slotted', 'SlottedMultiChildRenderObject', 'InheritedModel', 'InheritedNotifier',
  'InheritedTheme', 'Ticker', 'Restoration', 'Raw', 'Placeholder', 'Unique', 'Lookup', 'Scrollable', 'Overlay', 'Selection', 'Sliver', 'TwoDimensionalScrollView',
  'VibeForgeApp', 'AppState', 'ApiCallResponse', 'AuthSession', 'AuthGate', 'LocalDatabase',
]);

/** Why a component cannot serve as a widget builder: it must take every value the builder passes, by name and type. */
export function builderMismatch(builder: ComponentCallback, component: Component): string | undefined {
  for (const param of builder.params ?? []) {
    const match = component.params?.find((candidate) => candidate.name === param.name);
    if (match?.type !== param.type) return `${component.name} cannot be the widget builder ${builder.name}: it needs a ${param.type} parameter named ${param.name}.`;
  }
  return undefined;
}

/** The component an instance places, or undefined. */
export const componentOf = (document: BuilderDocument, widget: Widget | undefined) =>
  widget?.type === 'ComponentInstance' ? document.components?.find((candidate) => candidate.id === widget.props.component) : undefined;

/** The page or component (as a page) whose tree holds a widget. */
export function ownerOf(document: BuilderDocument, id: string): Page | undefined {
  const page = pageOf(document, id);
  if (page) return page;
  let current: string | undefined = id;
  while (current) {
    const component = document.components?.find((candidate) => candidate.rootId === current);
    if (component) return asPage(component);
    current = parentOf(document, current);
  }
  return undefined;
}

/** A page by ID, or a component by ID seen as a page. */
export function findOwner(document: BuilderDocument, id: string): Page | undefined {
  const page = document.pages.find((candidate) => candidate.id === id);
  if (page) return page;
  const component = document.components?.find((candidate) => candidate.id === id);
  return component && asPage(component);
}

export function propsFor(type: string, given: Record<string, PropValue> = {}): Record<string, PropValue> {
  const def = widgetDef(type) ?? fail(`Unknown widget type ${type}.`);
  return Object.fromEntries(def.props.map((prop) => [prop.name, prop.name in given ? given[prop.name] : prop.default]));
}

/** Is a conditional property currently active? `'*'` means "any non-null value". */
export function propActive(prop: PropDef, props: Record<string, PropValue>, conditional?: Widget['conditional']): boolean {
  if (!prop.when) return true;
  // A conditional value of the controlling property makes this one active whenever one of its cases does.
  const when = prop.when;
  if (conditional?.[when.name]?.some((entry) => propActive(prop, { ...props, [when.name]: entry.value }))) return true;
  const value = props[prop.when.name];
  if (prop.when.values) return prop.when.values.includes(value);
  return prop.when.value === '*' ? value !== null && value !== '' : value === prop.when.value;
}

function checkProp(prop: PropDef, value: PropValue, document: BuilderDocument) {
  const { pages } = document;
  if (value === null) {
    if (!prop.nullable) fail(`${prop.label} is required.`);
    return;
  }
  switch (prop.type) {
    case 'string': case 'text':
      if (typeof value !== 'string' || value.length > (prop.type === 'text' ? 65_536 : 2048)) fail(`${prop.label} must be text.`);
      if (prop.name === 'url' && value && !/^https?:\/\//.test(value as string)) fail('Image URL must start with http:// or https://.');
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${prop.label} must be a number.`);
      if ((prop.min !== undefined && (value as number) < prop.min) || (prop.max !== undefined && (value as number) > prop.max)) fail(`${prop.label} must be between ${prop.min} and ${prop.max}.`);
      if (prop.integer && !Number.isInteger(value)) fail(`${prop.label} must be a whole number.`);
      break;
    case 'color': {
      const token = typeof value === 'string' ? themeColorName(value) : undefined;
      if (token !== undefined) {
        if (!document.theme?.colors?.some((entry) => entry.name === token)) fail(`${prop.label} uses the theme color ${token}, which the theme does not define.`);
        break;
      }
      if (typeof value !== 'string' || !colorPattern.test(value)) fail(`${prop.label} must be #RRGGBB, #RRGGBBAA or a theme color.`);
      break;
    }
    case 'enum':
      if (typeof value !== 'string' || !prop.options?.includes(value)) fail(`${prop.label} must be one of ${prop.options?.join(', ')}.`);
      break;
    case 'boolean':
      if (typeof value !== 'boolean') fail(`${prop.label} must be true or false.`);
      break;
    case 'route':
      if (typeof value !== 'string' || !pages.some((page) => page.id === value)) fail(`${prop.label} must name an existing page.`);
      break;
    case 'slot':
      if (typeof value !== 'string' || value.length > 64) fail(`${prop.label} must be a child widget name.`);
      break;
    case 'component':
      if (typeof value !== 'string' || !document.components?.some((component) => component.id === value)) fail('A component instance places a component that does not exist.');
      break;
    case 'customWidget':
      if (typeof value !== 'string' || !document.customWidgets?.some((custom) => custom.id === value)) fail('A custom widget places a definition that does not exist.');
      break;
  }
}

/** Does a text field set any validation rule? */
export const hasValidation = (props: Record<string, PropValue>) => props.required === true || props.minLength !== null || props.maxLength !== null || props.validator !== null;

export function validate(document: BuilderDocument): BuilderDocument {
  if (document.version !== BUILDER_VERSION) fail('Unsupported Builder document version. The original file was preserved.');
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) fail('Invalid document revision.');
  if (typeof document.appName !== 'string' || !document.appName.trim() || document.appName.length > 128) fail('The app needs a name of 1–128 characters.');
  if (document.stateManagement !== undefined && !(stateManagements as readonly string[]).includes(document.stateManagement)) fail('The state-management strategy is invalid.');
  if (!Array.isArray(document.pages) || !document.pages.length || document.pages.length > MAX_PAGES) fail(`An app needs 1–${MAX_PAGES} pages.`);
  const ids = Object.keys(document.widgets);
  if (ids.length > MAX_WIDGETS) fail(`An app can hold at most ${MAX_WIDGETS} widgets.`);
  const routes = new Set<string>();
  const pageIds = new Set<string>();
  const seen = new Set<string>();
  checkTypes(document, fail);
  checkVariables(document.appState, 'App state', fail, false, true, document);
  checkEnvironments(document, fail);
  checkTests(document.tests, fail);
  checkApi(document.api, fail, document.backend, authProvider(document), document, document);
  checkBackend(document.backend, document.pages, fail);
  if (document.breakpoints !== undefined) {
    const value = document.breakpoints;
    if (!value || typeof value !== 'object' || Object.keys(value).sort().join() !== 'large,medium,small') fail('The breakpoints are invalid.');
    const widths = [value.small, value.medium, value.large];
    if (!widths.every((width) => Number.isSafeInteger(width) && width >= 1 && width <= 10_000)) fail('Breakpoints are whole widths from 1 to 10000.');
    if (!(value.small < value.medium && value.medium < value.large)) fail('Breakpoints must grow: small below medium below large.');
  }
  if (document.securePersisted !== undefined && document.securePersisted !== true) fail('The secure persisted fields setting is invalid.');
  if (document.theme !== undefined) {
    const problem = themeProblem(document.theme);
    if (problem) fail(problem);
    if (!Object.keys(document.theme).length) fail('An empty theme must be left out.');
  }
  if (document.languages !== undefined) {
    const problem = languagesProblem(document.languages);
    if (problem) fail(problem);
  }
  if (document.designMappings !== undefined) {
    const designs = Object.entries(document.designMappings);
    const entries = designs.flatMap(([, roles]) => Object.entries(roles));
    if (!designs.length || designs.some(([, roles]) => !Object.keys(roles).length)) fail('Empty design layer choices must be left out.');
    if (entries.length > MAX_DESIGN_MAPPINGS) fail(`An app remembers at most ${MAX_DESIGN_MAPPINGS} design layer choices.`);
    if (designs.some(([id]) => !id || id.length > 128) || !entries.every(([id, role]) => id && id.length <= 256 && (designRoles as readonly string[]).includes(role))) fail('A design layer choice is invalid.');
  }
  if (document.libraries !== undefined) {
    if (!Array.isArray(document.libraries) || !document.libraries.length || document.libraries.length > 200) fail('Libraries must contain 1–200 dependencies; leave the list out when it has none.');
    const libraryIds = new Set<string>();
    for (const library of document.libraries) {
      if (!library || typeof library !== 'object' || Object.keys(library).some((key) => !['id', 'name', 'version'].includes(key))) fail('A library dependency is invalid.');
      if (!idPattern.test(library.id) || libraryIds.has(library.id)) fail('Library IDs must be unique and use letters, numbers, - or _.');
      if (typeof library.name !== 'string' || !library.name.trim() || library.name.length > 128) fail('Library names must have 1–128 characters.');
      if (typeof library.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(library.version)) fail('Library versions must use semantic versioning.');
      libraryIds.add(library.id);
    }
  }
  for (const page of document.pages) {
    const state = checkVariables(page.state, `Page ${page.name}`, fail, false, false, document);
    if (page.component !== undefined) fail('A page cannot be marked as a component.');
    const params = checkVariables(page.params, `Page ${page.name} parameters`, fail, true, false, document);
    if (page.params && !params.length) fail('An empty parameter list must be left out.');
    const clash = params.find((param) => state.some((variable) => variable.name === param.name));
    if (clash) fail(`${page.name} has a parameter and a state variable named ${clash.name}. Rename one of them.`);
    if (!idPattern.test(page.id) || pageIds.has(page.id)) fail('Page IDs must be unique and use letters, numbers, - or _.');
    pageIds.add(page.id);
    if (typeof page.name !== 'string' || !page.name.trim() || page.name.length > 128) fail('Page names must have 1–128 characters.');
    if (!routePattern.test(page.route)) fail(`Route ${page.route} must start with / and use lowercase letters, numbers, - or _.`);
    if (routes.has(page.route)) fail(`Route ${page.route} is used by more than one page.`);
    routes.add(page.route);
    const root = document.widgets[page.rootId];
    if (root?.type !== 'Scaffold') fail('Every page root must be a Page widget.');
  }
  const components = document.components ?? [];
  if (!Array.isArray(components) || components.length > MAX_COMPONENTS) fail(`An app can hold at most ${MAX_COMPONENTS} components.`);
  if (document.components && !components.length) fail('An empty component list must be left out.');
  const componentNames = new Set<string>();
  for (const component of components) {
    if (!component || typeof component !== 'object' || Object.keys(component).some((key) => !['id', 'name', 'rootId', 'library', 'params', 'state', 'callbacks', 'slots', 'builders', 'actionBlocks'].includes(key))) fail('A component is invalid.');
    if (!idPattern.test(component.id) || pageIds.has(component.id)) fail('Page and component IDs must be unique and use letters, numbers, - or _.');
    pageIds.add(component.id);
    if (typeof component.name !== 'string' || !componentNamePattern.test(component.name)) fail(`Component names start with a capital letter and use only letters and digits (${String(component.name)}).`);
    if (reservedComponentNames.has(component.name)) fail(`${component.name} would clash with a Flutter class. Choose another component name.`);
    if (componentNames.has(component.name)) fail(`There is already a component named ${component.name}.`);
    componentNames.add(component.name);
    if (component.library !== undefined) {
      const ref = component.library;
      if (!ref || typeof ref !== 'object' || Object.keys(ref).some((key) => !['libraryId', 'version', 'componentId'].includes(key)) || !idPattern.test(ref.libraryId) || !idPattern.test(ref.componentId) || typeof ref.version !== 'string') fail(`Library reference for ${component.name} is invalid.`);
      const dependency = document.libraries?.find((library) => library.id === ref.libraryId) ?? fail(`${component.name} references a library that is not installed.`);
      if (dependency.version !== ref.version) fail(`${component.name} references library ${dependency.name} at ${ref.version}, but ${dependency.version} is installed.`);
    }
    const params = checkVariables(component.params, `Component ${component.name} parameters`, fail, false, false, document);
    const state = checkVariables(component.state, `Component ${component.name} state`, fail, false, false, document);
    const clash = params.find((param) => state.some((variable) => variable.name === param.name));
    if (clash) fail(`${component.name} has a parameter and a state variable named ${clash.name}. Rename one of them.`);
    const slots = checkSlots(component.slots, `Component ${component.name}`, new Set([...params, ...state].map((variable) => variable.name)), fail);
    const callbacks = checkCallbacks(component.callbacks, `Component ${component.name}`, new Set([...params, ...state].map((variable) => variable.name).concat(slots)), fail, 'Callback', document);
    checkCallbacks(component.builders, `Component ${component.name}`, new Set([...params, ...state].map((variable) => variable.name).concat(slots, callbacks.map((entry) => entry.name))), fail, 'Widget builder', document);
    const root = document.widgets[component.rootId] ?? fail(`Component ${component.name} has no root widget.`);
    const def = widgetDef(root.type);
    if (!def || def.type === 'Scaffold' || def.type === 'ComponentInstance') fail(`Component ${component.name} must start with a layout or content widget.`);
    if (def!.parents) fail(`${def!.label} must stay directly inside ${parentLabels(def!.parents)}, so it cannot be the root of component ${component.name}. Use its child instead.`);
  }
  // Which components each page or component places, for cycle detection.
  const places = new Map<string, Set<string>>();
  const blockIds = new Set<string>();
  const heroTags = new Map<string, Set<string>>();
  for (const page of [...document.pages, ...components.map(asPage)]) {
    const placed = new Set<string>();
    places.set(page.id, placed);
    const own = page.component ? components.find((candidate) => candidate.id === page.id) : undefined;
    const placeholders = new Set<string>();
    const stack: [string, string | null, number, boolean, string[]][] = [[page.rootId, null, 1, false, []]];
    // Logic is checked once the page's widgets are known, because actions may read any input on the page.
    const onPage: [Widget, WidgetDef, string[]][] = [];
    while (stack.length) {
      const [id, parentType, depth, inForm, items] = stack.pop()!;
      if (depth > 256) fail('The widget tree is nested too deeply.');
      if (!idPattern.test(id)) fail('Widget IDs must use letters, numbers, - or _.');
      if (seen.has(id)) fail('A widget has more than one parent or forms a cycle.');
      seen.add(id);
      const widget = document.widgets[id] ?? fail('A widget references a missing child.');
      const def = widgetDef(widget.type) ?? fail(`Unknown widget type ${widget.type}.`);
      if (def.parents && parentType !== null && !def.parents.includes(parentType)) fail(`${def.label} must be placed directly inside ${parentLabels(def.parents)}.`);
      if (needsBoundedWidth(def, widget.props) && parentType !== null && def.excludedParents!.includes(parentType)) fail(`${def.label} needs a bounded width. Wrap it in Expanded or Flexible inside a ${parentType}.`);
      if (def.type === 'Scaffold' && parentType !== null) fail('A Page widget can only be a page root.');
      const limit = def.children === 'none' ? 0 : def.children === 'one' ? 1 : 10_000;
      if (!Array.isArray(widget.children) || widget.children.length > limit) fail(`${def.label} ${limit === 0 ? 'cannot contain widgets' : 'can contain only one widget'}.`);
      if (def.slots) {
        const types = widget.children.map((child) => document.widgets[child]?.type);
        if (types.length !== def.slots.length || types.some((type, index) => type !== def.slots![index])) {
          fail(`${def.label} keeps exactly ${def.slots.map((type) => widgetDef(type)!.label).join(', ')}, in that order. Change what is inside them instead.`);
        }
      }
      const known = new Set(def.props.map((prop) => prop.name));
      for (const name of Object.keys(widget.props)) if (!known.has(name)) fail(`${def.label} has no property ${name}.`);
      for (const prop of def.props) checkProp(prop, prop.name in widget.props ? widget.props[prop.name] : prop.default, document);
      onPage.push([widget, def, items]);
      const placedComponent = componentOf(document, widget);
      if (widget.type === 'Scaffold') {
        const types = widget.children.map((child) => document.widgets[child]?.type);
        if (types.filter((type) => !isPart(type)).length > 1) fail('A page has one body widget. Wrap its widgets in a Column or another layout.');
        const twice = scaffoldParts.find((part) => part !== 'AppBarAction' && types.filter((type) => type === part).length > 1);
        if (twice) fail(`A page can have only one ${widgetDef(twice)!.label.toLowerCase()}.`);
        const actions = types.filter((type) => type === 'AppBarAction').length;
        if (actions > MAX_APP_BAR_ACTIONS) fail(`A page can have at most ${MAX_APP_BAR_ACTIONS} app bar actions.`);
        if (actions && widget.props.showAppBar === false) fail('App bar actions need Show app bar turned on.');
      }
      if (widget.type === 'Button' && widget.props.action === 'navigate') {
        const required = document.pages.find((candidate) => candidate.id === widget.props.route)?.params?.find((param) => param.required);
        if (required) fail(`The On tap setting cannot pass page parameters. Add a Navigate action to the On tap list to pass ${required.name}.`);
      }
      if (widget.type === 'ChildSlot') {
        const slot = String(widget.props.slot);
        if (!own) fail('A child widget placeholder can only be inside a component.');
        if (!own!.slots?.includes(slot)) fail(`${own!.name} has no child widget named ${slot}.`);
        if (placeholders.has(slot)) fail(`Child widget ${slot} is placed more than once in ${own!.name}. An instance supplies one widget for it.`);
        placeholders.add(slot);
      }
      if (widget.type === 'BuilderSlot') {
        if (!own) fail('A widget builder placeholder can only be inside a component.');
        const builder = own!.builders?.find((entry) => entry.name === widget.props.builder) ?? fail(`${own!.name} has no widget builder named ${String(widget.props.builder)}.`);
        const preview = components.find((entry) => entry.id === widget.props.preview);
        if (preview) {
          const problem = builderMismatch(builder, preview);
          if (problem) fail(problem);
          placed.add(preview.id);
        }
      } else if (widget.args !== undefined && !placedComponent && widget.type !== 'CustomWidget') fail(`${def.label} takes no component values.`);
      if (widget.builders !== undefined) {
        if (!placedComponent || !widget.builders || typeof widget.builders !== 'object' || Array.isArray(widget.builders)) fail(`${def.label} takes no widget builders.`);
        for (const [name, chosenId] of Object.entries(widget.builders!)) {
          const builder = placedComponent!.builders?.find((entry) => entry.name === name) ?? fail(`${placedComponent!.name} has no widget builder named ${name}.`);
          const chosen = components.find((entry) => entry.id === chosenId) ?? fail(`The component chosen for ${name} does not exist.`);
          const problem = builderMismatch(builder, chosen);
          if (problem) fail(problem);
          placed.add(chosen.id);
        }
      }
      if (placedComponent) {
        placed.add(placedComponent.id);
        // The children are exactly one SlotFill per child widget of the component.
        const slots = placedComponent.slots ?? [];
        const filled = widget.children.map((child) => document.widgets[child]);
        if (filled.some((child) => child?.type !== 'SlotFill') || filled.length !== slots.length || slots.some((slot) => filled.filter((child) => child.props.slot === slot).length !== 1)) {
          fail(`An instance of ${placedComponent.name} holds exactly one content widget for each of its child widgets.`);
        }
        const rootDef = widgetDef(document.widgets[placedComponent.rootId]?.type);
        if (rootDef && needsBoundedWidth(rootDef, document.widgets[placedComponent.rootId].props) && parentType !== null && rootDef.excludedParents!.includes(parentType)) fail(`${placedComponent.name} starts with a ${rootDef.label}, which needs a bounded width. Wrap the component in Expanded or Flexible inside a ${parentType}.`);
      } else if (widget.type === 'ComponentInstance' && widget.children.length) fail('A missing component holds no content.');
      if (widget.type === 'Tooltip' && widget.props.tooltipType === 'component') {
        const tooltipComponent = components.find((component) => component.id === widget.props.component) ?? fail('A component tooltip places a component that does not exist.');
        placed.add(tooltipComponent.id);
      }
      if (items.length && statefulTypes.includes(widget.type)) fail(`${def.label} keeps its own value, so it cannot be inside a widget that repeats for a list yet. Move it out of the repeated child.`);
      if (widget.visibleWhen && def.type === 'Scaffold') fail('A page cannot be hidden by a condition.');
      if (widget.visibleWhen && def.parents) fail(`${def.label} must stay directly inside ${parentLabels(def.parents)}, so it cannot be hidden by a condition. Set the condition on its child.`);
      if (widget.name !== undefined && !(typeof widget.name === 'string' && widgetNamePattern.test(widget.name))) {
        fail('A widget name starts with a letter and uses letters, digits and underscores, up to 64 characters.');
      }
      const wrapped = widget.semantics !== undefined ? 'accessibility settings' : widget.animation !== undefined ? 'an animation' : widget.heroTag !== undefined ? 'a hero tag' : undefined;
      if (wrapped && (def.type === 'Scaffold' || def.parents)) fail(`${def.label} cannot take ${wrapped}. Set it on the ${def.type === 'Scaffold' ? 'page body' : 'child'} instead.`);
      if (widget.semantics !== undefined) checkSemantics(widget.semantics, fail);
      if (widget.translations !== undefined) {
        const texts = Object.entries(widget.translations);
        if (!texts.length || texts.some(([, byLanguage]) => !Object.keys(byLanguage).length)) fail('Empty translations must be left out.');
        const bad = texts.find(([name]) => !translatableProps[widget.type]?.includes(name));
        if (bad) fail(`${def.label} has no text named ${bad[0]} to translate.`);
        if (!texts.every(([, byLanguage]) => Object.entries(byLanguage).every(([code, text]) => code in languageNames && typeof text === 'string' && text !== '' && text.length <= 10_000))) fail('A translation is a text of up to 10000 characters in an offered language.');
      }
      if (widget.animation !== undefined) checkAnimation(widget.animation, fail);
      if (widget.heroTag !== undefined) {
        const tag = widget.heroTag;
        if (typeof tag !== 'string' || !tag.trim() || tag.length > 100) fail('A hero tag is 1 to 100 characters.');
        if (own) fail('A hero tag cannot be inside a component, because its instances would share it. Set it on the instance.');
        if (items.length) fail('A hero tag cannot be in a repeated list, because every item would share it.');
        // Navigation bar tabs are built together in one route, so they share one set of tags.
        const scope = page.navBar ? 'nav' : page.id;
        const tags = heroTags.get(scope) ?? new Set<string>();
        if (tags.has(tag)) fail(`Hero tag ${tag} is used twice on ${page.navBar ? 'the navigation bar pages' : page.name}. Use one per page.`);
        heroTags.set(scope, tags.add(tag));
        if (subtree(document, id).some((inner) => inner !== id && document.widgets[inner]?.heroTag !== undefined)) fail('A widget with a hero tag cannot contain another one.');
      }
      if (widget.opacity !== undefined) {
        if (typeof widget.opacity !== 'number' || !Number.isFinite(widget.opacity) || widget.opacity < 0 || widget.opacity >= 1) fail('Opacity is a number from 0 to below 1; full opacity is left out.');
        if (def.type === 'Scaffold') fail('A page has no opacity. Set it on the page body.');
        if (def.parents) fail(`${def.label} must stay directly inside ${parentLabels(def.parents)}, so it cannot take an opacity. Set it on its child.`);
      }
      if (widget.hiddenOn !== undefined) {
        if (!Array.isArray(widget.hiddenOn) || !widget.hiddenOn.length || widget.hiddenOn.some((size) => !screenSizes.includes(size)) || new Set(widget.hiddenOn).size !== widget.hiddenOn.length) fail('Responsive visibility lists each hidden screen size once.');
        if (def.type === 'Scaffold') fail('A page cannot be hidden by screen size.');
        if (def.parents) fail(`${def.label} must stay directly inside ${parentLabels(def.parents)}, so it cannot be hidden by screen size. Set it on its child.`);
      }
      if (widget.responsive !== undefined) {
        if (!widget.responsive || typeof widget.responsive !== 'object' || Array.isArray(widget.responsive) || !Object.keys(widget.responsive).length) fail('Responsive values are invalid.');
        for (const [name, values] of Object.entries(widget.responsive)) {
          const prop = def.props.find((candidate) => candidate.name === name);
          if (!prop || !responsiveProps[def.type]?.includes(name)) fail(`${def.label} ${prop?.label ?? name} cannot take a responsive value.`);
          if (!values || typeof values !== 'object' || !Object.keys(values).length || Object.keys(values).some((size) => size === 'mobile' || !screenSizes.includes(size as ScreenSize))) fail(`The responsive values of ${prop!.label} are invalid.`);
          for (const value of Object.values(values)) {
            if (typeof value !== 'number' || !Number.isFinite(value) || (prop!.min !== undefined && value < prop!.min) || (prop!.max !== undefined && value > prop!.max)) fail(`${prop!.label} responsive values must be numbers from ${prop!.min ?? '−∞'} to ${prop!.max ?? '∞'}.`);
          }
          if (widget.props[name] === null || widget.props[name] === undefined) fail(`Give ${prop!.label} a Mobile value before making it responsive.`);
          if (widget.bindings?.[name]) fail(`${prop!.label} is bound to a variable, so it cannot also take responsive values.`);
          if (name === 'padding' && sideNames.some((side) => widget.props[`padding${side}`] !== null && widget.props[`padding${side}`] !== undefined)) fail('Responsive padding uses one value for every side. Clear the per-side padding first.');
        }
      }
      if (widget.conditional !== undefined) {
        if (!widget.conditional || typeof widget.conditional !== 'object' || Array.isArray(widget.conditional) || !Object.keys(widget.conditional).length) fail('Conditional values are invalid.');
        for (const [name, cases] of Object.entries(widget.conditional)) {
          const prop = def.props.find((candidate) => candidate.name === name);
          if (!prop || !conditionalProps[def.type]?.includes(name)) fail(`${def.label} ${prop?.label ?? name} cannot take a conditional value.`);
          if (!Array.isArray(cases) || !cases.length || cases.length > MAX_CONDITIONAL_CASES) fail(`${prop!.label} needs 1–${MAX_CONDITIONAL_CASES} conditional cases.`);
          for (const entry of cases) {
            if (!entry || typeof entry !== 'object' || Object.keys(entry).some((key) => key !== 'condition' && key !== 'value')) fail(`A conditional case of ${prop!.label} is invalid.`);
            checkProp(prop!, entry.value, document);
            // A case value must also make a valid widget, like the fixed value.
            const caseProblem = def.check?.(propsFor(widget.type, { ...widget.props, [name]: entry.value }));
            if (caseProblem) fail(caseProblem);
          }
          if (widget.bindings?.[name] || widget.itemBindings?.[name]) fail(`${prop!.label} is bound to a variable or item field, so it cannot also take a conditional value.`);
          if (widget.responsive?.[name]) fail(`${prop!.label} has responsive values, so it cannot also take a conditional value.`);
        }
      }
      const problem = def.check?.(propsFor(widget.type, widget.props));
      if (problem) fail(problem);
      if (widget.type === 'TextField' && !inForm && hasValidation(propsFor(widget.type, widget.props))) fail('Text field validation needs a Form around the field. Wrap it in a Form first.');
      const inner = widget.query && typeof widget.query.item === 'string' ? [...items, widget.query.item] : items;
      for (const child of [...widget.children].reverse()) stack.push([child, widget.type, depth + 1, inForm || widget.type === 'Form', inner]);
    }
    const pageWidgets = new Set(subtree(document, page.rootId));
    for (const [widget, def, items] of onPage) checkWidgetLogic(document, page, pageWidgets, widget, def.props, fail, items);
    checkPageLogic(document, page, pageWidgets, fail);
    checkActionBlocks(document, page.actionBlocks, page, pageWidgets, blockIds, fail);
  }
  checkActionBlocks(document, document.actionBlocks, undefined, new Set(), blockIds, fail);
  checkBlockCycles(document, fail);
  // A component may not place itself, directly or through others: generated code would recurse forever.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string, path: string[]) => {
    if (done.has(id)) return;
    if (visiting.has(id)) {
      const names = [...path.slice(path.indexOf(id)), id].map((entry) => components.find((component) => component.id === entry)?.name ?? entry);
      fail(`A component cannot contain itself (${names.join(' → ')}). Remove that component instance.`);
    }
    visiting.add(id);
    for (const next of places.get(id) ?? []) visit(next, [...path, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const component of components) visit(component.id, []);
  if (seen.size !== ids.length) fail('Every widget must belong to exactly one page or component.');
  if (!document.pages.some((page) => page.id === document.startPageId)) fail('The start page is missing.');
  for (const page of document.pages) if (page.navBar !== undefined) checkNavBarItem(page, page.navBar, fail);
  if (document.navBarStyle !== undefined && !(navBarStyles as readonly string[]).includes(document.navBarStyle)) fail('The navigation bar style is invalid.');
  if (document.customWidgets !== undefined) {
    if (!Array.isArray(document.customWidgets)) fail('The custom widgets are invalid.');
    const names = new Set<string>();
    for (const custom of document.customWidgets) {
      checkCustomWidget(document, custom);
      if (names.has(custom.name)) fail(`Two custom widgets are named ${custom.name}.`);
      names.add(custom.name);
    }
  }
  if (document.customFunctions !== undefined) {
    if (!Array.isArray(document.customFunctions)) fail('The custom functions are invalid.');
    const names = new Set((document.customActions ?? []).map((custom) => custom.name));
    for (const custom of document.customFunctions) {
      checkCustomAction(custom, 'function');
      if (custom.returns === undefined) fail(`Custom function ${custom.name} needs a return type.`);
      if (names.has(custom.name)) fail(`A custom action or function is already named ${custom.name}.`);
      names.add(custom.name);
    }
  }
  if (document.customActions !== undefined) {
    if (!Array.isArray(document.customActions)) fail('The custom actions are invalid.');
    const names = new Set<string>();
    for (const custom of document.customActions) {
      checkCustomAction(custom);
      if (names.has(custom.name)) fail(`Two custom actions are named ${custom.name}.`);
      names.add(custom.name);
    }
  }
  return document;
}

/** Everything that holds value sources: widgets (actions, args, conditional values, queries), pages and action blocks. */
function logicHolders(document: BuilderDocument): LogicHolder[] {
  return [...Object.values(document.widgets), ...document.pages, ...allBlocks(document).map((block) => ({ actions: { block: block.actions } }))];
}

/** Everything that holds action lists: widgets, pages and every action block. */
function allActionHolders(document: BuilderDocument): { actions?: Record<string, Action[]> }[] {
  return [
    ...Object.values(document.widgets), ...document.pages,
    ...allBlocks(document).map((block) => ({ actions: { block: block.actions } })),
  ];
}

function checkCustomParams(owner: string, params: unknown) {
  if (params === undefined) return;
  if (!Array.isArray(params) || params.length > 20) fail(`The parameters of ${owner} are invalid.`);
  const seen = new Set<string>(['key', 'child', 'context']);
  for (const param of params as StateVariable[]) {
    if (!param || typeof param.name !== 'string' || !/^[a-z][A-Za-z0-9]{0,63}$/.test(param.name) || dartKeywords.has(param.name)) fail(`A parameter of ${owner} needs a Dart name such as symbol.`);
    if (seen.has(param.name)) fail(`${owner} already has a parameter named ${param.name}.`);
    seen.add(param.name);
    if (!(varTypes as readonly string[]).includes(param.type)) fail(`Parameter ${param.name} has an unsupported type.`);
    if (!scalarFits(param.type, param.initial) && !(param.type === 'double' && typeof param.initial === 'number' && Number.isFinite(param.initial))) fail(`The default of ${param.name} must be a ${param.type}.`);
  }
}

function checkCustomAction(custom: CustomActionDef, kind: 'action' | 'function' = 'action') {
  if (!custom || typeof custom !== 'object' || typeof custom.id !== 'string' || !custom.id) fail(`A custom ${kind} is invalid.`);
  if (Object.keys(custom).some((key) => !['id', 'name', 'file', 'params', 'returns'].includes(key))) fail(`Custom ${kind} ${String(custom.name)} has an unknown field.`);
  if (typeof custom.name !== 'string' || !/^[a-z][A-Za-z0-9]{0,63}$/.test(custom.name) || dartKeywords.has(custom.name)) fail(`A custom ${kind} name is a Dart function name: a lowercase letter, then letters and digits.`);
  if (typeof custom.file !== 'string' || !customFilePattern.test(custom.file)) fail(`A custom ${kind} file is a lowercase .dart path under lib/, outside lib/vibeforge, such as custom/${kind}s.dart.`);
  checkCustomParams(`custom ${kind} ${custom.name}`, custom.params);
  if (custom.returns !== undefined && !(varTypes as readonly string[]).includes(custom.returns)) fail(`The return type of ${custom.name} is not supported.`);
}

function checkCustomWidget(document: BuilderDocument, custom: CustomWidgetDef) {
  if (!custom || typeof custom !== 'object' || typeof custom.id !== 'string' || !custom.id) fail('A custom widget is invalid.');
  if (typeof custom.name !== 'string' || !/^[A-Z][A-Za-z0-9]{0,63}$/.test(custom.name)) fail('A custom widget name is a Dart class name: a capital letter, then letters and digits.');
  if (dartReserved.has(custom.name) || custom.name.endsWith('Page')) fail(`${custom.name} would clash with a Flutter or generated class. Choose another name.`);
  if ((document.components ?? []).some((component) => `${component.name}Widget` === custom.name)) fail(`${custom.name} is the class of a component. Choose another name.`);
  if (typeof custom.file !== 'string' || !customFilePattern.test(custom.file)) fail('A custom widget file is a lowercase .dart path under lib/, outside lib/vibeforge, such as custom/stock_ticker.dart.');
  checkCustomParams(custom.name, custom.params);
}

function checkNavBarItem(page: Page, item: unknown, fail: (message: string) => never) {
  const value = item as Partial<NavBarItem> | null;
  if (!value || typeof value !== 'object' || typeof value.label !== 'string' || typeof value.icon !== 'string') fail(`The navigation bar item of ${page.name} is invalid.`);
  if (!value.label.trim() || value.label.length > 40) fail('A navigation bar label needs 1 to 40 characters.');
  if (!(icons as readonly string[]).includes(value.icon)) fail(`The navigation bar icon ${value.icon} is not available.`);
  // A tab is built once by the shell, so there is nowhere to pass route arguments.
  if (page.params?.length) fail(`${page.name} takes parameters, so it cannot be a navigation bar tab.`);
}

export function createDocument(appName: string, newId: () => string): BuilderDocument {
  const pageId = newId();
  const rootId = newId();
  const columnId = newId();
  const textId = newId();
  return validate({
    version: BUILDER_VERSION, revision: 0, appName, startPageId: pageId,
    pages: [{ id: pageId, name: 'Home', route: '/', rootId }],
    widgets: {
      [rootId]: { type: 'Scaffold', props: propsFor('Scaffold', { appBarTitle: appName }), children: [columnId] },
      [columnId]: { type: 'Column', props: propsFor('Column'), children: [textId] },
      [textId]: { type: 'Text', props: propsFor('Text', { text: `Welcome to ${appName}` }), children: [] },
    },
  });
}

export type BuilderOperation =
  | { type: 'addWidget'; id: string; widgetType: string; parentId: string; index?: number; props?: Record<string, PropValue> }
  | { type: 'moveWidget'; id: string; parentId: string; index?: number }
  | { type: 'removeWidget'; id: string }
  | { type: 'duplicateWidget'; id: string; newIds: string[] }
  | { type: 'updateProps'; id: string; props: Record<string, PropValue> }
  /** Give a widget an editor name; an empty name shows the type label again. */
  | { type: 'renameWidget'; id: string; name: string }
  /** Set a widget's opacity from 0 to 1; 1 removes it. */
  | { type: 'setOpacity'; id: string; opacity: number }
  /** What assistive technology announces for a widget; empty or null removes it. */
  | { type: 'setSemantics'; id: string; semantics: WidgetSemantics | null }
  /** The languages of the app, the written one first; null for a single language. Translations are kept for a language that returns. */
  | { type: 'setLanguages'; languages: string[] | null }
  /** The translation of one text of a widget; an empty text removes it. */
  | { type: 'setTranslation'; id: string; prop: string; language: string; text: string }
  | { type: 'setAnimation'; id: string; animation: WidgetAnimation | null }
  /** An empty tag removes the Hero transition. */
  | { type: 'setHeroTag'; id: string; tag: string }
  | { type: 'wrapWidget'; id: string; wrapperId: string; widgetType: string }
  | { type: 'addVariable'; scope: VarScope; pageId?: string; variable: StateVariable }
  /** Replace a variable; a new name renames every reference. */
  | { type: 'updateVariable'; scope: VarScope; pageId?: string; name: string; variable: StateVariable }
  | { type: 'removeVariable'; scope: VarScope; pageId?: string; name: string }
  /** Add or replace an enum. `renames` maps an old value to the one that takes its place wherever it is used. */
  | { type: 'setEnum'; definition: EnumDef; renames?: Record<string, string> }
  /** Add or replace a record type. `renames` maps old field names to new ones; every reference and stored value follows. */
  | { type: 'setDataType'; definition: DataTypeDef; renames?: Record<string, string> }
  /** Delete a custom type that no variable or field has. */
  | { type: 'removeType'; kind: 'enum' | 'data'; id: string }
  | { type: 'setBinding'; id: string; prop: string; ref: VarRef | null }
  | { type: 'setVisibility'; id: string; ref: VarRef | null }
  /** Responsive visibility: the screen sizes the widget is hidden on; empty shows it everywhere. */
  | { type: 'setHiddenOn'; id: string; sizes: ScreenSize[] }
  /** Responsive values of one property for Tablet, Desktop and Wide; null makes it fixed again. */
  | { type: 'setResponsive'; id: string; prop: string; values: ResponsiveValues | null }
  /** Conditional value cases of one property; null or empty makes it fixed again. */
  | { type: 'setConditional'; id: string; prop: string; cases: ConditionalCase[] | null }
  /** The theme breakpoints; null restores the defaults. */
  | { type: 'setBreakpoints'; breakpoints: Breakpoints | null }
  /** Add or replace a test of the app, or remove one. */
  | { type: 'setTest'; test: AppTest }
  | { type: 'removeTest'; id: string }
  /** Replace the app's environments; null removes them. `renames` maps old value names to new ones, and every use follows. */
  | { type: 'setEnvironments'; value: Environments | null; renames?: Record<string, string> }
  /** Replace the app theme; null restores the defaults. */
  | { type: 'setTheme'; theme: AppTheme | null }
  /** Secure Persisted Fields on or off. */
  | { type: 'setSecurePersisted'; enabled: boolean }
  /** Select the adapter used by generated Flutter app state. Native is the default and is left out of the document. */
  | { type: 'setStateManagement'; manager: StateManagement }
  /**
   * Add or replace an action block of the app (`owner` null), a page or a component. `renames` maps old parameter names to new ones,
   * which follow into the block's own actions and every action that runs it; values for removed parameters are dropped.
   */
  | { type: 'setActionBlock'; owner: string | null; block: ActionBlock; renames?: Record<string, string> }
  | { type: 'removeActionBlock'; id: string }
  /** Repeat a widget's child for an API list, or stop repeating. */
  | { type: 'setQuery'; id: string; query: WidgetQuery | null }
  | { type: 'setItemBinding'; id: string; prop: string; binding: ItemBinding | null }
  | { type: 'setActions'; id: string; trigger: string; actions: Action[] }
  | { type: 'setBackend'; backend: BackendSettings | null }
  | { type: 'setPageSignIn'; pageId: string; required: boolean }
  | { type: 'setPageActions'; pageId: string; trigger: string; actions: Action[] }
  /** Replace a widget with its children, in place. */
  | { type: 'unwrapWidget'; id: string }
  /** Insert a copied subtree with fresh IDs. */
  | { type: 'insertTree'; rootId: string; widgets: Record<string, Widget>; parentId: string; index?: number }
  | { type: 'addPage'; id: string; rootId: string; name: string; route: string }
  | { type: 'updatePage'; id: string; name?: string; route?: string }
  | { type: 'removePage'; id: string }
  | { type: 'setStartPage'; id: string }
  /** Show a page on the navigation bar with this label and icon, or take it off with null. */
  | { type: 'setNavBarItem'; pageId: string; item: NavBarItem | null }
  | { type: 'setNavBarStyle'; style: NavBarStyle }
  /** Remember what layers of a design become; null forgets a layer's choice, so it is converted as drawn. */
  | { type: 'setDesignMappings'; designId: string; mappings: Record<string, DesignRole | null> }
  /** Add or replace a custom widget definition by ID; values for removed parameters are dropped from its placements. */
  | { type: 'setCustomWidget'; custom: CustomWidgetDef }
  /** Delete a custom widget definition that nothing places. */
  | { type: 'removeCustomWidget'; id: string }
  /** Add or replace a custom action by ID; values for removed parameters, and the output if it no longer returns, are dropped. */
  | { type: 'setCustomAction'; custom: CustomActionDef }
  /** Delete a custom action no action runs. */
  | { type: 'removeCustomAction'; id: string }
  | { type: 'setCustomFunction'; custom: CustomFunctionDef }
  | { type: 'removeCustomFunction'; id: string }
  | { type: 'renameApp'; name: string }
  /** Add or replace an API group by ID. */
  | { type: 'setApiGroup'; group: ApiGroup }
  | { type: 'removeApiGroup'; id: string }
  /** Add or replace an API call by ID; renamed variables and JSON paths follow into the actions that use them. */
  | { type: 'setApiCall'; call: ApiCall; renames?: { variables?: Record<string, string>; paths?: Record<string, string> } }
  | { type: 'removeApiCall'; id: string }
  /** Create a component whose root is a new widget of the given type. */
  | { type: 'addComponent'; id: string; rootId: string; name: string; widgetType: string }
  | { type: 'updateComponent'; id: string; name: string }
  /** Delete a component that no page or component places. */
  | { type: 'removeComponent'; id: string }
  /** Move a widget subtree into a new component and put an instance of it in its place. */
  | { type: 'extractComponent'; id: string; componentId: string; instanceId: string; name: string }
  /**
   * Replace a component's callbacks. Renames (old → new callback name, and per new callback name old → new value name)
   * follow into Execute callback actions and every instance's actions; a removed callback must be unused.
   */
  | { type: 'setComponentCallbacks'; id: string; callbacks: ComponentCallback[]; renames?: { callbacks?: Record<string, string>; values?: Record<string, Record<string, string>> } }
  /**
   * Replace a component's child widgets. Renames (old → new) follow into its placeholders and every instance's content;
   * a removed child widget must have no placeholder and no content in any instance. Instances gain empty content for new ones.
   */
  | { type: 'setComponentSlots'; id: string; slots: string[]; renames?: Record<string, string> }
  /** Replace a component's widget builders; renames follow like callbacks, and a removed builder must be unused. */
  | { type: 'setComponentBuilders'; id: string; builders: ComponentCallback[]; renames?: { builders?: Record<string, string>; values?: Record<string, Record<string, string>> } }
  /** Choose or clear the component an instance builds for one widget builder. */
  | { type: 'setBuilderChoice'; id: string; builder: string; component: string | null }
  /** Set or clear the value an instance passes to one parameter, or a widget builder placeholder passes to one builder value. */
  | { type: 'setComponentArg'; id: string; param: string; value: ValueSource | null };

export function parentOf(document: BuilderDocument, id: string): string | undefined {
  return Object.keys(document.widgets).find((candidate) => document.widgets[candidate].children.includes(id));
}

/**
 * Whether Flutter gives a widget a tight width, so one without a width of its own fills the space (a button in a
 * stretching Column) instead of taking its content's width.
 */
export function tightWidth(document: BuilderDocument, id: string): boolean {
  const parentId = parentOf(document, id);
  const parent = parentId === undefined ? undefined : document.widgets[parentId];
  if (!parent) return false;
  const p = propsFor(parent.type, parent.props);
  switch (parent.type) {
    case 'Column': return p.crossAxisAlignment === 'stretch';
    case 'Container': return (p.alignment ?? 'none') === 'none' && ((p.width ?? null) !== null || tightWidth(document, parentId!));
    case 'SizedBox': return (p.width ?? null) !== null || tightWidth(document, parentId!);
    case 'Positioned': return (p.width ?? null) !== null || ((p.left ?? null) !== null && (p.right ?? null) !== null);
    case 'Expanded': {
      const flex = parentOf(document, parentId!);
      return document.widgets[flex ?? '']?.type === 'Row' || tightWidth(document, parentId!);
    }
    case 'Padding': case 'SingleChildScrollView': return (parent.type === 'Padding' || p.direction !== 'horizontal') && tightWidth(document, parentId!);
    default: return false;
  }
}

export function pageOf(document: BuilderDocument, id: string): Page | undefined {
  let current: string | undefined = id;
  while (current) {
    const page = document.pages.find((candidate) => candidate.rootId === current);
    if (page) return page;
    current = parentOf(document, current);
  }
  return undefined;
}

function subtree(document: BuilderDocument, id: string): string[] {
  const ids: string[] = [];
  const stack = [id];
  while (stack.length) {
    const next = stack.pop()!;
    ids.push(next);
    stack.push(...(document.widgets[next]?.children ?? []));
  }
  return ids;
}

/** Apply operations atomically: the result is fully validated or an error is thrown and nothing changes. */
export function applyOperations(document: BuilderDocument, operations: BuilderOperation[]): BuilderDocument {
  if (!operations.length || operations.length > 256) fail('An edit must contain 1–256 operations.');
  const next: BuilderDocument = structuredClone(document);
  const widgets = next.widgets;
  const fresh = (id: string) => {
    if (!idPattern.test(id) || widgets[id] || next.pages.some((page) => page.id === id) || next.components?.some((component) => component.id === id)) fail('A new ID is invalid or already used.');
  };
  const component = (id: string) => next.components?.find((candidate) => candidate.id === id) ?? fail('The component does not exist.');
  const instancesOf = (id: string) => Object.values(widgets).filter((widget) => widget.type === 'ComponentInstance' && widget.props.component === id);
  const insert = (parentId: string, id: string, index?: number) => {
    const parent = widgets[parentId] ?? fail('The destination widget does not exist.');
    const position = index ?? parent.children.length;
    if (position < 0 || position > parent.children.length) fail('The insertion position is outside the destination.');
    parent.children.splice(position, 0, id);
  };
  const detach = (id: string) => {
    const parentId = parentOf(next, id) ?? fail('A page root cannot be moved or removed.');
    const siblings = widgets[parentId].children;
    siblings.splice(siblings.indexOf(id), 1);
  };
  // Every instance keeps one content widget per child widget of its component; missing ones are added empty,
  // after each operation so later operations in the same edit can fill them.
  const fillSlots = () => {
    for (const [id, widget] of Object.entries(widgets)) {
      if (widget.type !== 'ComponentInstance') continue;
      const target = next.components?.find((candidate) => candidate.id === widget.props.component);
      for (const slot of target?.slots ?? []) {
        if (widget.children.some((child) => widgets[child]?.type === 'SlotFill' && widgets[child].props.slot === slot)) continue;
        let fillId = `${id}-${slot}`.slice(0, 120);
        for (let suffix = 2; widgets[fillId] || next.pages.some((page) => page.id === fillId) || next.components?.some((entry) => entry.id === fillId); suffix += 1) fillId = `${id.slice(0, 100)}-${slot.slice(0, 16)}-${suffix}`;
        widgets[fillId] = { type: 'SlotFill', props: { slot }, children: [] };
        widget.children.push(fillId);
      }
    }
  };
  for (const operation of operations) {
    switch (operation.type) {
      case 'addWidget':
        fresh(operation.id);
        widgets[operation.id] = { type: operation.widgetType, props: propsFor(operation.widgetType, operation.props), children: [] };
        insert(operation.parentId, operation.id, operation.index);
        break;
      case 'moveWidget':
        if (!widgets[operation.id]) fail('The widget does not exist.');
        if (subtree(next, operation.id).includes(operation.parentId)) fail('A widget cannot be moved inside itself.');
        detach(operation.id);
        insert(operation.parentId, operation.id, operation.index);
        break;
      case 'removeWidget':
        if (!widgets[operation.id]) fail('The widget does not exist.');
        detach(operation.id);
        for (const id of subtree(next, operation.id)) delete widgets[id];
        break;
      case 'duplicateWidget': {
        const parentId = parentOf(next, operation.id) ?? fail('A page root cannot be duplicated.');
        const source = subtree(next, operation.id);
        if (operation.newIds.length !== source.length) fail('Provide one new ID for every duplicated widget.');
        const map = new Map(source.map((id, index) => [id, operation.newIds[index]]));
        for (const id of operation.newIds) fresh(id);
        for (const id of source) {
          const widget = widgets[id];
          widgets[map.get(id)!] = { ...structuredClone(widget), children: widget.children.map((child) => map.get(child)!) };
          remapWidgetSources(widgets[map.get(id)!], map);
          // Tags are unique per page, so a copy starts without one.
          delete widgets[map.get(id)!].heroTag;
        }
        insert(parentId, map.get(operation.id)!, widgets[parentId].children.indexOf(operation.id) + 1);
        break;
      }
      case 'updateProps': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        widget.props = { ...widget.props, ...operation.props };
        break;
      }
      case 'setSemantics': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.semantics && Object.keys(operation.semantics).length) widget.semantics = structuredClone(operation.semantics);
        else delete widget.semantics;
        break;
      }
      case 'setLanguages':
        if (operation.languages) next.languages = [...operation.languages]; else delete next.languages;
        break;
      case 'setTranslation': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const texts = { ...widget.translations?.[operation.prop] };
        if (operation.text) texts[operation.language] = operation.text; else delete texts[operation.language];
        const all = { ...widget.translations };
        if (Object.keys(texts).length) all[operation.prop] = texts; else delete all[operation.prop];
        if (Object.keys(all).length) widget.translations = all; else delete widget.translations;
        break;
      }
      case 'setAnimation': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.animation) widget.animation = structuredClone(operation.animation);
        else delete widget.animation;
        break;
      }
      case 'setHeroTag': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.tag.trim()) widget.heroTag = operation.tag.trim();
        else delete widget.heroTag;
        break;
      }
      case 'setOpacity': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (typeof operation.opacity !== 'number' || !Number.isFinite(operation.opacity) || operation.opacity < 0 || operation.opacity > 1) fail('Opacity is a number from 0 to 1.');
        const rounded = Math.round(operation.opacity * 100) / 100;
        if (rounded >= 1) delete widget.opacity;
        else widget.opacity = rounded;
        break;
      }
      case 'renameWidget': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const name = typeof operation.name === 'string' ? operation.name.trim() : fail('A widget name must be text.');
        if (name) widget.name = name;
        else delete widget.name;
        break;
      }
      case 'wrapWidget': {
        fresh(operation.wrapperId);
        const parentId = parentOf(next, operation.id) ?? fail('A page root cannot be wrapped.');
        const siblings = widgets[parentId].children;
        siblings[siblings.indexOf(operation.id)] = operation.wrapperId;
        widgets[operation.wrapperId] = { type: operation.widgetType, props: propsFor(operation.widgetType), children: [operation.id] };
        break;
      }
      case 'addVariable': case 'updateVariable': case 'removeVariable': {
        // Page scope is the own state of a page or a component; param scope is a component's parameters.
        const local = operation.scope !== 'app';
        const page = local ? next.pages.find((candidate) => candidate.id === operation.pageId) : undefined;
        const owner = local && !page ? next.components?.find((candidate) => candidate.id === operation.pageId) : undefined;
        if (local && !page && !owner) fail('The page or component does not exist.');
        if (operation.scope === 'param' && !owner && !page) fail('Only a page or a component has parameters.');
        const list = operation.scope === 'param' ? (page ? (page.params ??= []) : (owner!.params ??= [])) : page ? (page.state ??= []) : owner ? (owner.state ??= []) : (next.appState ??= []);
        const where = operation.scope === 'param' ? (page ? `Page ${page.name} parameters` : `Component ${owner!.name}`) : page ? `Page ${page.name}` : owner ? `Component ${owner.name}` : 'App state';
        // Navigate actions anywhere in the app pass values to a page's parameters by name.
        const navigations = () => {
          const found: Extract<Action, { type: 'navigate' }>[] = [];
          for (const holder of [...Object.values(widgets), ...next.pages, ...allBlocks(next).map(blockHolder)]) {
            for (const list of Object.values(holder.actions ?? {})) eachAction(list, (action) => { if (action.type === 'navigate' && action.page === page!.id) found.push(action); });
          }
          return found;
        };
        const view = page ?? (owner && asPage(owner));
        const pageWidgets = view ? new Set(subtree(next, view.rootId)) : undefined;
        if (operation.type === 'addVariable') {
          list.push(structuredClone(operation.variable));
        } else {
          const index = list.findIndex((variable) => variable.name === operation.name);
          if (index < 0) fail(`${where} has no ${operation.scope === 'param' ? 'parameter' : 'variable'} named ${operation.name}.`);
          const users = usersOf(next, operation.scope, operation.name, view, pageWidgets);
          if (operation.type === 'removeVariable') {
            if (users.length) fail(`${operation.name} is used in ${users.length} place${users.length === 1 ? '' : 's'}. Remove those bindings and actions first.`);
            list.splice(index, 1);
            // Instances stop passing a value to a removed parameter.
            if (operation.scope === 'param' && owner) for (const instance of instancesOf(owner.id)) if (instance.args) { delete instance.args[operation.name]; if (!Object.keys(instance.args).length) delete instance.args; }
            // Navigate actions stop passing a value to a removed page parameter.
            if (operation.scope === 'param' && page) for (const action of navigations()) if (action.args) { delete action.args[operation.name]; if (!Object.keys(action.args).length) delete action.args; }
          } else {
            if (users.length && operation.variable.type !== list[index].type) fail(`${operation.name} is in use, so its type cannot change. Remove its bindings and actions first.`);
            list[index] = structuredClone(operation.variable);
            if (operation.variable.name !== operation.name) {
              renameRefs(users, operation.scope, operation.name, operation.variable.name);
              // Instances pass their value under the new parameter name.
              if (operation.scope === 'param' && page) {
                for (const action of navigations()) {
                  if (action.args && operation.name in action.args) action.args = Object.fromEntries(Object.entries(action.args).map(([name, value]) => [name === operation.name ? operation.variable.name : name, value]));
                }
              }
              if (operation.scope === 'param' && owner) {
                for (const instance of instancesOf(owner.id)) {
                  if (instance.args && operation.name in instance.args) {
                    instance.args = Object.fromEntries(Object.entries(instance.args).map(([name, value]) => [name === operation.name ? operation.variable.name : name, value]));
                  }
                }
              }
            }
          }
        }
        if (page && !page.state?.length) delete page.state;
        if (page && !page.params?.length) delete page.params;
        if (owner && !owner.state?.length) delete owner.state;
        if (owner && !owner.params?.length) delete owner.params;
        if (!local && !next.appState?.length) delete next.appState;
        break;
      }
      case 'setBinding': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const bindings = { ...widget.bindings };
        if (operation.ref) bindings[operation.prop] = structuredClone(operation.ref);
        else delete bindings[operation.prop];
        if (Object.keys(bindings).length) widget.bindings = bindings;
        else delete widget.bindings;
        break;
      }
      case 'setQuery': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.query) widget.query = structuredClone(operation.query);
        else delete widget.query;
        break;
      }
      case 'setItemBinding': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const bindings = { ...widget.itemBindings };
        if (operation.binding) {
          bindings[operation.prop] = structuredClone(operation.binding);
          // An item field replaces a variable binding on the same property.
          if (widget.bindings?.[operation.prop]) {
            delete widget.bindings[operation.prop];
            if (!Object.keys(widget.bindings).length) delete widget.bindings;
          }
        } else delete bindings[operation.prop];
        if (Object.keys(bindings).length) widget.itemBindings = bindings;
        else delete widget.itemBindings;
        break;
      }
      case 'setVisibility': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.ref) widget.visibleWhen = structuredClone(operation.ref);
        else delete widget.visibleWhen;
        break;
      }
      case 'setHiddenOn': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (!Array.isArray(operation.sizes)) fail('Responsive visibility needs a list of screen sizes.');
        // Kept in narrow-to-wide order, so equal settings serialize alike.
        const sizes = screenSizes.filter((size) => operation.sizes.includes(size));
        if (sizes.length !== operation.sizes.length) fail('Responsive visibility lists each hidden screen size once.');
        if (sizes.length) widget.hiddenOn = sizes;
        else delete widget.hiddenOn;
        break;
      }
      case 'setConditional': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (operation.cases?.length) widget.conditional = { ...widget.conditional, [operation.prop]: structuredClone(operation.cases) };
        else if (widget.conditional) {
          delete widget.conditional[operation.prop];
          if (!Object.keys(widget.conditional).length) delete widget.conditional;
        }
        break;
      }
      case 'setResponsive': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const wider = ['tablet', 'tabletLandscape', 'desktop'] as const;
        const values = operation.values && Object.fromEntries(wider.filter((size) => operation.values![size] !== undefined).map((size) => [size, operation.values![size]]));
        if (values && Object.keys(values).length) widget.responsive = { ...widget.responsive, [operation.prop]: values };
        else if (widget.responsive) {
          delete widget.responsive[operation.prop];
          if (!Object.keys(widget.responsive).length) delete widget.responsive;
        }
        break;
      }
      case 'setTheme': {
        const theme = operation.theme;
        // Copy only known settings, so a stray field never reaches the saved document; empty settings are left out.
        const clean: AppTheme = theme ? {
          ...(theme.seedColor !== undefined && { seedColor: theme.seedColor.toUpperCase() }),
          ...(theme.mode !== undefined && { mode: theme.mode }),
          ...(theme.fontFamily !== undefined && theme.fontFamily !== '' && { fontFamily: theme.fontFamily }),
          ...(theme.colors?.length && { colors: theme.colors.map((entry) => ({ name: entry.name, light: entry.light.toUpperCase(), dark: entry.dark.toUpperCase() })) }),
          ...(theme.fonts?.length && { fonts: theme.fonts.map((font) => ({ family: font.family, files: font.files.map((file) => ({ asset: file.asset, weight: file.weight, ...(file.italic && { italic: true as const }) })), ...(font.license && { license: font.license }) })) }),
        } : {};
        if (Object.keys(clean).length) next.theme = clean;
        else delete next.theme;
        break;
      }
      case 'setTest': {
        const at = next.tests?.findIndex((entry) => entry.id === operation.test.id) ?? -1;
        if (at < 0) (next.tests ??= []).push(structuredClone(operation.test));
        else next.tests![at] = structuredClone(operation.test);
        break;
      }
      case 'removeTest': {
        next.tests = (next.tests ?? []).filter((entry) => entry.id !== operation.id);
        if (!next.tests.length) delete next.tests;
        break;
      }
      case 'setEnvironments': {
        const { environments, variables, active } = operation.value ?? {};
        for (const [key, value] of Object.entries({ environments, environmentVariables: variables?.length ? variables : undefined, activeEnvironment: active })) {
          if (value === undefined) delete (next as Record<string, unknown>)[key];
          else (next as Record<string, unknown>)[key] = structuredClone(value);
        }
        // In two steps, so two names can change places.
        const renames = Object.entries(operation.renames ?? {}).filter(([from, to]) => from !== to);
        const holders: LogicHolder[] = [...Object.values(widgets), ...next.pages, ...(next.components ?? []).map(asPage), ...allBlocks(next).map(blockHolder)];
        const step = (from: string, to: string) => {
          renameRefs(holders, 'env', from, to);
          if (next.api) next.api = JSON.parse(JSON.stringify(next.api).replaceAll(`[env:${from}]`, `[env:${to}]`)) as typeof next.api;
        };
        renames.forEach(([from], index) => step(from, `renamed${index}To`));
        renames.forEach(([, to], index) => step(`renamed${index}To`, to));
        break;
      }
      case 'setBreakpoints':
        if (operation.breakpoints) next.breakpoints = { small: operation.breakpoints.small, medium: operation.breakpoints.medium, large: operation.breakpoints.large };
        else delete next.breakpoints;
        break;
      case 'setActionBlock': case 'removeActionBlock': {
        const owners: { actionBlocks?: ActionBlock[] }[] = [next, ...next.pages, ...(next.components ?? [])];
        // Every action that runs a block, wherever it is.
        const callers = (id: string) => {
          const found: Extract<Action, { type: 'actionBlock' }>[] = [];
          for (const holder of [...Object.values(widgets), ...next.pages, ...allBlocks(next).map(blockHolder)]) {
            for (const list of Object.values(holder.actions ?? {})) eachAction(list, (action) => { if (action.type === 'actionBlock' && action.block === id) found.push(action); });
          }
          return found;
        };
        if (operation.type === 'removeActionBlock') {
          const owner = owners.find((candidate) => candidate.actionBlocks?.some((block) => block.id === operation.id)) ?? fail('The action block does not exist.');
          const block = owner.actionBlocks!.find((candidate) => candidate.id === operation.id)!;
          const uses = callers(block.id).length;
          if (uses) fail(`${block.name} is run by ${uses} action${uses === 1 ? '' : 's'}. Remove those Execute action block actions first.`);
          owner.actionBlocks = owner.actionBlocks!.filter((candidate) => candidate !== block);
          if (!owner.actionBlocks.length) delete owner.actionBlocks;
          break;
        }
        const owner = operation.owner === null ? next
          : next.pages.find((page) => page.id === operation.owner) ?? next.components?.find((component) => component.id === operation.owner) ?? fail('The page or component does not exist.');
        const elsewhere = owners.find((candidate) => candidate !== owner && candidate.actionBlocks?.some((block) => block.id === operation.block.id));
        if (elsewhere) fail('An action block cannot move to another level. Create a new block there instead.');
        const block: ActionBlock = structuredClone(operation.block);
        const list = (owner.actionBlocks ??= []);
        const index = list.findIndex((candidate) => candidate.id === block.id);
        if (index < 0) list.push(block);
        else {
          const renames = operation.renames ?? {};
          for (const [from, to] of Object.entries(renames)) {
            block.actions = renameOutput(block.actions, from, to);
            if (block.returns && 'output' in block.returns.value && block.returns.value.output === from) block.returns.value.output = to;
          }
          const names = new Set((block.params ?? []).map((param) => param.name));
          for (const action of callers(block.id)) {
            action.args = Object.fromEntries(Object.entries(action.args).map(([name, value]) => [renames[name] ?? name, value] as const).filter(([name]) => names.has(name)));
          }
          list[index] = block;
        }
        break;
      }
      case 'setEnum': case 'setDataType': {
        const typeOf = (ref: VarRef, page?: Page) => findVariable(next, ref, page)?.type;
        const definition = structuredClone(operation.definition);
        const renames = operation.renames ?? {};
        if (operation.type === 'setEnum') applyEnum(next, definition as EnumDef, renames, typeOf, fail);
        else applyDataType(next, definition as DataTypeDef, renames, refsIn, typeOf, fail);
        break;
      }
      case 'removeType': {
        const key = operation.kind === 'enum' ? 'enums' : 'dataTypes';
        const users = typeUsers(next, `${operation.kind}:${operation.id}`);
        if (users.length) fail(`${typeLabel(next, `${operation.kind}:${operation.id}`)} is the type of ${users.slice(0, 4).join(', ')}${users.length > 4 ? ` and ${users.length - 4} more` : ''}. Change or remove those first.`);
        const kept = (next[key] as { id: string }[] | undefined ?? []).filter((entry) => entry.id !== operation.id);
        if (kept.length) next[key] = kept as never;
        else delete next[key];
        break;
      }
      case 'setSecurePersisted':
        if (operation.enabled === true) next.securePersisted = true;
        else if (operation.enabled === false) delete next.securePersisted;
        else fail('The secure persisted fields setting is invalid.');
        break;
      case 'setStateManagement':
        if (!(stateManagements as readonly string[]).includes(operation.manager)) fail('The state-management strategy is invalid.');
        if (operation.manager === 'native') delete next.stateManagement;
        else next.stateManagement = operation.manager;
        break;
      case 'setBackend':
        if (operation.backend && Object.keys(operation.backend).length) next.backend = structuredClone(operation.backend);
        else delete next.backend;
        break;
      case 'setPageSignIn': {
        const page = next.pages.find((candidate) => candidate.id === operation.pageId) ?? fail('The page does not exist.');
        if (operation.required) page.requiresSignIn = true;
        else delete page.requiresSignIn;
        break;
      }
      case 'setPageActions': {
        const page = next.pages.find((candidate) => candidate.id === operation.pageId) ?? fail('The page does not exist.');
        const actions = { ...page.actions };
        if (operation.actions.length) actions[operation.trigger] = structuredClone(operation.actions);
        else delete actions[operation.trigger];
        if (Object.keys(actions).length) page.actions = actions;
        else delete page.actions;
        break;
      }
      case 'setActions': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const actions = { ...widget.actions };
        if (operation.actions.length) actions[operation.trigger] = structuredClone(operation.actions);
        else delete actions[operation.trigger];
        if (Object.keys(actions).length) widget.actions = actions;
        else delete widget.actions;
        break;
      }
      case 'unwrapWidget': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const parentId = parentOf(next, operation.id) ?? fail('A page root cannot be unwrapped.');
        const siblings = widgets[parentId].children;
        siblings.splice(siblings.indexOf(operation.id), 1, ...widget.children);
        delete widgets[operation.id];
        break;
      }
      case 'insertTree': {
        const entries = Object.entries(operation.widgets);
        if (!operation.widgets[operation.rootId] || entries.length > MAX_WIDGETS) fail('The copied widgets are incomplete.');
        for (const [id, widget] of entries) {
          fresh(id);
          if (!widget || typeof widget.type !== 'string' || !Array.isArray(widget.children) || typeof widget.props !== 'object' || widget.props === null) fail('The copied widgets are incomplete.');
          widgets[id] = { ...structuredClone(widget), props: { ...widget.props }, children: [...widget.children] };
        }
        insert(operation.parentId, operation.rootId, operation.index);
        break;
      }
      case 'addPage':
        fresh(operation.id);
        fresh(operation.rootId);
        next.pages.push({ id: operation.id, name: operation.name, route: operation.route, rootId: operation.rootId });
        widgets[operation.rootId] = { type: 'Scaffold', props: propsFor('Scaffold', { appBarTitle: operation.name }), children: [] };
        break;
      case 'updatePage': {
        const page = next.pages.find((candidate) => candidate.id === operation.id) ?? fail('The page does not exist.');
        if (operation.name !== undefined) page.name = operation.name;
        if (operation.route !== undefined) page.route = operation.route;
        break;
      }
      case 'removePage': {
        if (next.pages.length === 1) fail('An app must keep at least one page.');
        const page = next.pages.find((candidate) => candidate.id === operation.id) ?? fail('The page does not exist.');
        const removed = new Set(subtree(next, page.rootId));
        for (const [id, widget] of Object.entries(widgets)) {
          if (removed.has(id) || widget.props.route !== page.id) continue;
          // Active navigation must be changed by the user; an inactive stale reference is cleared.
          if (widget.props.action === 'navigate') fail(`Buttons on other pages still navigate to ${page.name}. Change them first.`);
          widget.props.route = null;
        }
        next.pages = next.pages.filter((candidate) => candidate.id !== page.id);
        for (const id of removed) delete widgets[id];
        if (next.startPageId === page.id) next.startPageId = next.pages[0].id;
        break;
      }
      case 'setNavBarItem': {
        const page = next.pages.find((candidate) => candidate.id === operation.pageId) ?? fail('The page does not exist.');
        if (operation.item === null) delete page.navBar;
        else {
          checkNavBarItem(page, operation.item, fail);
          page.navBar = { label: operation.item.label.trim(), icon: operation.item.icon };
        }
        break;
      }
      case 'setCustomWidget': {
        const custom = structuredClone(operation.custom);
        if (!custom.params?.length) delete custom.params;
        const list = (next.customWidgets ??= []);
        const index = list.findIndex((entry) => entry.id === custom.id);
        if (index < 0) {
          if (next.pages.some((page) => page.id === custom.id) || widgets[custom.id]) fail('That ID is already used.');
          list.push(custom);
        } else list[index] = custom;
        const names = new Set((custom.params ?? []).map((param) => param.name));
        for (const widget of Object.values(widgets)) {
          if (widget.type !== 'CustomWidget' || widget.props.custom !== custom.id || !widget.args) continue;
          widget.args = Object.fromEntries(Object.entries(widget.args).filter(([name]) => names.has(name)));
          if (!Object.keys(widget.args).length) delete widget.args;
        }
        break;
      }
      case 'setCustomAction': {
        const custom = structuredClone(operation.custom);
        if (!custom.params?.length) delete custom.params;
        const list = (next.customActions ??= []);
        const index = list.findIndex((entry) => entry.id === custom.id);
        if (index < 0) list.push(custom);
        else list[index] = custom;
        const names = new Set((custom.params ?? []).map((param) => param.name));
        for (const holder of allActionHolders(next)) {
          for (const actions of Object.values(holder.actions ?? {})) eachAction(actions, (action) => {
            if (action.type !== 'customAction' || action.action !== custom.id) return;
            action.args = Object.fromEntries(Object.entries(action.args).filter(([name]) => names.has(name)));
            if (!custom.returns && action.output) fail(`Actions read the output of ${custom.name}. Remove those uses before it stops returning a value.`);
          });
        }
        break;
      }
      case 'setCustomFunction': {
        const custom = structuredClone(operation.custom);
        if (!custom.params?.length) delete custom.params;
        const list = (next.customFunctions ??= []);
        const index = list.findIndex((entry) => entry.id === custom.id);
        if (index < 0) list.push(custom);
        else list[index] = custom;
        // A removed parameter drops the value each call passed for it.
        const names = new Set((custom.params ?? []).map((param) => param.name));
        for (const holder of logicHolders(next)) for (const call of functionCallsIn(holder)) {
          if (call.function === custom.id) call.args = Object.fromEntries(Object.entries(call.args).filter(([name]) => names.has(name)));
        }
        break;
      }
      case 'removeCustomFunction': {
        const custom = next.customFunctions?.find((entry) => entry.id === operation.id) ?? fail('The custom function does not exist.');
        if (logicHolders(next).some((holder) => functionCallsIn(holder).some((call) => call.function === custom.id))) fail(`${custom.name} is still used as a value. Change those values first.`);
        next.customFunctions = next.customFunctions!.filter((entry) => entry.id !== custom.id);
        if (!next.customFunctions.length) delete next.customFunctions;
        break;
      }
      case 'removeCustomAction': {
        const custom = next.customActions?.find((entry) => entry.id === operation.id) ?? fail('The custom action does not exist.');
        let used = false;
        for (const holder of allActionHolders(next)) for (const actions of Object.values(holder.actions ?? {})) eachAction(actions, (action) => { if (action.type === 'customAction' && action.action === custom.id) used = true; });
        if (used) fail(`${custom.name} is still run by actions. Remove those actions first.`);
        next.customActions = next.customActions!.filter((entry) => entry.id !== custom.id);
        if (!next.customActions.length) delete next.customActions;
        break;
      }
      case 'removeCustomWidget': {
        const custom = next.customWidgets?.find((entry) => entry.id === operation.id) ?? fail('The custom widget does not exist.');
        if (Object.values(widgets).some((widget) => widget.type === 'CustomWidget' && widget.props.custom === custom.id)) fail(`${custom.name} is still placed. Delete its placements first.`);
        next.customWidgets = next.customWidgets!.filter((entry) => entry.id !== custom.id);
        if (!next.customWidgets.length) delete next.customWidgets;
        break;
      }
      case 'setNavBarStyle':
        if (!(navBarStyles as readonly string[]).includes(operation.style)) fail('The navigation bar style is invalid.');
        if (operation.style === 'material') delete next.navBarStyle;
        else next.navBarStyle = operation.style;
        break;
      case 'setDesignMappings': {
        const roles = { ...next.designMappings?.[operation.designId] };
        for (const [layer, role] of Object.entries(operation.mappings)) if (role === null) delete roles[layer]; else roles[layer] = role;
        const all = { ...next.designMappings };
        if (Object.keys(roles).length) all[operation.designId] = roles; else delete all[operation.designId];
        if (Object.keys(all).length) next.designMappings = all; else delete next.designMappings;
        break;
      }
      case 'setStartPage':
        if (!next.pages.some((page) => page.id === operation.id)) fail('The page does not exist.');
        next.startPageId = operation.id;
        break;
      case 'renameApp':
        next.appName = operation.name;
        break;
      case 'setApiGroup': case 'setApiCall': {
        const api = (next.api ??= { groups: [], calls: [] });
        const list: { id: string }[] = operation.type === 'setApiGroup' ? api.groups : api.calls;
        const item = operation.type === 'setApiGroup' ? operation.group : operation.call;
        if (!item || typeof item !== 'object') fail('The API definition is invalid.');
        const index = list.findIndex((candidate) => candidate.id === item.id);
        if (index < 0) {
          if (next.pages.some((page) => page.id === item.id) || widgets[item.id]) fail('A new ID is invalid or already used.');
          list.push(structuredClone(item));
        } else list[index] = structuredClone(item);
        if (operation.type === 'setApiCall' && operation.renames) {
          const { variables = {}, paths = {} } = operation.renames;
          for (const holder of [...Object.values(widgets), ...next.pages, ...allBlocks(next).map(blockHolder)]) {
            for (const actions of Object.values(holder.actions ?? {})) renameApiFields(actions, operation.call.id, operation.renames);
          }
          for (const widget of Object.values(widgets)) {
            if (widget.query?.call !== operation.call.id) continue;
            widget.query.args = Object.fromEntries(Object.entries(widget.query.args).map(([name, value]) => [variables[name] ?? name, value]));
            widget.query.path = paths[widget.query.path] ?? widget.query.path;
          }
        }
        break;
      }
      case 'removeApiGroup': {
        const api = next.api ?? fail('The API group does not exist.');
        const group = api.groups.find((candidate) => candidate.id === operation.id) ?? fail('The API group does not exist.');
        const members = api.calls.filter((call) => call.group === group.id).length;
        if (members) fail(`${group.name} has ${members} API call${members === 1 ? '' : 's'}. Move or delete them first.`);
        api.groups = api.groups.filter((candidate) => candidate !== group);
        if (!api.groups.length && !api.calls.length) delete next.api;
        break;
      }
      case 'removeApiCall': {
        const api = next.api ?? fail('The API call does not exist.');
        const call = api.calls.find((candidate) => candidate.id === operation.id) ?? fail('The API call does not exist.');
        const uses = apiCallUsed([...Object.values(widgets), ...next.pages, ...allBlocks(next).map(blockHolder)], call.id);
        if (uses) fail(`${call.name} is used by ${uses} action${uses === 1 ? '' : 's'}. Remove those actions first.`);
        api.calls = api.calls.filter((candidate) => candidate !== call);
        if (!api.groups.length && !api.calls.length) delete next.api;
        break;
      }
      case 'addComponent':
        fresh(operation.id);
        fresh(operation.rootId);
        (next.components ??= []).push({ id: operation.id, name: operation.name, rootId: operation.rootId });
        widgets[operation.rootId] = { type: operation.widgetType, props: propsFor(operation.widgetType), children: [] };
        break;
      case 'updateComponent':
        component(operation.id).name = operation.name;
        break;
      case 'removeComponent': {
        const target = component(operation.id);
        const uses = instancesOf(target.id).length;
        if (uses) fail(`${target.name} is placed ${uses} time${uses === 1 ? '' : 's'}. Delete those instances first.`);
        const built = Object.values(widgets).filter((widget) => Object.values(widget.builders ?? {}).includes(target.id) || (widget.type === 'BuilderSlot' && widget.props.preview === target.id)).length;
        if (built) fail(`${target.name} is chosen as a widget builder or preview ${built} time${built === 1 ? '' : 's'}. Choose another component there first.`);
        for (const id of subtree(next, target.rootId)) delete widgets[id];
        next.components = next.components!.filter((candidate) => candidate !== target);
        if (!next.components.length) delete next.components;
        break;
      }
      case 'extractComponent': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        const parentId = parentOf(next, operation.id) ?? fail('A page root cannot become a component.');
        fresh(operation.componentId);
        fresh(operation.instanceId);
        const siblings = widgets[parentId].children;
        siblings[siblings.indexOf(operation.id)] = operation.instanceId;
        (next.components ??= []).push({ id: operation.componentId, name: operation.name, rootId: operation.id });
        const instance: Widget = { type: 'ComponentInstance', props: { component: operation.componentId }, children: [] };
        // Visibility belongs to where the component is placed, so it moves to the instance.
        if (widget.visibleWhen) { instance.visibleWhen = widget.visibleWhen; delete widget.visibleWhen; }
        if (widget.hiddenOn) { instance.hiddenOn = widget.hiddenOn; delete widget.hiddenOn; }
        if (widget.opacity !== undefined) { instance.opacity = widget.opacity; delete widget.opacity; }
        if (widget.heroTag !== undefined) { instance.heroTag = widget.heroTag; delete widget.heroTag; }
        widgets[operation.instanceId] = instance;
        break;
      }
      case 'setComponentCallbacks': {
        const target = component(operation.id);
        if (!Array.isArray(operation.callbacks)) fail('The callbacks are invalid.');
        const { callbacks: renamed = {}, values = {} } = operation.renames ?? {};
        const kept = new Set(operation.callbacks.map((callback) => callback?.name));
        const instances = instancesOf(target.id);
        const inside = subtree(next, target.rootId).map((id) => widgets[id]);
        for (const old of target.callbacks ?? []) {
          const now = renamed[old.name] ?? old.name;
          if (kept.has(now)) continue;
          const handled = instances.filter((instance) => instance.actions?.[old.name]?.length).length;
          let executed = 0;
          for (const widget of inside) for (const list of Object.values(widget.actions ?? {})) eachAction(list, (action) => { if (action.type === 'callback' && action.name === old.name) executed += 1; });
          if (handled || executed) fail(`${old.name} is ${handled ? `handled by ${handled} instance${handled === 1 ? '' : 's'}` : ''}${handled && executed ? ' and ' : ''}${executed ? `run by ${executed} action${executed === 1 ? '' : 's'}` : ''}. Remove those actions first.`);
        }
        for (const instance of instances) {
          if (!instance.actions) continue;
          instance.actions = Object.fromEntries(Object.entries(instance.actions).map(([trigger, list]) => {
            const name = renamed[trigger] ?? trigger;
            let actions = list;
            for (const [from, to] of Object.entries(values[name] ?? {})) actions = renameOutput(actions, from, to);
            return [name, actions];
          }));
        }
        for (const widget of inside) {
          for (const list of Object.values(widget.actions ?? {})) {
            eachAction(list, (action) => {
              if (action.type !== 'callback') return;
              action.name = renamed[action.name] ?? action.name;
              const map = values[action.name] ?? {};
              action.args = Object.fromEntries(Object.entries(action.args).map(([name, value]) => [map[name] ?? name, value]));
            });
          }
        }
        if (operation.callbacks.length) target.callbacks = structuredClone(operation.callbacks);
        else delete target.callbacks;
        break;
      }
      case 'setComponentSlots': {
        const target = component(operation.id);
        if (!Array.isArray(operation.slots)) fail('The child widgets are invalid.');
        const renames = operation.renames ?? {};
        const kept = new Set(operation.slots);
        const instances = instancesOf(target.id);
        const inside = subtree(next, target.rootId).map((id) => widgets[id]);
        for (const old of target.slots ?? []) {
          const now = renames[old] ?? old;
          if (kept.has(now)) continue;
          if (inside.some((widget) => widget.type === 'ChildSlot' && widget.props.slot === old)) fail(`${old} has a placeholder in ${target.name}. Delete the placeholder first.`);
          const holding = instances.filter((instance) => instance.children.some((child) => widgets[child]?.props.slot === old && widgets[child].children.length)).length;
          if (holding) fail(`${old} holds content in ${holding} instance${holding === 1 ? '' : 's'}. Remove that content first.`);
          for (const instance of instances) {
            for (const child of instance.children.filter((entry) => widgets[entry]?.props.slot === old)) delete widgets[child];
            instance.children = instance.children.filter((entry) => widgets[entry]);
          }
        }
        for (const widget of [...inside, ...instances.flatMap((instance) => instance.children.map((child) => widgets[child]))]) {
          if ((widget.type === 'ChildSlot' || widget.type === 'SlotFill') && typeof widget.props.slot === 'string' && renames[widget.props.slot]) widget.props.slot = renames[widget.props.slot];
        }
        if (operation.slots.length) target.slots = [...operation.slots];
        else delete target.slots;
        break;
      }
      case 'setComponentBuilders': {
        const target = component(operation.id);
        if (!Array.isArray(operation.builders)) fail('The widget builders are invalid.');
        const { builders: renamed = {}, values = {} } = operation.renames ?? {};
        const kept = new Set(operation.builders.map((builder) => builder?.name));
        const instances = instancesOf(target.id);
        const placeholders = subtree(next, target.rootId).map((id) => widgets[id]).filter((widget) => widget.type === 'BuilderSlot');
        for (const old of target.builders ?? []) {
          if (kept.has(renamed[old.name] ?? old.name)) continue;
          const chosen = instances.filter((instance) => instance.builders?.[old.name]).length;
          const placed = placeholders.filter((widget) => widget.props.builder === old.name).length;
          if (chosen || placed) fail(`${old.name} ${placed ? `has ${placed} placeholder${placed === 1 ? '' : 's'}` : ''}${placed && chosen ? ' and ' : ''}${chosen ? `is chosen by ${chosen} instance${chosen === 1 ? '' : 's'}` : ''}. Remove ${placed ? 'the placeholders' : 'those choices'} first.`);
        }
        for (const instance of instances) {
          if (instance.builders) instance.builders = Object.fromEntries(Object.entries(instance.builders).map(([name, id]) => [renamed[name] ?? name, id]));
        }
        for (const widget of placeholders) {
          const name = renamed[widget.props.builder as string] ?? widget.props.builder as string;
          widget.props.builder = name;
          if (widget.args) widget.args = Object.fromEntries(Object.entries(widget.args).map(([value, source]) => [values[name]?.[value] ?? value, source]));
        }
        if (operation.builders.length) target.builders = structuredClone(operation.builders);
        else delete target.builders;
        break;
      }
      case 'setBuilderChoice': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (widget.type !== 'ComponentInstance') fail('Only a component instance chooses widget builders.');
        const builders = { ...widget.builders };
        if (operation.component) builders[operation.builder] = operation.component;
        else delete builders[operation.builder];
        if (Object.keys(builders).length) widget.builders = builders;
        else delete widget.builders;
        break;
      }
      case 'setComponentArg': {
        const widget = widgets[operation.id] ?? fail('The widget does not exist.');
        if (widget.type !== 'ComponentInstance' && widget.type !== 'BuilderSlot' && widget.type !== 'CustomWidget') fail('Only a component instance, a custom widget or a widget builder placeholder takes values.');
        const args = { ...widget.args };
        if (operation.value) args[operation.param] = structuredClone(operation.value);
        else delete args[operation.param];
        if (Object.keys(args).length) widget.args = args;
        else delete widget.args;
        break;
      }
      default:
        fail('Unsupported Builder operation.');
    }
    fillSlots();
  }
  next.revision = document.revision + 1;
  return validate(next);
}

/** Child capacity left on a widget. */
export function capacity(document: BuilderDocument, id: string, type?: string): number {
  const widget = document.widgets[id];
  const rule = widget && widgetDef(widget.type)?.children;
  // A page takes one body and one of each page part.
  if (widget?.type === 'Scaffold') {
    const taken = widget.children.map((child) => document.widgets[child]?.type);
    if (type === 'AppBarAction') return MAX_APP_BAR_ACTIONS - taken.filter((entry) => entry === type).length;
    return isPart(type) ? (taken.includes(type!) ? 0 : 1) : (taken.some((entry) => !isPart(entry)) ? 0 : 1);
  }
  // An instance's children are managed for it: content goes into its child widgets.
  if (!rule || rule === 'none' || widget.type === 'ComponentInstance') return 0;
  return rule === 'one' ? 1 - widget.children.length : Infinity;
}

/**
 * Where a new widget goes for the current selection: inside the selection when it has room,
 * otherwise directly after it in its parent. Returns undefined when neither is possible.
 */
export function insertionTarget(document: BuilderDocument, selectedId: string, type: string): { parentId: string; index?: number } | undefined {
  const allowed = (parentId: string) => {
    const parents = widgetDef(type)?.parents;
    return !parents || parents.includes(document.widgets[parentId]?.type);
  };
  if (capacity(document, selectedId, type) > 0 && allowed(selectedId)) return { parentId: selectedId };
  // Page parts always go on the page.
  const page = pageOf(document, selectedId);
  if (isPart(type) && page && capacity(document, page.rootId, type) > 0) return { parentId: page.rootId };
  const parentId = parentOf(document, selectedId);
  if (parentId && capacity(document, parentId, type) > 0 && allowed(parentId)) {
    return { parentId, index: document.widgets[parentId].children.indexOf(selectedId) + 1 };
  }
  return undefined;
}

export type DropPosition = 'before' | 'after' | 'inside';
export type DropSource = { id: string } | { widgetType: string; newId: string; props?: Record<string, PropValue> };

/**
 * Plan a drag-and-drop: move an existing widget, or insert a new one from the palette,
 * before, after or inside a target. Returns undefined when the result would be invalid
 * (wrong parent type, no room, a cycle) or would change nothing.
 */
export function planDrop(document: BuilderDocument, source: DropSource, targetId: string, position: DropPosition): BuilderOperation[] | undefined {
  if (!document.widgets[targetId]) return undefined;
  let parentId: string | undefined;
  let index: number | undefined;
  if (position === 'inside') parentId = targetId;
  else {
    parentId = parentOf(document, targetId);
    if (!parentId) return undefined;
    const siblings = document.widgets[parentId].children.filter((child) => !('id' in source) || child !== source.id);
    index = siblings.indexOf(targetId) + (position === 'after' ? 1 : 0);
  }
  let operation: BuilderOperation;
  if ('id' in source) {
    if (source.id === targetId) return undefined;
    const current = parentOf(document, source.id);
    if (!current) return undefined;
    if (current === parentId) {
      const without = document.widgets[current].children.filter((child) => child !== source.id);
      const at = index ?? without.length;
      if (document.widgets[current].children.indexOf(source.id) === at) return undefined;
    }
    operation = { type: 'moveWidget', id: source.id, parentId, index };
  } else {
    const props = placementProps(document, source.widgetType, parentId, source.props);
    operation = { type: 'addWidget', id: source.newId, widgetType: source.widgetType, parentId, index, ...(props ? { props } : {}) };
  }
  const operations = operation.type === 'addWidget' ? [operation, ...starterOperations(operation.widgetType, operation.id)] : [operation];
  try {
    applyOperations(document, operations);
    return operations;
  } catch (error) {
    if (error instanceof BuilderError) return undefined;
    throw error;
  }
}

/** Children a widget starts with when inserted from the palette, as in the reference: a Page view gets three pages. */
const starters: Record<string, { widgetType: string; props?: Record<string, PropValue> }[]> = {
  PageView: ['#E8DEF8', '#D0BCFF', '#CCC2DC'].map((color) => ({ widgetType: 'Container', props: { color } })),
  TabBar: ['#F1F3F6', '#E8DEF8'].map((color) => ({ widgetType: 'Container', props: { color, height: 120 } })),
  FlippableCard: [{ widgetType: 'CardFront' }, { widgetType: 'CardBack' }],
  Expandable: [{ widgetType: 'ExpandableHeader' }, { widgetType: 'ExpandableCollapsed' }, { widgetType: 'ExpandableExpanded' }],
};

/** The addWidget operations for a palette insertion's starter children, with IDs derived from the new widget. */
export function starterOperations(widgetType: string, id: string): BuilderOperation[] {
  return (starters[widgetType] ?? []).map((starter, index) => ({ type: 'addWidget', id: `${id}-${index + 1}`, widgetType: starter.widgetType, parentId: id, ...(starter.props ? { props: starter.props } : {}) }));
}

/** Widget types that can wrap `id`, in registry order. */
export function wrapOptions(document: BuilderDocument, id: string, newId = 'wrap-probe'): string[] {
  if (!parentOf(document, id)) return [];
  return registry.filter((def) => def.children !== 'none' && def.type !== 'Scaffold').map((def) => def.type).filter((type) => {
    try {
      applyOperations(document, [{ type: 'wrapWidget', id, wrapperId: newId, widgetType: type }]);
      return true;
    } catch (error) {
      if (error instanceof BuilderError) return false;
      throw error;
    }
  });
}

/** Can `id` be replaced by its children here? */
export function canUnwrap(document: BuilderDocument, id: string): boolean {
  if (!parentOf(document, id) || !document.widgets[id]?.children.length) return false;
  try {
    applyOperations(document, [{ type: 'unwrapWidget', id }]);
    return true;
  } catch (error) {
    if (error instanceof BuilderError) return false;
    throw error;
  }
}

export type WidgetClipboard = { rootId: string; widgets: Record<string, Widget> };

/** Snapshot a widget subtree for copy and paste. */
export function copyTree(document: BuilderDocument, id: string): WidgetClipboard | undefined {
  if (!document.widgets[id] || !parentOf(document, id)) return undefined;
  const widgets: Record<string, Widget> = {};
  for (const entry of subtree(document, id)) {
    const widget = document.widgets[entry];
    widgets[entry] = structuredClone(widget);
  }
  return { rootId: id, widgets };
}

/** Paste into the selected container, or after the selection; every pasted widget gets a fresh ID. */
export function planPaste(document: BuilderDocument, clipboard: WidgetClipboard, selectedId: string, newId: () => string): { operations: BuilderOperation[]; rootId: string } | undefined {
  const map = new Map(Object.keys(clipboard.widgets).map((id) => [id, newId()]));
  const widgets = Object.fromEntries(Object.entries(clipboard.widgets).map(([id, widget]) => [
    map.get(id)!, { ...structuredClone(widget), children: widget.children.map((child) => map.get(child) ?? child) },
  ]));
  for (const widget of Object.values(widgets)) { remapWidgetSources(widget, map); delete widget.heroTag; }
  const rootId = map.get(clipboard.rootId)!;
  const type = clipboard.widgets[clipboard.rootId]?.type;
  if (!type) return undefined;
  const target = insertionTarget(document, selectedId, type);
  if (!target) return undefined;
  const operations: BuilderOperation[] = [{ type: 'insertTree', rootId, widgets, parentId: target.parentId, index: target.index }];
  try {
    applyOperations(document, operations);
    return { operations, rootId };
  } catch (error) {
    if (error instanceof BuilderError) return undefined;
    throw error;
  }
}
