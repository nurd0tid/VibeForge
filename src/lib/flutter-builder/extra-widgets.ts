// Widgets beyond Flutter's own catalog: charts, calendar, PIN code, signature, barcode, Markdown, data table, carousel
// and drag and drop. Their generated classes are in extra-dart.ts.
import type { PropDef, PropValue, WidgetDef } from './model.ts';

const unbounded = ['Row'] as const;
const color = (name: string, label: string, fallback: string | null = null): PropDef => ({ name, label, type: 'color', default: fallback, nullable: true });

/** Non-empty lines, trimmed. */
const lines = (value: PropValue) => String(value ?? '').split('\n').map((line) => line.trim());
export const textLines = (value: PropValue): string[] => { const all = lines(value); while (all.length && !all.at(-1)) all.pop(); return all; };

/** 1 to 50 numbers separated by spaces or commas, or undefined when invalid. */
export function seriesValues(value: PropValue): number[] | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  const parts = value.trim().split(/[\s,]+/).filter(Boolean);
  if (!parts.length || parts.length > 50) return undefined;
  const numbers = parts.map((part) => (/^-?(?:\d+\.?\d*|\.\d+)$/.test(part) ? Number(part) : NaN));
  return numbers.every((entry) => Number.isFinite(entry) && Math.abs(entry) <= 1e12) ? numbers : undefined;
}
/** Pie slice colors, one #RRGGBB or #RRGGBBAA per line, or undefined when one is invalid. */
export function sliceColors(value: PropValue): string[] | undefined {
  const colors = textLines(value);
  return colors.every((entry) => /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(entry)) ? colors : undefined;
}
/** The colors slices without their own take, in order and repeated. Same list as the generated PieChartView. */
export const slicePalette = ['#3F51B5', '#16A34A', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#EC4899', '#64748B'];

/** Table rows with their cells, which are separated by |. */
export const tableRows = (value: PropValue): string[][] => textLines(value).filter(Boolean).map((line) => line.split('|').map((cell) => cell.trim()));
/** Table rows with exactly one cell per column: missing cells are empty and extra ones are left out. */
export const fittedRows = (rows: PropValue, columns: PropValue): string[][] => tableRows(rows).map((row) => textLines(columns).map((_, index) => row[index] ?? ''));

/**
 * Fields of a widget that do not match each other. A warning rather than an error, because two fields
 * can only be changed one after the other.
 */
export function extraMismatch(type: string, props: Record<string, PropValue>): string | undefined {
  if (type === 'BarChart' || type === 'PieChart') {
    const count = seriesValues(props.values)?.length ?? 0;
    if (textLines(props.labels).length > count) return 'There are more labels than values. The extra labels are not shown.';
    if (type === 'PieChart' && (sliceColors(props.colors)?.length ?? 0) > count) return 'There are more slice colors than values. The extra colors are not used.';
  }
  if (type === 'DataTable') {
    const columns = textLines(props.columns).length;
    const rows = tableRows(props.rows);
    const bad = rows.findIndex((row) => row.length !== columns);
    if (bad >= 0) return `Row ${bad + 1} of the data table has ${rows[bad].length} cells for ${columns} columns. Separate cells with |.`;
  }
  return undefined;
}

/** A real calendar date written yyyy-mm-dd. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Bar and space widths of the Code 128 symbols 0 to 106. Same table as the generated BarcodeView. */
const code128 = '212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221'
  + '223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321'
  + '112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131'
  + '311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114'
  + '122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141'
  + '2141214121211111431113411311411141131143114111134113111131411141313111414111312114122112142112322331112';
/** Code 128 (set B) widths in modules starting with a bar, or undefined when the text cannot be encoded. */
export function barcodeWidths(data: string): number[] | undefined {
  if (!data || /[^\x20-\x7e]/.test(data)) return undefined;
  const symbols = [104, ...[...data].map((char) => char.charCodeAt(0) - 32)];
  const sum = symbols.reduce((total, symbol, index) => total + symbol * Math.max(1, index), 0);
  return [...symbols, sum % 103, 106].flatMap((symbol) => [...code128.slice(symbol * 6, symbol === 106 ? undefined : symbol * 6 + 6)].map(Number));
}

const series = (fallback: string): PropDef => ({ name: 'values', label: 'Values', type: 'string', default: fallback });
const labels = (fallback: string): PropDef => ({ name: 'labels', label: 'Labels (one per line)', type: 'text', default: fallback });
const semanticLabel: PropDef = { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: '' };

export const extraWidgets: readonly WidgetDef[] = [
  {
    type: 'BarChart', label: 'Bar chart', category: 'Base', children: 'none', description: 'Bars from a zero baseline, with labels and optional values.', excludedParents: unbounded, ownWidth: 'width',
    props: [
      series('12 18 9 24 16'), labels('Mon\nTue\nWed\nThu\nFri'),
      { name: 'width', label: 'Width', type: 'number', default: null, nullable: true, min: 1, max: 100_000 },
      { name: 'height', label: 'Height', type: 'number', default: 200, min: 1, max: 100_000 },
      { ...color('barColor', 'Bar color', '#3F51B5'), nullable: false },
      { name: 'barShare', label: 'Bar width (0 to 1 of its slot)', type: 'number', default: 0.6, min: 0.05, max: 1 },
      { name: 'borderRadius', label: 'Bar corner radius', type: 'number', default: 4, min: 0, max: 1000 },
      { name: 'showValues', label: 'Show values', type: 'boolean', default: false },
      { name: 'valuePrefix', label: 'Value prefix', type: 'string', default: '' },
      { name: 'decimals', label: 'Value decimals', type: 'number', default: 0, min: 0, max: 6, integer: true },
      semanticLabel,
    ],
    check: (props) => (seriesValues(props.values) ? undefined : 'Bar chart Values are 1 to 50 numbers separated by spaces or commas, such as 12 18 9.')
      ?? (String(props.valuePrefix).length > 8 ? 'A value prefix has at most 8 characters, such as $.' : undefined),
  },
  {
    type: 'PieChart', label: 'Pie chart', category: 'Base', children: 'none', description: 'Shares of a whole as slices or a donut, with a legend.',
    props: [
      series('45 30 25'), labels('Stocks\nFunds\nCash'),
      { name: 'colors', label: 'Slice colors (one per line)', type: 'text', default: '' },
      { name: 'diameter', label: 'Diameter', type: 'number', default: 160, min: 1, max: 10_000 },
      { name: 'hole', label: 'Hole (0 pie to 0.95 thin donut)', type: 'number', default: 0, min: 0, max: 0.95 },
      { name: 'showLegend', label: 'Show legend', type: 'boolean', default: true },
      semanticLabel,
    ],
    check: (props) => {
      const values = seriesValues(props.values);
      if (!values || values.some((value) => value < 0) || !values.some((value) => value > 0)) return 'Pie chart Values are 1 to 50 numbers from 0 up, with at least one above 0, such as 45 30 25.';
      return sliceColors(props.colors) ? undefined : 'Slice colors are written #RRGGBB or #RRGGBBAA, one per line.';
    },
  },
  {
    type: 'Barcode', label: 'Barcode', category: 'Base', children: 'none', description: 'A Code 128 barcode of a text or number.',
    props: [
      { name: 'data', label: 'Barcode value', type: 'string', default: 'VF-2026', bindable: true },
      { name: 'width', label: 'Width', type: 'number', default: 240, min: 1, max: 10_000 },
      { name: 'height', label: 'Height', type: 'number', default: 80, min: 1, max: 10_000 },
      { name: 'showText', label: 'Show value under the bars', type: 'boolean', default: true },
      { ...color('color', 'Bar color', '#000000'), nullable: false },
      { ...color('backgroundColor', 'Background color', '#FFFFFF'), nullable: false },
    ],
    check: (props) => (barcodeWidths(String(props.data)) && String(props.data).length <= 80 ? undefined : 'A barcode value is 1 to 80 letters, digits, spaces or symbols without accents.'),
  },
  {
    type: 'Markdown', label: 'Markdown', category: 'Base', children: 'none', description: 'Formatted text: headings, lists, quotes, code, bold, italic and links.', excludedParents: unbounded,
    props: [
      { name: 'data', label: 'Markdown', type: 'text', default: '# Heading\nSome **bold** and *italic* text.\n\n- First\n- Second', bindable: true },
      { name: 'fontSize', label: 'Font size', type: 'number', default: 14, min: 1, max: 1000 },
      color('color', 'Text color'), color('linkColor', 'Link color'),
      { name: 'selectable', label: 'Selectable text', type: 'boolean', default: false },
    ],
  },
  {
    type: 'DataTable', label: 'Data table', category: 'Base', children: 'none', description: 'Columns and rows of text with sorting, scrolled sideways when wide.', excludedParents: unbounded,
    props: [
      { name: 'columns', label: 'Columns (one per line)', type: 'text', default: 'Name\nQuantity\nPrice' },
      { name: 'rows', label: 'Rows (cells separated by |)', type: 'text', default: 'Tea | 12 | $4.50\nCoffee | 7 | $6.00\nJuice | 20 | $3.25' },
      { name: 'sortable', label: 'Sort by tapping a heading', type: 'boolean', default: true },
      color('headingColor', 'Heading color'), color('stripeColor', 'Every second row color'),
      { name: 'rowHeight', label: 'Row height', type: 'number', default: 48, min: 16, max: 1000 },
      { name: 'columnSpacing', label: 'Column spacing', type: 'number', default: 24, min: 0, max: 1000 },
      { name: 'fontSize', label: 'Font size', type: 'number', default: 14, min: 1, max: 1000 },
    ],
    check: (props) => {
      const columns = textLines(props.columns);
      if (!columns.length || columns.length > 20 || columns.some((column) => !column)) return 'A data table has 1 to 20 columns, one name per line.';
      return tableRows(props.rows).length > 200 ? 'A data table has at most 200 fixed rows.' : undefined;
    },
  },
  {
    type: 'Carousel', label: 'Carousel', category: 'Layout', children: 'many', description: 'Swipeable pages that show part of their neighbours, with optional autoplay.', excludedParents: unbounded,
    props: [
      { name: 'height', label: 'Height', type: 'number', default: 200, min: 1, max: 100_000 },
      { name: 'viewportFraction', label: 'Page width (0.1 to 1 of the carousel)', type: 'number', default: 0.8, min: 0.1, max: 1 },
      { name: 'initialPage', label: 'Initial page', type: 'number', default: 0, min: 0, max: 1000, integer: true },
      { name: 'enlargeCenter', label: 'Enlarge the center page', type: 'boolean', default: true },
      { name: 'loop', label: 'Repeat without end', type: 'boolean', default: true },
      { name: 'autoPlay', label: 'Autoplay every (ms)', type: 'number', default: null, nullable: true, min: 500, max: 600_000, integer: true },
    ],
  },
  {
    type: 'SwipeableStack', label: 'Swipeable stack', category: 'Layout', children: 'many', description: 'Cards on top of each other. The front one is swiped away to the left or right.', excludedParents: unbounded,
    props: [
      { name: 'height', label: 'Height', type: 'number', default: 320, min: 1, max: 100_000 },
      { name: 'visibleCards', label: 'Cards shown at once', type: 'number', default: 3, min: 1, max: 10, integer: true },
      { name: 'threshold', label: 'Drag needed (0.05 to 1 of the width)', type: 'number', default: 0.3, min: 0.05, max: 1 },
      { name: 'loop', label: 'Start again after the last card', type: 'boolean', default: false },
    ],
  },
  {
    type: 'StickyHeader', label: 'Sticky header', category: 'Layout', children: 'many', description: 'Its first child stays at the top of a List view or Scroll view until the other children have scrolled past.', excludedParents: unbounded,
    props: [],
  },
  {
    type: 'Calendar', label: 'Calendar', category: 'Form', children: 'none', description: 'A month to pick a day from. Its value is a date such as 2026-12-18.', excludedParents: unbounded,
    props: [
      { name: 'initialValue', label: 'Initial date (yyyy-mm-dd)', type: 'string', default: '', bindable: true },
      { name: 'mondayFirst', label: 'Week starts on Monday', type: 'boolean', default: true },
      color('selectedColor', 'Selected day color'), color('textColor', 'Text color'),
    ],
    check: (props) => (props.initialValue === '' || isIsoDate(props.initialValue) ? undefined : 'Calendar Initial date is a real date written yyyy-mm-dd, such as 2026-12-18, or empty.'),
  },
  {
    type: 'PinCode', label: 'PIN code', category: 'Form', children: 'none', description: 'One field per digit for a one-time code or PIN.', excludedParents: unbounded,
    props: [
      { name: 'length', label: 'Number of fields', type: 'number', default: 6, min: 1, max: 12, integer: true },
      { name: 'initialValue', label: 'Initial code', type: 'string', default: '', bindable: true },
      { name: 'digitsOnly', label: 'Digits only', type: 'boolean', default: true },
      { name: 'obscure', label: 'Hide the code', type: 'boolean', default: false },
      { name: 'autofocus', label: 'Focus when shown', type: 'boolean', default: false },
      { name: 'shape', label: 'Field shape', type: 'enum', default: 'box', options: ['box', 'underline', 'circle'] },
      { name: 'size', label: 'Largest field size', type: 'number', default: 48, min: 8, max: 1000 },
      { name: 'spacing', label: 'Spacing', type: 'number', default: 8, min: 0, max: 1000 },
      { name: 'fontSize', label: 'Font size', type: 'number', default: 20, min: 1, max: 1000 },
      color('activeColor', 'Active field color'), color('borderColor', 'Border color'),
      { name: 'semanticLabel', label: 'Accessibility label', type: 'string', default: 'PIN code' },
    ],
    check: (props) => (String(props.initialValue).length > Number(props.length) ? 'PIN code Initial code is longer than its number of fields.'
      : props.digitsOnly === true && /\D/.test(String(props.initialValue)) ? 'PIN code Initial code has only digits while Digits only is on.' : undefined),
  },
  {
    type: 'Signature', label: 'Signature', category: 'Form', children: 'none', description: 'An area to sign in. Its value is true once signed.', excludedParents: unbounded,
    props: [
      { name: 'height', label: 'Height', type: 'number', default: 160, min: 1, max: 10_000 },
      { ...color('penColor', 'Pen color', '#000000'), nullable: false },
      { name: 'penWidth', label: 'Pen width', type: 'number', default: 3, min: 0.5, max: 100 },
      { ...color('backgroundColor', 'Background color', '#FFFFFF'), nullable: false },
      { ...color('borderColor', 'Border color', '#79747E'), nullable: false },
      { name: 'borderRadius', label: 'Corner radius', type: 'number', default: 8, min: 0, max: 10_000 },
      { name: 'clearLabel', label: 'Clear button (empty for none)', type: 'string', default: 'Clear' },
    ],
  },
  {
    type: 'Draggable', label: 'Draggable', category: 'Layout', children: 'one', description: 'Lets the user drag its child, with a value, onto a Drag target.',
    props: [
      { name: 'data', label: 'Value it carries', type: 'string', default: 'item', bindable: true },
      { name: 'longPress', label: 'Start dragging on long press', type: 'boolean', default: false },
      { name: 'dragOpacity', label: 'Opacity left behind while dragging', type: 'number', default: 0.3, min: 0, max: 1 },
    ],
  },
  {
    type: 'DragTarget', label: 'Drag target', category: 'Layout', children: 'one', description: 'Receives a Draggable. Its value is what was dropped last.',
    props: [
      { name: 'accepts', label: 'Accepted values (one per line, empty for any)', type: 'text', default: '' },
      color('hoverColor', 'Outline while hovering', '#3F51B5'),
    ],
  },
];
