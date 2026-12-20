// Flutter Builder state variables, property bindings and action lists.
// Pure and type-only coupled to the model, so the model can validate with it without an import cycle.
import type { BuilderDocument, Page, PropDef, Widget } from './model.ts';
import type { ApiCall } from './api.ts';
import { environmentVariables } from './environments.ts';
import { authProvider, authVariables } from './backend.ts';
import { isIsoDate } from './extra-widgets.ts';
import { fieldOf, fieldTypeAt, isCustomType, isDataType, isEnumType, isListType, itemTypeOf, typeExists, typeLabel, valueProblem } from './data-types.ts';

export const varTypes = ['String', 'int', 'double', 'bool', 'Color'] as const;
/** Types a JSON response or request value can have: colors are app values, not API data. */
export const apiTypes = ['String', 'int', 'double', 'bool'] as const;
export type ApiType = (typeof apiTypes)[number];
/** A Color value: #RRGGBB or #RRGGBBAA, the form color properties use. */
export const colorValue = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** A plain type, or a custom type of the app by ID: an enum or a record (see data-types.ts). `list:` is only the type of a record's field. */
export type VarType = (typeof varTypes)[number] | `enum:${string}` | `data:${string}` | `list:${string}`;
export type Scalar = string | number | boolean;
/**
 * `required` is only on page parameters: every Navigate action to the page must pass a value.
 * `persisted` is only on app state: the value is saved on the device and restored when the app starts.
 * `constant` is only on app state too: a compile-time constant that no action can change.
 */
export type StateVariable = { name: string; type: VarType; initial: Scalar; required?: true; persisted?: true; constant?: true };
/** `page` is the own state of the page or component being edited; `param` is a read-only component parameter; `auth` the signed-in user. */
export type VarScope = 'page' | 'app' | 'param' | 'auth' | 'env';
/** `field` reads one field of a record variable, such as `address.city`. */
export type VarRef = { scope: VarScope; name: string; field?: string };
/**
 * A fixed value, a state variable, the current value of an input widget on the same page, or an earlier action's output.
 * An API call output is read through one of its fields: succeeded, statusCode, body or a JSON path name.
 */
export type ValueSource = { literal: Scalar } | { variable: VarRef } | { widget: string } | { output: string; field?: string } | ItemField | FunctionCall;
/** The result of a custom code function, by ID, with a value for each parameter it takes (none a function call). */
export type FunctionCall = { function: string; args: Record<string, ValueSource> };
/** A field of the current item of a repeating ancestor, read with a JSON path relative to the item. */
export type ItemField = { item: string; path: string; type: VarType };
/** An action output is a plain value (a confirm dialog's bool) or the response of an API call, by call ID. */
export type OutputType = VarType | { call: string };
/** Fields every API response output has, next to its JSON paths. */
export const responseFields = { succeeded: 'bool', statusCode: 'int', body: 'String', errorMessage: 'String' } as const satisfies Record<string, VarType>;

/** The type of one field of a call's response output, or undefined when it has no such field. */
export function responseFieldType(call: ApiCall, field: string): VarType | undefined {
  // A JSON path may share the name errorMessage, which responses gained later; the path wins.
  if (Object.hasOwn(responseFields, field) && !call.paths.some((path) => path.name === field)) return responseFields[field as keyof typeof responseFields];
  const type = call.paths.find((path) => path.name === field)?.type;
  return type === 'List' ? undefined : type;
}
/** The last three change a list field of a record. */
export const updateOperations = ['set', 'increment', 'decrement', 'toggle', 'addItem', 'removeItem', 'clear'] as const;
export const listOperations: readonly string[] = ['addItem', 'removeItem', 'clear'];
export type UpdateOperation = (typeof updateOperations)[number];
export const comparisons = ['==', '!=', '<', '<=', '>', '>=', 'isEmpty', 'isNotEmpty'] as const;
export type Comparison = (typeof comparisons)[number];
export const comparisonLabels: Record<Comparison, string> = {
  '==': 'Equal to', '!=': 'Not equal to', '<': 'Less than', '<=': 'Less than or equal to', '>': 'Greater than', '>=': 'Greater than or equal to',
  isEmpty: 'Is empty', isNotEmpty: 'Is not empty',
};
/** One comparison. The left side is a variable or a widget value; the right side is absent for the empty checks. */
export type Term = { left: ValueSource; op: Comparison; right?: ValueSource };
export type Condition = { combine: 'and' | 'or'; terms: Term[] };
export type Action =
  /**
   * `args` passes values to the target page's parameters by name. `allowBack: false` is the reference's Allow Back
   * Navigation turned off: the target replaces the whole back stack, as a tab switch does.
   */
  | { type: 'navigate'; page: string; args?: Record<string, ValueSource>; allowBack?: false }
  /** Builds the current route and page parameters as a URL string for sharing or later navigation. */
  | { type: 'generateCurrentPageLink'; output: string }
  /** Invokes an explicitly named native MethodChannel; unsupported targets return a visible status string. */
  | { type: 'methodChannel'; channel: string; method: string; output: string }
  | { type: 'back' }
  /** Open the page's start or end drawer, or close any open drawer. */
  | { type: 'openDrawer' } | { type: 'openEndDrawer' } | { type: 'closeDrawers' }
  | { type: 'updateState'; target: VarRef; operation: UpdateOperation; value?: ValueSource }
  | { type: 'snackBar'; message: ValueSource }
  | { type: 'alertDialog'; title: ValueSource; message: ValueSource; dismiss: string }
  /** Waits for the user's choice; later actions read it as a bool output (true when confirmed). */
  | { type: 'confirmDialog'; title: ValueSource; message: ValueSource; cancel: string; confirm: string; output: string }
  | { type: 'condition'; condition: Condition; then: Action[]; else: Action[] }
  /** Stops the remaining actions when any field in the Form is invalid, showing each field's error. */
  | { type: 'validateForm'; form: string }
  | { type: 'setFormField'; widget: string; value: ValueSource }
  | { type: 'resetFormField'; widget: string }
  /** Animates a Page view on the same page: next, previous, first, last, or to `index` (clamped to its pages). */
  | { type: 'controlPageView'; widget: string; operation: PageViewOperation; index?: ValueSource }
  /** Starts, stops or resets a Timer on the same page. Start does nothing while running, Stop only while running. */
  | { type: 'controlTimer'; widget: string; operation: TimerOperation }
  // Native haptic feedback (HapticFeedback in package:flutter/services.dart); a no-op where the device has none.
  | { type: 'haptic'; style: HapticStyle }
  /** Switch the app to one of its languages, or to the device's when empty; the choice is remembered. */
  | { type: 'setLanguage'; language: string }
  /** Opens the date or time picker and waits; the output is `yyyy-mm-dd` or `HH:mm`, or empty text when cancelled. */
  | { type: 'pickDate'; pick: 'date' | 'time'; initial: ValueSource; output: string }
  /** Runs `actions` once for each item of a List path of an earlier API call; they read the item's fields by JSON path. */
  /** `index` names the item's position from 0, which the actions read like an earlier output. */
  | { type: 'loop'; list: { output: string; field: string }; item: string; index?: string; actions: Action[] }
  /** Runs every branch at the same time and waits for all of them. Outputs of a branch stay inside it. */
  | { type: 'parallel'; branches: Action[][] }
  /** Plays, reverses or resets the animation of a widget on the same page. */
  | { type: 'animate'; widget: string; operation: AnimateOperation }
  /** Sends a request and waits for it; later actions read the response output's fields. Values left out use the variable's default. */
  | { type: 'apiCall'; call: string; args: Record<string, ValueSource>; output: string }
  /** Inside a component: runs the actions its instance defines for this callback, and waits for them. */
  | { type: 'callback'; name: string; args: Record<string, ValueSource> }
  /** Runs an action block and waits for it; a block that returns a value sets `output`. Values left out use the parameter's default. */
  | { type: 'actionBlock'; block: string; args: Record<string, ValueSource>; output?: string }
  /** Runs a developer-written Dart function and waits for it; a function that returns a value sets `output`. */
  | { type: 'customAction'; action: string; args: Record<string, ValueSource>; output?: string };
/**
 * A reusable action list, the reference's Action Block, at App level (on the document), Page level or Component level.
 * Its parameters reach its actions as outputs; `returns` is one typed value read after the actions finish.
 */
export type ActionBlock = { id: string; name: string; params?: StateVariable[]; actions: Action[]; returns?: { type: VarType; value: ValueSource } };
export const MAX_ACTION_BLOCKS = 50;
export const MAX_BLOCK_PARAMS = 20;
/** The App level as a page with nothing on it, so app blocks can use only app state, navigation, dialogs and API calls. */
export const appLevel = (): Page => ({ id: '', name: 'App level', route: '', rootId: '' });
/** The block an action can run from a page or component: its own blocks first, then App level blocks. */
export function findBlock(document: BuilderDocument, page: Page, id: string): { block: ActionBlock; app: boolean } | undefined {
  const own = page.actionBlocks?.find((candidate) => candidate.id === id);
  if (own) return { block: own, app: false };
  const app = document.actionBlocks?.find((candidate) => candidate.id === id);
  return app && { block: app, app: true };
}
/** Every action block in the app: App level, then each page's and each component's. */
export const allBlocks = (document: BuilderDocument): ActionBlock[] => [
  ...(document.actionBlocks ?? []), ...document.pages.flatMap((page) => page.actionBlocks ?? []), ...(document.components ?? []).flatMap((component) => component.actionBlocks ?? []),
];
/** An action parameter of a component: its instance defines the actions, which read the arguments as outputs. */
export type ComponentCallback = { name: string; params?: { name: string; type: VarType }[] };
export const MAX_CALLBACKS = 20;
export const MAX_CALLBACK_PARAMS = 8;
export const MAX_SLOTS = 10;
export type ActionType = Action['type'];
export const pageViewOperations = ['next', 'previous', 'first', 'last', 'jump'] as const;
export type PageViewOperation = typeof pageViewOperations[number];
export const pageViewOperationLabels: Record<PageViewOperation, string> = { next: 'Next page', previous: 'Previous page', first: 'First page', last: 'Last page', jump: 'Go to page index' };
export const hapticStyles = ['light', 'medium', 'heavy', 'selection', 'vibrate'] as const;
export type HapticStyle = typeof hapticStyles[number];
export const hapticStyleLabels: Record<HapticStyle, string> = { light: 'Light impact', medium: 'Medium impact', heavy: 'Heavy impact', selection: 'Selection click', vibrate: 'Vibrate' };
export const animateOperations = ['play', 'reverse', 'reset'] as const;
export type AnimateOperation = typeof animateOperations[number];
export const animateOperationLabels: Record<AnimateOperation, string> = { play: 'Play from the start', reverse: 'Play backwards', reset: 'Go back to the start' };
export const MAX_BRANCHES = 5;
/** The action lists nested inside an action. */
export const nestedActions = (action: Action): Action[][] => (action.type === 'condition' ? [action.then, action.else] : action.type === 'loop' ? [action.actions] : action.type === 'parallel' ? action.branches : []);
export const timerOperations = ['start', 'stop', 'reset'] as const;
export type TimerOperation = typeof timerOperations[number];
export const timerOperationLabels: Record<TimerOperation, string> = { start: 'Start timer', stop: 'Stop timer', reset: 'Reset timer' };
/** A property shown from a field of the current item of a repeating ancestor (`$.name` of `user`). */
export type ItemBinding = ItemField;
/** Repeat a widget's single child for each item of an API call's List path, loaded when the page shows. */
export type WidgetQuery = {
  call: string; args: Record<string, ValueSource>; path: string; item: string;
  /** Repeat for a list field of a record instead of an API call, which is then empty. The items are the list's own values. */
  list?: VarRef;
  /** Infinite scroll: load the list page by page as the user reaches its end (List view, Grid view and Page view). */
  infinite?: true;
  /** Call variables that receive the reference's paging values for each request instead of a value from `args`. */
  paging?: Record<string, PagingSource>;
  /** Pull to refresh (List view and Grid view): reload from the first page, keeping the items if the request fails. */
  refresh?: true;
};
/** Next page index counts loaded pages from 0; loaded items counts items so far; a last response field reads the previous page (a cursor). */
export type PagingSource = 'nextPageIndex' | 'loadedItems' | { lastResponse: string };
export const pagedTypes = ['ListView', 'GridView', 'PageView'];
export const refreshableTypes = ['ListView', 'GridView'];
/** Widgets that can generate their children from a list. */
export const repeatableTypes = ['Column', 'Row', 'ListView', 'GridView', 'Wrap', 'PageView'];
/** Widgets that keep their own State field, so they cannot be repeated per item yet. */
export const statefulTypes = ['TextField', 'Switch', 'SwitchListTile', 'Checkbox', 'CheckboxListTile', 'Slider', 'CountController', 'RatingBar', 'Dropdown', 'RadioButton', 'ChoiceChips', 'CheckboxGroup', 'Form', 'PageView', 'Carousel', 'Timer', 'Calendar', 'PinCode', 'Signature', 'DragTarget'];
export const actionLabels: Record<ActionType, string> = {
  navigate: 'Navigate to page', generateCurrentPageLink: 'Generate current page link', methodChannel: 'Call native method channel', back: 'Navigate back', openDrawer: 'Open drawer', openEndDrawer: 'Open end drawer', closeDrawers: 'Close drawers', updateState: 'Update state', snackBar: 'Show snack bar', alertDialog: 'Show alert dialog', confirmDialog: 'Show confirm dialog', condition: 'Conditional (if / else)',
  validateForm: 'Validate form', setFormField: 'Set form field', resetFormField: 'Reset form field', apiCall: 'API call', callback: 'Execute callback', controlPageView: 'Control page view', controlTimer: 'Start, stop or reset timer', haptic: 'Haptic feedback', setLanguage: 'Set app language', pickDate: 'Pick a date or time', loop: 'Loop over a list', parallel: 'Run in parallel', animate: 'Widget animation',
  actionBlock: 'Execute action block', customAction: 'Run custom code action',
};
/** Widgets a Reset form field action can restore: every input, including the checkbox group. */
export const resettableTypes = ['TextField', 'Switch', 'SwitchListTile', 'Checkbox', 'CheckboxListTile', 'Slider', 'CountController', 'RatingBar', 'Dropdown', 'RadioButton', 'ChoiceChips', 'CheckboxGroup', 'Calendar', 'PinCode', 'Signature', 'DragTarget'];
const choiceTypes = ['Dropdown', 'RadioButton', 'ChoiceChips'];

/** The value type an input widget exposes to actions and conditions. */
export const widgetValueTypes: Record<string, VarType> = {
  TextField: 'String', Switch: 'bool', SwitchListTile: 'bool', Checkbox: 'bool', CheckboxListTile: 'bool', Slider: 'double', CountController: 'int', RatingBar: 'double', Dropdown: 'String', RadioButton: 'String', ChoiceChips: 'String',
  PageView: 'int', Carousel: 'int', Timer: 'int', Calendar: 'String', PinCode: 'String', Signature: 'bool', DragTarget: 'String',
};
/** Widgets whose value a Set form field action can change; a Page view moves with Control page view instead. */
export const settableTypes = Object.keys(widgetValueTypes).filter((type) => !['PageView', 'Carousel', 'Timer', 'Signature', 'DragTarget'].includes(type));
/**
 * Layout and display widgets that can take tap, double tap and long press actions, like the reference's actions on any widget. The
 * generated code wraps them in a GestureDetector with button semantics.
 */
export const tappableTypes = ['Container', 'Card', 'Row', 'Column', 'Stack', 'Text', 'Icon', 'Image', 'VectorPath', 'Padding', 'Align', 'Center', 'SizedBox'] as const;
export const gestureTriggers = ['onTap', 'onDoubleTap', 'onLongPress'] as const;
/**
 * Events a placed component runs actions on: its callbacks, and On tap on the whole instance unless a callback is
 * already named onTap. The generated instance is then a button-like tap target, like a tappable layout widget.
 */
export const instanceTriggers = (component: { callbacks?: ComponentCallback[] }): string[] => {
  const names = (component.callbacks ?? []).map((callback) => callback.name);
  return names.includes('onTap') ? names : [...names, 'onTap'];
};
/** True when an instance's On tap is the whole-instance tap rather than a callback of the component. */
export const instanceTap = (component: { callbacks?: ComponentCallback[] }) => !(component.callbacks ?? []).some((callback) => callback.name === 'onTap');
/** Events each widget type can run actions on. */
export const widgetTriggers: Record<string, readonly string[]> = {
  ...Object.fromEntries(tappableTypes.map((type) => [type, gestureTriggers])),
  Button: ['onTap'], FloatingActionButton: ['onTap'], AppBarAction: ['onTap'], MouseRegion: ['onMouseEnter', 'onMouseExit'], TextField: ['onChanged', 'onSubmitted'], CheckboxGroup: ['onChanged'],
  ...Object.fromEntries(Object.keys(widgetValueTypes).filter((type) => type !== 'TextField' && type !== 'Timer').map((type) => [type, ['onChanged']])),
  Timer: ['onTimerEnd'], PinCode: ['onChanged', 'onCompleted'], DragTarget: ['onAccept'], SwipeableStack: ['onSwipeLeft', 'onSwipeRight'],
};
export const pageTriggers = ['onLoad', 'onResume', 'onPause'] as const;
export const triggerLabels: Record<string, string> = { onTap: 'On tap', onDoubleTap: 'On double tap', onResume: 'On app resume', onPause: 'On app pause', onLongPress: 'On long press', onCompleted: 'On completed', onAccept: 'On drop', onSwipeLeft: 'On swipe left', onSwipeRight: 'On swipe right', onChanged: 'On change', onSubmitted: 'On submit', onLoad: 'On page load', onMouseEnter: 'On mouse enter', onMouseExit: 'On mouse exit', onTimerEnd: 'On timer end' };
export const MAX_ACTIONS = 100;
export const MAX_VARIABLES = 200;
export const MAX_ACTION_DEPTH = 8;
export const MAX_TERMS = 10;

export const namePattern = /^[a-z][A-Za-z0-9]{0,63}$/;
// Dart reserved words plus names the generated State class already uses.
export const reserved = new Set([
  'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch', 'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do',
  'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'function', 'get', 'hide', 'if',
  'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'of', 'on', 'operator', 'part', 'required', 'rethrow', 'return',
  'sealed', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'type', 'typedef', 'var', 'void', 'when', 'while', 'with', 'yield',
  'context', 'widget', 'mounted', 'setState', 'build', 'dispose', 'initState', 'key', 'instance', 'reset', 'hashCode', 'runtimeType', 'toString', 'noSuchMethod',
  'addListener', 'removeListener', 'notifyListeners', 'hasListeners', 'routeName', 'createState',
]);

export const isReservedName = (name: string) => reserved.has(name);

export function variablesOf(document: BuilderDocument, scope: VarScope, page?: Page): StateVariable[] {
  if (scope === 'auth') return authProvider(document) ? authVariables : [];
  if (scope === 'env') return environmentVariables(document);
  return (scope === 'app' ? document.appState : scope === 'param' ? page?.params : page?.state) ?? [];
}

export function findVariable(document: BuilderDocument, ref: VarRef, page?: Page): StateVariable | undefined {
  const variable = variablesOf(document, ref.scope, page).find((candidate) => candidate.name === ref.name);
  return variable && ref.field ? fieldOf(document, variable, ref.field) : variable;
}

/** Variable types a property can be bound to, or none when the property cannot be bound. */
export function bindableTypes(prop: PropDef): readonly (typeof varTypes)[number][] {
  if (!prop.bindable) return [];
  if (prop.type === 'string' || prop.type === 'text') return varTypes.filter((type) => type !== 'Color');
  if (prop.type === 'color') return ['Color'];
  if (prop.type === 'number') return prop.integer ? ['int'] : ['int', 'double'];
  if (prop.type === 'boolean') return ['bool'];
  return [];
}

/** Can a property be bound to a variable of this type? Text also shows the name of an enum value. */
export function bindableTo(prop: PropDef, type: VarType): boolean {
  const types: readonly string[] = bindableTypes(prop);
  return types.includes(type) || (types.includes('String') && assignable(type, 'String'));
}

/** Does a value fit a plain type? Custom types are checked with the document (valueProblem). */
export function scalarFits(type: VarType, value: unknown): value is Scalar {
  if (isCustomType(type)) return false;
  if (type === 'String') return typeof value === 'string' && value.length <= 2048;
  if (type === 'int') return Number.isSafeInteger(value);
  if (type === 'double') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'Color') return typeof value === 'string' && colorValue.test(value);
  return typeof value === 'boolean';
}

export const defaultValue = (type: VarType): Scalar => (type === 'String' ? '' : type === 'bool' ? false : type === 'Color' ? '#000000' : 0);

/** Parse what a person typed into an initial-value field. */
export function parseScalar(type: VarType, raw: string): Scalar | undefined {
  if (type === 'String') return raw;
  if (type === 'bool') return raw === 'true' ? true : raw === 'false' ? false : undefined;
  if (type === 'Color') { const hex = raw.trim(); return colorValue.test(hex) ? hex : undefined; }
  if (raw.trim() === '') return undefined;
  const value = Number(raw);
  return scalarFits(type, value) ? value : undefined;
}

/** Validate a component's callbacks: unique lowercase names, typed parameters, no clash with its parameters and state. */
export function checkCallbacks(callbacks: unknown, where: string, taken: Set<string>, fail: (message: string) => never, kind: 'Callback' | 'Widget builder' = 'Callback', types?: BuilderDocument): ComponentCallback[] {
  const lower = kind.toLowerCase();
  if (callbacks === undefined) return [];
  if (!Array.isArray(callbacks) || callbacks.length > MAX_CALLBACKS) fail(`${where} can have at most ${MAX_CALLBACKS} ${lower}s.`);
  const names = new Set<string>();
  for (const callback of callbacks as ComponentCallback[]) {
    if (!callback || typeof callback !== 'object' || Object.keys(callback).some((key) => key !== 'name' && key !== 'params')) fail(`${where} has an invalid ${lower}.`);
    if (typeof callback.name !== 'string' || !namePattern.test(callback.name)) fail(`${kind} names start with a lowercase letter and use only letters and digits (${String(callback.name)}).`);
    if (reserved.has(callback.name)) fail(`${callback.name} is reserved in Dart or in generated code. Choose another ${lower} name.`);
    if (names.has(callback.name) || taken.has(callback.name)) fail(`${where} already uses the name ${callback.name}.`);
    names.add(callback.name);
    const params = callback.params ?? [];
    if (!Array.isArray(params) || params.length > MAX_CALLBACK_PARAMS) fail(`${kind} ${callback.name} can pass at most ${MAX_CALLBACK_PARAMS} values.`);
    const seen = new Set<string>();
    for (const param of params) {
      if (!param || typeof param !== 'object' || Object.keys(param).some((key) => key !== 'name' && key !== 'type')) fail(`${kind} ${callback.name} has an invalid value.`);
      if (typeof param.name !== 'string' || !namePattern.test(param.name) || reserved.has(param.name)) fail(`${kind} ${callback.name} value names start with a lowercase letter, use only letters and digits, and are not reserved (${String(param.name)}).`);
      if (seen.has(param.name)) fail(`${kind} ${callback.name} already passes a value named ${param.name}.`);
      seen.add(param.name);
      if (typeof param.type !== 'string' || isListType(param.type) || !(types ? typeExists(types, param.type) : (varTypes as readonly string[]).includes(param.type))) fail(`${kind} ${callback.name} value ${param.name} has an unsupported type.`);
    }
  }
  return callbacks as ComponentCallback[];
}

/** A component's child widgets (slots): names an instance fills with its own widget. */
export function checkSlots(slots: unknown, where: string, taken: Set<string>, fail: (message: string) => never): string[] {
  if (slots === undefined) return [];
  if (!Array.isArray(slots) || !slots.length || slots.length > MAX_SLOTS) fail(`${where} can have 1–${MAX_SLOTS} child widgets; leave an empty list out.`);
  const names = new Set<string>();
  for (const name of slots as unknown[]) {
    if (typeof name !== 'string' || !namePattern.test(name)) fail(`Child widget names start with a lowercase letter and use only letters and digits (${String(name)}).`);
    if (reserved.has(name as string)) fail(`${name} is reserved in Dart or in generated code. Choose another child widget name.`);
    if (names.has(name as string) || taken.has(name as string)) fail(`${where} already uses the name ${name}.`);
    names.add(name as string);
  }
  return slots as string[];
}

export function checkVariables(variables: unknown, where: string, fail: (message: string) => never, requirable = false, persistable = false, types?: BuilderDocument): StateVariable[] {
  if (variables === undefined) return [];
  if (!Array.isArray(variables) || variables.length > MAX_VARIABLES) fail(`${where} can hold at most ${MAX_VARIABLES} variables.`);
  const names = new Set<string>();
  for (const variable of variables as StateVariable[]) {
    if (!variable || typeof variable !== 'object' || Object.keys(variable).some((key) => !['name', 'type', 'initial', ...(requirable ? ['required'] : []), ...(persistable ? ['persisted', 'constant'] : [])].includes(key))) fail(`${where} has an invalid variable.`);
    if (variable.required !== undefined && variable.required !== true) fail(`${where} has an invalid required flag on ${String(variable.name)}.`);
    if (variable.persisted !== undefined && variable.persisted !== true) fail(`${where} has an invalid persisted flag on ${String(variable.name)}.`);
    if (variable.constant !== undefined && variable.constant !== true) fail(`${where} has an invalid constant flag on ${String(variable.name)}.`);
    if (variable.constant && variable.persisted) fail(`${variable.name} is a constant, so there is no changed value to keep on the device. Turn off Persisted.`);
    if (typeof variable.name !== 'string' || !namePattern.test(variable.name)) fail(`Variable names start with a lowercase letter and use only letters and digits (${String(variable.name)}).`);
    if (reserved.has(variable.name)) fail(`${variable.name} is reserved in Dart or in generated code. Choose another name.`);
    if (names.has(variable.name)) fail(`${where} already has a variable named ${variable.name}.`);
    names.add(variable.name);
    if (types && typeof variable.type === 'string' && (isEnumType(variable.type) || isDataType(variable.type))) {
      if (!typeExists(types, variable.type)) fail(`${where}: the type of ${variable.name} does not exist any more. Choose another type.`);
      const problem = valueProblem(types, variable.type, variable.initial, variable.name);
      if (problem) fail(`${where}, initial value: ${problem}`);
      continue;
    }
    if (!(varTypes as readonly string[]).includes(variable.type)) fail(`Variable ${variable.name} has an unsupported type.`);
    if (!scalarFits(variable.type, variable.initial)) fail(`The initial value of ${variable.name} must be a ${variable.type}.`);
  }
  return variables as StateVariable[];
}

const isRef = (value: unknown): value is VarRef => Boolean(value) && typeof value === 'object'
  && ['app', 'page', 'param', 'auth', 'env'].includes((value as VarRef).scope) && typeof (value as VarRef).name === 'string'
  && Object.keys(value as object).length === ('field' in (value as object) ? 3 : 2) && (!('field' in (value as object)) || (typeof (value as VarRef).field === 'string' && /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/.test((value as VarRef).field!)));

/** `outputs` holds the action outputs visible at the action being checked, by name. */
type Checker = { document: BuilderDocument; page: Page; pageWidgets: Set<string>; fail: (message: string) => never; count: number; outputs: Map<string, OutputType>; items: readonly string[];
  /** Item names that repeat a list of the app's own state, with the type of their items; the others are JSON from an API. */
  itemTypes?: Map<string, VarType> };

function resolve(checker: Checker, ref: unknown, purpose: string): StateVariable {
  const { document, page, fail } = checker;
  if (!isRef(ref)) fail(`${purpose} has an invalid variable reference.`);
  const { scope, name, field } = ref as VarRef;
  const whole = field === undefined ? undefined : findVariable(document, { scope, name }, page);
  if (whole && !fieldOf(document, whole, field!)) fail(`${purpose} reads ${name}.${field}, which ${typeLabel(document, whole.type)} does not have. Choose the value again.`);
  return findVariable(document, ref as VarRef, page) ?? fail(scope === 'auth' ? `${purpose} reads the signed-in user, but the app has no sign-in operation any more.` : scope === 'env' ? `${purpose} uses environment value ${name}, which the app does not have.` : scope === 'param'
    ? `${purpose} uses parameter ${name}, which ${page.component ? 'component' : 'page'} ${page.name} does not have.`
    : `${purpose} uses ${page.component && scope === 'page' ? 'component' : scope} variable ${name}, which does not exist${scope === 'page' ? ` on ${page.name}` : ''}.`);
}

/** The type a non-literal source yields. */
function sourceType(checker: Checker, source: ValueSource, purpose: string): VarType {
  if ('variable' in source) return resolve(checker, source.variable, purpose).type;
  if ('item' in source) {
    if (!checker.items.includes(source.item)) checker.fail(`${purpose} reads item ${String(source.item)}, but no parent repeats a list with that item name. Choose the value again.`);
    if (!parseJsonPath(source.path)) checker.fail(`${String(source.path) || 'The item path'} is not supported. Use $ followed by .key, ['key'] or [index].`);
    const own = checker.itemTypes?.get(source.item);
    if (own) checkOwnItem(checker.document, own, source, purpose, checker.fail);
    else if (!(apiTypes as readonly string[]).includes(source.type) && (typeof source.type !== 'string' || !isCustomType(source.type) || !typeExists(checker.document, source.type))) checker.fail(`${purpose} reads an item field of an unsupported type.`);
    return source.type;
  }
  if ('function' in source) {
    const custom = checker.document.customFunctions?.find((candidate) => candidate.id === source.function)
      ?? checker.fail(`${purpose} calls a custom function that does not exist. Choose the value again.`);
    if (!source.args || typeof source.args !== 'object' || Array.isArray(source.args)) checker.fail(`${purpose} passes invalid values to ${custom.name}.`);
    for (const [name, value] of Object.entries(source.args)) {
      const param = custom.params?.find((candidate) => candidate.name === name) ?? checker.fail(`${custom.name} has no parameter ${name}.`);
      if (value && typeof value === 'object' && 'function' in value) checker.fail(`A value passed to ${custom.name} cannot be another custom function. Store it in a variable first.`);
      checkValue(checker, value, param.type, `${custom.name}'s ${name}`);
    }
    return custom.returns;
  }
  if ('output' in source) {
    const output = checker.outputs.get(source.output) ?? checker.fail(`${purpose} reads action output ${String(source.output)}, which no earlier action in this list sets.`);
    if (typeof output === 'string') {
      if (source.field !== undefined) checker.fail(`${purpose} reads a field of ${source.output}, which is a single value.`);
      return output;
    }
    const call = checker.document.api?.calls.find((candidate) => candidate.id === output.call);
    if (typeof source.field !== 'string') checker.fail(`${purpose} reads the response ${source.output}. Choose one of its fields.`);
    return (call && responseFieldType(call, source.field!)) ?? checker.fail(`${purpose} reads ${source.output}.${String(source.field)}, which the API call does not return. Add that JSON path again or choose another value.`);
  }
  const id = (source as { widget: unknown }).widget;
  if (typeof id !== 'string' || !checker.pageWidgets.has(id)) checker.fail(`${purpose} reads a widget that is not on ${checker.page.name}. Change it before removing or moving that widget.`);
  return widgetValueTypes[checker.document.widgets[id as string].type] ?? checker.fail(`${purpose} reads a widget that has no value.`);
}

/** The type at an item's path when the list holds the app's own values: `$` is the item, `$.city` a field of it. */
export const ownItemType = (document: BuilderDocument, type: VarType, path: string): VarType | undefined => (path === '$' ? type : path.startsWith('$.') ? fieldTypeAt(document, type, path.slice(2)) : undefined);

function checkOwnItem(document: BuilderDocument, type: VarType, field: ItemField, purpose: string, fail: (message: string) => never) {
  const actual = ownItemType(document, type, field.path) ?? fail(`${purpose} reads ${field.path}, which a ${typeLabel(document, type)} does not have. Use $ for the item${isDataType(type) ? ', or $.name for one of its fields' : ''}.`);
  if (!assignable(actual, field.type)) fail(`${purpose} reads ${field.path} as ${typeLabel(document, field.type)}, but it is ${typeLabel(document, actual)}.`);
}

/** The type of each repeating ancestor's items, for those that repeat a list of the app's own state. */
export function ownItems(document: BuilderDocument, page: Page, widget: Widget): Map<string, VarType> {
  const types = new Map<string, VarType>();
  const visit = (id: string, around: Map<string, VarType>): boolean => {
    const at = document.widgets[id];
    if (!at) return false;
    if (at === widget) { around.forEach((type, name) => types.set(name, type)); return true; }
    const type = at.query?.list && findVariable(document, at.query.list, page)?.type;
    const inner = type && isListType(type) ? new Map(around).set(at.query!.item, itemTypeOf(type)) : around;
    return at.children.some((child) => visit(child, inner));
  };
  visit(page.rootId, new Map());
  return types;
}

const isSource = (source: unknown): source is ValueSource => {
  if (!source || typeof source !== 'object') return false;
  const keys = Object.keys(source);
  if (keys.length === 2) return (keys.includes('output') && keys.includes('field')) || (keys.includes('function') && keys.includes('args'));
  if (keys.length === 3) return ['item', 'path', 'type'].every((key) => keys.includes(key));
  return keys.length === 1 && ['literal', 'variable', 'widget', 'output'].includes(keys[0]);
};

function checkValue(checker: Checker, source: unknown, type: VarType, purpose: string) {
  if (!isSource(source)) checker.fail(`${purpose} needs a value.`);
  if ('literal' in (source as ValueSource)) {
    const literal = (source as { literal: unknown }).literal;
    if (isCustomType(type)) {
      const problem = valueProblem(checker.document, type, literal, purpose);
      if (problem) checker.fail(problem);
      return;
    }
    if (!scalarFits(type, literal) && !(type === 'double' && Number.isSafeInteger(literal))) checker.fail(`${purpose} must be a ${type}.`);
    return;
  }
  const from = sourceType(checker, source as ValueSource, purpose);
  if (!assignable(from, type)) checker.fail(`${purpose} must be a ${typeLabel(checker.document, type)}; the chosen value is ${typeLabel(checker.document, from)}.`);
}

/** Can a value of one type be used where another is expected (numbers widen, anything becomes text)? */
// A color is not text: it is not shown as a String (its Dart text is not a hex value). Nor is a record; one of its fields is.
export const assignable = (from: VarType, to: VarType) => from === to || (to === 'String' && from !== 'Color' && !isDataType(from) && !(isListType(from) && (itemTypeOf(from) === 'Color' || isDataType(itemTypeOf(from))))) || (to === 'double' && from === 'int');

function checkCondition(checker: Checker, condition: unknown) {
  const { fail } = checker;
  const value = condition as Condition;
  if (!value || typeof value !== 'object' || Object.keys(value).some((key) => key !== 'combine' && key !== 'terms')) fail('A condition is invalid.');
  if (value.combine !== 'and' && value.combine !== 'or') fail('Conditions combine with and or or.');
  if (!Array.isArray(value.terms) || !value.terms.length || value.terms.length > MAX_TERMS) fail(`A condition needs 1–${MAX_TERMS} comparisons.`);
  for (const term of value.terms) {
    if (!term || typeof term !== 'object' || Object.keys(term).some((key) => !['left', 'op', 'right'].includes(key))) fail('A comparison is invalid.');
    if (!isSource(term.left) || 'literal' in term.left) fail('A comparison starts with a variable or a widget value.');
    const type = sourceType(checker, term.left, 'A comparison');
    if (!comparisons.includes(term.op)) fail('A comparison has an unknown operator.');
    if (isDataType(type)) fail(`A comparison reads a whole ${typeLabel(checker.document, type)}. Choose one of its fields.`);
    if (isEnumType(type) && term.op !== '==' && term.op !== '!=') fail(`${comparisonLabels[term.op]} does not apply to ${typeLabel(checker.document, type)}, an enum. Use Equal to or Not equal to.`);
    if (term.op === 'isEmpty' || term.op === 'isNotEmpty') {
      if (type !== 'String' && !isListType(type)) fail(`${comparisonLabels[term.op]} applies to text, not ${type}.`);
      if (term.right !== undefined) fail(`${comparisonLabels[term.op]} takes no value.`);
      continue;
    }
    if (isListType(type)) fail(`${comparisonLabels[term.op]} does not apply to a list. Use Is empty or Is not empty, or compare its length.`);
    if (['<', '<=', '>', '>='].includes(term.op) && type !== 'int' && type !== 'double') fail(`${comparisonLabels[term.op]} compares numbers, not ${type}.`);
    // Numbers compare with numbers of either type.
    checkValue(checker, term.right, type === 'int' ? 'double' : type, 'The compared value');
  }
}

/**
 * Evaluate a condition with known values, as the editor preview does with initial state. `read` returns undefined for a
 * value only the running app knows (a widget's input or an item field); the condition is then undecided (undefined).
 */
export function evaluateCondition(condition: Condition, read: (source: ValueSource) => Scalar | undefined): boolean | undefined {
  const results = condition.terms.map((term) => {
    const left = read(term.left);
    if (left === undefined) return undefined;
    if (term.op === 'isEmpty') return String(left).length === 0;
    if (term.op === 'isNotEmpty') return String(left).length > 0;
    const right = term.right && read(term.right);
    if (right === undefined) return undefined;
    if (typeof left === 'number') {
      const b = Number(right);
      switch (term.op) {
        case '==': return left === b; case '!=': return left !== b;
        case '<': return left < b; case '<=': return left <= b; case '>': return left > b; case '>=': return left >= b;
      }
    }
    const equal = typeof left === 'boolean' ? left === (right === true || right === 'true') : String(left) === String(right);
    if (term.op === '==') return equal;
    if (term.op === '!=') return !equal;
    return undefined;
  });
  if (results.includes(undefined)) return undefined;
  return condition.combine === 'and' ? results.every(Boolean) : results.some(Boolean);
}

function checkActions(checker: Checker, actions: unknown, depth: number, allowEmpty: boolean, after?: () => void) {
  const { fail } = checker;
  if (depth > MAX_ACTION_DEPTH) fail(`Conditions, loops and branches can nest at most ${MAX_ACTION_DEPTH} levels.`);
  if (!Array.isArray(actions) || (!allowEmpty && !actions.length)) fail(`An action list needs 1–${MAX_ACTIONS} actions.`);
  // Outputs are visible to later actions in this list and inside their branches, never after the list ends.
  const outer = checker.outputs;
  checker.outputs = new Map(outer);
  for (const action of actions as Action[]) {
    checker.count += 1;
    if (checker.count > MAX_ACTIONS) fail(`An event can run at most ${MAX_ACTIONS} actions.`);
    checkAction(checker, action, depth);
    if (action.type === 'confirmDialog') checker.outputs.set(action.output, 'bool');
    if (action.type === 'pickDate') checker.outputs.set(action.output, 'String');
    if (action.type === 'generateCurrentPageLink') checker.outputs.set(action.output, 'String');
    if (action.type === 'methodChannel') checker.outputs.set(action.output, 'String');
    if (action.type === 'apiCall') checker.outputs.set(action.output, { call: action.call });
    if (action.type === 'actionBlock' && action.output) checker.outputs.set(action.output, findBlock(checker.document, checker.page, action.block)!.block.returns!.type);
    if (action.type === 'customAction' && action.output) checker.outputs.set(action.output, checker.document.customActions!.find((entry) => entry.id === action.action)!.returns!);
  }
  // A block's return value reads the outputs of its whole top-level list.
  after?.();
  checker.outputs = outer;
}

function checkAction(checker: Checker, action: Action, depth: number) {
  const { document, fail } = checker;
  if (!action || typeof action !== 'object') fail('An action is invalid.');
  const keys = (allowed: string[]) => Object.keys(action).some((key) => !allowed.includes(key));
  switch (action.type) {
    case 'navigate': {
      if (keys(['type', 'page', 'args', 'allowBack'])) fail('A Navigate action is invalid.');
      if (action.allowBack !== undefined && action.allowBack !== false) fail('Allow back navigation is on unless it is set to false.');
      const target = document.pages.find((candidate) => candidate.id === action.page) ?? fail('A Navigate action points to a page that does not exist. Choose another page first.');
      if (action.args !== undefined) {
        if (!action.args || typeof action.args !== 'object' || Array.isArray(action.args)) fail(`The values for ${target.name} are invalid.`);
        for (const [name, value] of Object.entries(action.args)) {
          const param = target.params?.find((candidate) => candidate.name === name) ?? fail(`${target.name} has no parameter named ${name}. Choose the values again.`);
          checkValue(checker, value, param.type, `${target.name} parameter ${name}`);
        }
      }
      const missing = target.params?.find((param) => param.required && !action.args?.[param.name]);
      if (missing) fail(`Navigate to ${target.name} must pass ${missing.name}, a required ${missing.type} parameter.`);
      return;
    }
    case 'generateCurrentPageLink':
      if (Object.keys(action).length !== 2) fail('A Generate current page link action is invalid.');
      checkOutputName(checker, action.output);
      return;
    case 'methodChannel':
      if (Object.keys(action).length !== 4) fail('A MethodChannel action is invalid.');
      if (typeof action.channel !== 'string' || !/^[A-Za-z0-9_.\-/]{1,128}$/.test(action.channel)) fail('The MethodChannel name must use 1–128 safe channel characters.');
      if (typeof action.method !== 'string' || !/^[a-z][A-Za-z0-9_]{0,63}$/.test(action.method)) fail('The native method must start lowercase and use letters, numbers or underscores.');
      checkOutputName(checker, action.output);
      return;
    case 'back':
      if (Object.keys(action).length !== 1) fail('A Navigate back action is invalid.');
      return;
    case 'openDrawer': case 'openEndDrawer': case 'closeDrawers': {
      if (Object.keys(action).length !== 1) fail(`An ${actionLabels[action.type]} action is invalid.`);
      // A page must have the drawer it opens; a component opens the drawer of whichever page places it.
      const page = checker.page;
      if (action.type !== 'closeDrawers' && !page.component) {
        const wanted = action.type === 'openDrawer' ? 'Drawer' : 'EndDrawer';
        if (!document.widgets[page.rootId]?.children.some((child) => document.widgets[child]?.type === wanted)) fail(`${page.name} has no ${wanted === 'Drawer' ? 'drawer' : 'end drawer'}. Add one to the page first.`);
      }
      return;
    }
    case 'snackBar':
      if (Object.keys(action).length !== 2) fail('A Show snack bar action is invalid.');
      checkValue(checker, action.message, 'String', 'Snack bar message');
      return;
    case 'alertDialog':
      if (keys(['type', 'title', 'message', 'dismiss'])) fail('A Show alert dialog action is invalid.');
      checkValue(checker, action.title, 'String', 'Dialog title');
      checkValue(checker, action.message, 'String', 'Dialog message');
      if (typeof action.dismiss !== 'string' || !action.dismiss.trim() || action.dismiss.length > 64) fail('The dialog button needs a label of 1–64 characters.');
      return;
    case 'confirmDialog': {
      if (keys(['type', 'title', 'message', 'cancel', 'confirm', 'output'])) fail('A Show confirm dialog action is invalid.');
      checkValue(checker, action.title, 'String', 'Dialog title');
      checkValue(checker, action.message, 'String', 'Dialog message');
      for (const label of [action.cancel, action.confirm]) if (typeof label !== 'string' || !label.trim() || label.length > 64) fail('Dialog buttons need labels of 1–64 characters.');
      checkOutputName(checker, action.output);
      return;
    }
    case 'apiCall': {
      if (keys(['type', 'call', 'args', 'output'])) fail('An API call action is invalid.');
      const call = typeof action.call === 'string' ? document.api?.calls.find((candidate) => candidate.id === action.call) : undefined;
      if (!call) fail('An API call action uses a call that does not exist. Choose another call first.');
      if (!action.args || typeof action.args !== 'object' || Array.isArray(action.args)) fail(`The values for ${call!.name} are invalid.`);
      for (const [name, value] of Object.entries(action.args)) {
        const variable = call!.variables.find((candidate) => candidate.name === name) ?? fail(`${call!.name} has no variable named ${name}. Choose the values again.`);
        checkValue(checker, value, variable.type, `${call!.name} variable ${name}`);
      }
      checkOutputName(checker, action.output);
      return;
    }
    case 'callback': {
      if (keys(['type', 'name', 'args'])) fail('An Execute callback action is invalid.');
      const page = checker.page;
      if (!page.component) fail('Execute callback runs only inside a component.');
      const callback = document.components?.find((candidate) => candidate.id === page.id)?.callbacks?.find((candidate) => candidate.name === action.name)
        ?? fail(`${page.name} has no callback named ${String(action.name)}. Choose another callback first.`);
      if (!action.args || typeof action.args !== 'object' || Array.isArray(action.args)) fail(`The values for ${callback.name} are invalid.`);
      for (const [name, value] of Object.entries(action.args)) {
        const param = callback.params?.find((candidate) => candidate.name === name) ?? fail(`Callback ${callback.name} has no value named ${name}. Choose the values again.`);
        checkValue(checker, value, param.type, `Callback ${callback.name} value ${name}`);
      }
      return;
    }
    case 'actionBlock': {
      if (keys(['type', 'block', 'args', 'output'])) fail('An Execute action block action is invalid.');
      const found = typeof action.block === 'string' ? findBlock(document, checker.page, action.block) : undefined;
      if (!found) fail(`An Execute action block action runs a block that ${checker.page.name} cannot use. Page and component blocks run only where they were made; choose another block.`);
      const { block } = found!;
      if (!action.args || typeof action.args !== 'object' || Array.isArray(action.args)) fail(`The values for ${block.name} are invalid.`);
      for (const [name, value] of Object.entries(action.args)) {
        const param = block.params?.find((candidate) => candidate.name === name) ?? fail(`Action block ${block.name} has no parameter named ${name}. Choose the values again.`);
        checkValue(checker, value, param.type, `Action block ${block.name} parameter ${name}`);
      }
      if (action.output !== undefined) {
        if (!block.returns) fail(`Action block ${block.name} returns no value, so it has no output.`);
        checkOutputName(checker, action.output);
      }
      return;
    }
    case 'customAction': {
      if (keys(['type', 'action', 'args', 'output'])) fail('A Run custom code action is invalid.');
      const custom = document.customActions?.find((entry) => entry.id === action.action);
      if (!custom) fail('A Run custom code action runs a custom action that does not exist.');
      if (!action.args || typeof action.args !== 'object' || Array.isArray(action.args)) fail(`The values for ${custom!.name} are invalid.`);
      for (const [name, value] of Object.entries(action.args)) {
        const param = custom!.params?.find((candidate) => candidate.name === name) ?? fail(`Custom action ${custom!.name} has no parameter named ${name}. Choose the values again.`);
        checkValue(checker, value, param.type, `Custom action ${custom!.name} parameter ${name}`);
      }
      if (action.output !== undefined) {
        if (!custom!.returns) fail(`Custom action ${custom!.name} returns no value, so it has no output.`);
        checkOutputName(checker, action.output);
      }
      return;
    }
    case 'condition':
      if (keys(['type', 'condition', 'then', 'else'])) fail('A conditional action is invalid.');
      checkCondition(checker, action.condition);
      checkActions(checker, action.then, depth + 1, true);
      checkActions(checker, action.else, depth + 1, true);
      return;
    case 'validateForm': {
      if (keys(['type', 'form'])) fail('A Validate form action is invalid.');
      const form = typeof action.form === 'string' && checker.pageWidgets.has(action.form) ? document.widgets[action.form] : undefined;
      if (form?.type !== 'Form') fail(`Validate form needs a Form on ${checker.page.name}. Change it before removing or moving that Form.`);
      return;
    }
    case 'setFormField': case 'resetFormField': {
      if (keys(action.type === 'setFormField' ? ['type', 'widget', 'value'] : ['type', 'widget'])) fail(`A ${actionLabels[action.type]} action is invalid.`);
      const field = typeof action.widget === 'string' && checker.pageWidgets.has(action.widget) ? document.widgets[action.widget] : undefined;
      if (!field) fail(`${actionLabels[action.type]} targets a field that is not on ${checker.page.name}. Change it before removing or moving that field.`);
      if (field!.type === 'RatingBar' && field!.props.interactive === false) fail(`${actionLabels[action.type]} cannot change a Rating bar that is not Interactive. Turn on Interactive or bind its Rating.`);
      if (action.type === 'resetFormField') {
        if (!resettableTypes.includes(field!.type)) fail('Reset form field targets a widget that is not a form field.');
        return;
      }
      if (!settableTypes.includes(field!.type)) fail(field!.type === 'PageView' ? 'Set form field cannot move a Page view. Use Control page view.' : 'Set form field targets a widget whose value cannot be set.');
      const type = widgetValueTypes[field!.type];
      checkValue(checker, action.value, type, 'The field value');
      if (choiceTypes.includes(field!.type) && 'literal' in action.value && action.value.literal !== '') {
        const options = String(field!.props.options ?? '').split('\n').map((option) => option.trim()).filter(Boolean);
        if (!options.includes(String(action.value.literal))) fail(`${action.value.literal} is not one of the field's options.`);
      }
      return;
    }
    case 'controlPageView': {
      if (keys(['type', 'widget', 'operation', 'index'])) fail('A Control page view action is invalid.');
      const view = typeof action.widget === 'string' && checker.pageWidgets.has(action.widget) ? document.widgets[action.widget] : undefined;
      if (view?.type !== 'PageView') fail(`Control page view needs a Page view on ${checker.page.name}. Change it before removing or moving that Page view.`);
      if (!pageViewOperations.includes(action.operation)) fail('Control page view has an unknown operation.');
      if (action.operation === 'jump') {
        if (action.index === undefined) fail('Go to page index needs an index.');
        checkValue(checker, action.index!, 'int', 'The page index');
        if ('literal' in action.index! && Number(action.index.literal) < 0) fail('The page index cannot be negative.');
      } else if (action.index !== undefined) fail(`${pageViewOperationLabels[action.operation]} takes no index.`);
      return;
    }
    case 'haptic':
      if (Object.keys(action).length !== 2 || !hapticStyles.includes(action.style)) fail('A Haptic feedback action needs a style: light, medium or heavy impact, selection click or vibrate.');
      return;
    case 'setLanguage':
      if (Object.keys(action).length !== 2 || typeof action.language !== 'string') fail('A Set app language action needs a language.');
      if (!checker.document.languages) fail('A Set app language action needs an app with languages. Remove the action, or add languages in Project settings.');
      if (action.language !== '' && !checker.document.languages!.includes(action.language)) fail('A Set app language action uses a language the app no longer has.');
      return;
    case 'pickDate':
      if (keys(['type', 'pick', 'initial', 'output']) || !['date', 'time'].includes(action.pick)) fail('A Pick a date or time action is invalid.');
      checkValue(checker, action.initial, 'String', action.pick === 'date' ? 'The first date shown' : 'The first time shown');
      if ('literal' in action.initial && action.initial.literal !== '' && !(action.pick === 'date' ? isIsoDate(action.initial.literal) : /^([01]\d|2[0-3]):[0-5]\d$/.test(String(action.initial.literal)))) {
        fail(action.pick === 'date' ? 'The first date shown is written yyyy-mm-dd, such as 2026-12-18, or empty for today.' : 'The first time shown is written HH:mm, such as 09:30, or empty for now.');
      }
      checkOutputName(checker, action.output);
      return;
    case 'loop': {
      if (Object.keys(action).filter((key) => key !== 'index').sort().join() !== 'actions,item,list,type' || !action.list || typeof action.list !== 'object' || Object.keys(action.list).sort().join() !== 'field,output') fail('A Loop over a list action is invalid.');
      const output = checker.outputs.get(action.list.output) ?? fail(`Loop over a list reads action output ${String(action.list.output)}, which no earlier action in this list sets.`);
      const call = typeof output === 'string' ? undefined : document.api?.calls.find((candidate) => candidate.id === output.call);
      if (call?.paths.find((path) => path.name === action.list.field)?.type !== 'List') fail(`${action.list.output} has no List JSON path named ${String(action.list.field)}. Choose a List path of an earlier API call.`);
      checkOutputName(checker, action.item, 'item');
      if (checker.items.includes(action.item)) fail(`A parent already repeats items named ${action.item}. Choose another item name.`);
      const outer = checker.items;
      checker.items = [...outer, action.item];
      const outputs = checker.outputs;
      if (action.index !== undefined) {
        checkOutputName(checker, action.index);
        checker.outputs = new Map([...outputs, [action.index, 'int']]);
      }
      checkActions(checker, action.actions, depth + 1, true);
      checker.outputs = outputs;
      checker.items = outer;
      return;
    }
    case 'parallel':
      if (keys(['type', 'branches']) || !Array.isArray(action.branches) || action.branches.length < 2 || action.branches.length > MAX_BRANCHES) fail(`Run in parallel needs 2 to ${MAX_BRANCHES} branches.`);
      for (const branch of action.branches) checkActions(checker, branch, depth + 1, true);
      return;
    case 'animate': {
      if (keys(['type', 'widget', 'operation'])) fail('A Widget animation action is invalid.');
      const target = typeof action.widget === 'string' && checker.pageWidgets.has(action.widget) ? document.widgets[action.widget] : undefined;
      if (!target?.animation) fail(`Widget animation needs a widget with an animation on ${checker.page.name}. Change the action before removing the widget or its animation.`);
      // One action cannot tell the copies of a repeated widget apart.
      for (let id: string | undefined = action.widget; id; id = Object.keys(document.widgets).find((parent) => document.widgets[parent].children.includes(id!))) {
        if (document.widgets[id].query) fail('Widget animation cannot choose a widget that is repeated for a list. Let its animation start by itself instead.');
      }
      if (!animateOperations.includes(action.operation)) fail('Widget animation has an unknown operation.');
      return;
    }
    case 'controlTimer': {
      if (keys(['type', 'widget', 'operation'])) fail('A timer action is invalid.');
      const timer = typeof action.widget === 'string' && checker.pageWidgets.has(action.widget) ? document.widgets[action.widget] : undefined;
      if (timer?.type !== 'Timer') fail(`Timer actions need a Timer on ${checker.page.name}. Change them before removing or moving that Timer.`);
      if (!timerOperations.includes(action.operation)) fail('A timer action has an unknown operation.');
      return;
    }
    case 'updateState': {
      if (keys(['type', 'target', 'operation', 'value'])) fail('An Update state action is invalid.');
      const variable = resolve(checker, action.target, 'Update state');
      if (action.target.scope === 'param') fail(`${checker.page.component ? 'Component' : 'Page'} parameters are read-only, so Update state cannot change ${variable.name}. Use ${checker.page.component ? 'component' : 'page'} state instead.`);
      if (action.target.scope === 'auth') fail(`${variable.name} comes from the signed-in user, so only a sign-in or sign-out operation changes it.`);
      if (action.target.scope === 'env') fail(`${variable.name} is an environment value, which is fixed when the app is built.`);
      if (variable.constant) fail(`${variable.name} is a constant, so Update state cannot change it. Turn off Constant, or update another variable.`);
      if (!updateOperations.includes(action.operation)) fail('Update state has an unknown operation.');
      if (action.target.field?.endsWith('.length') && resolve(checker, { ...action.target, field: action.target.field.slice(0, -'.length'.length) }, 'Update state').type.startsWith('list:')) fail(`${action.target.field} counts the items of a list, so it changes with the list. Add, remove or clear its items instead.`);
      if (listOperations.includes(action.operation)) {
        if (!isListType(variable.type)) fail(`Only a list can have items added, removed or cleared; ${variable.name} is ${typeLabel(document, variable.type)}.`);
        if (action.operation !== 'clear') checkValue(checker, action.value, itemTypeOf(variable.type), `The item of ${variable.name}`);
        else if (action.value !== undefined) fail('Clear takes no value.');
        return;
      }
      if (action.operation === 'toggle') {
        if (variable.type !== 'bool') fail(`Only a bool variable can be toggled; ${variable.name} is ${typeLabel(document, variable.type)}.`);
        if (action.value !== undefined) fail('Toggle takes no value.');
      } else if (action.operation === 'increment' || action.operation === 'decrement') {
        if (variable.type !== 'int' && variable.type !== 'double') fail(`Only a number can be incremented or decremented; ${variable.name} is ${typeLabel(document, variable.type)}.`);
        if (action.value !== undefined) checkValue(checker, action.value, variable.type, 'The step');
      } else {
        checkValue(checker, action.value, variable.type, `The new value of ${variable.name}`);
      }
      return;
    }
    default:
      fail('An action has an unsupported type.');
  }
}

function checkOutputName(checker: Checker, name: unknown, kind: 'output' | 'item' = 'output') {
  const { fail } = checker;
  if (kind === 'output' && checker.items.includes(name as string)) fail(`${String(name)} is the name of a list item here. Choose another output name.`);
  if (typeof name !== 'string' || !namePattern.test(name)) fail(`${kind === 'item' ? 'Item' : 'Output'} names start with a lowercase letter and use only letters and digits (${String(name)}).`);
  if (reserved.has(name as string)) fail(`${name} is reserved in Dart or in generated code. Choose another ${kind} name.`);
  if (checker.outputs.has(name as string)) fail(`An earlier action already sets an output named ${name}.`);
  if (checker.page.state?.some((variable) => variable.name === name)) fail(`${name} is a ${checker.page.component ? 'component' : 'page'} variable. Choose another output name.`);
  if (checker.page.params?.some((variable) => variable.name === name)) fail(`${name} is a component parameter. Choose another output name.`);
}

function checkTriggers(checker: Checker, actions: unknown, allowed: readonly string[], owner: string, initial?: (trigger: string) => [string, OutputType][]) {
  const { fail } = checker;
  if (!actions || typeof actions !== 'object' || Array.isArray(actions)) fail(`${owner} actions are invalid.`);
  for (const [trigger, list] of Object.entries(actions as Record<string, unknown>)) {
    if (!allowed.includes(trigger)) fail(`${owner} has no ${triggerLabels[trigger] ?? trigger} event.`);
    checker.count = 0;
    // A component instance's callback list reads the callback's values as outputs.
    const outer = checker.outputs;
    checker.outputs = new Map(initial?.(trigger) ?? []);
    checkActions(checker, list, 0, false);
    checker.outputs = outer;
  }
}

/** Validate a list query that loads its items with an API call. */
function checkApiQuery(checker: Checker, widget: Widget, query: WidgetQuery) {
  const { document, fail } = checker;
  const call = document.api?.calls.find((candidate) => candidate.id === query.call) ?? fail('The list query uses an API call that does not exist. Choose another call first.');
  const path = call.paths.find((candidate) => candidate.name === query.path);
  if (path?.type !== 'List') fail(`${call.name} has no List JSON path named ${String(query.path)}. Choose a List path.`);
  if (!query.args || typeof query.args !== 'object' || Array.isArray(query.args)) fail(`The values for ${call.name} are invalid.`);
  for (const [name, value] of Object.entries(query.args)) {
    const variable = call.variables.find((candidate) => candidate.name === name) ?? fail(`${call.name} has no variable named ${name}. Choose the values again.`);
    checkValue(checker, value, variable.type, `${call.name} variable ${name}`);
  }
  if (query.infinite !== undefined) {
    if (query.infinite !== true) fail('The infinite scroll setting is invalid.');
    if (!pagedTypes.includes(widget.type)) fail('Infinite scroll needs a List view, Grid view or Page view, which scroll.');
  }
  if (query.refresh !== undefined) {
    if (query.refresh !== true) fail('The pull to refresh setting is invalid.');
    if (!refreshableTypes.includes(widget.type)) fail('Pull to refresh needs a List view or Grid view.');
    if (widget.type === 'ListView' && widget.props.direction === 'horizontal') fail('Pull to refresh needs a vertical List view; it is pulled down.');
  }
  if (query.paging !== undefined) {
    if (query.infinite !== true) fail('Paging values need infinite scroll turned on.');
    if (!query.paging || typeof query.paging !== 'object' || Array.isArray(query.paging)) fail(`The paging values for ${call.name} are invalid.`);
    for (const [name, source] of Object.entries(query.paging)) {
      const variable = call.variables.find((candidate) => candidate.name === name) ?? fail(`${call.name} has no variable named ${name}. Choose the paging values again.`);
      if (query.args[name] !== undefined) fail(`${call.name} variable ${name} has a value and a paging value. Keep one.`);
      if (source === 'nextPageIndex' || source === 'loadedItems') {
        if (!assignable('int', variable.type)) fail(`${source === 'nextPageIndex' ? 'Next page index' : 'Number of loaded items'} is an int, but ${name} is ${variable.type}.`);
      } else if (source && typeof source === 'object' && Object.keys(source).length === 1 && typeof source.lastResponse === 'string') {
        const field = call.paths.find((candidate) => candidate.name === source.lastResponse);
        if (!field || field.type === 'List') fail(`${call.name} has no JSON path named ${source.lastResponse} that holds a single value.`);
        if (!assignable(field!.type as VarType, variable.type)) fail(`Last response ${field!.name} is ${field!.type}, but ${name} is ${variable.type}.`);
      } else fail(`The paging value for ${name} is invalid.`);
    }
  }
}

/**
 * Validate one widget's bindings, visibility, list query and actions against its page and the app.
 * `items` are the item names of repeating ancestors, innermost last.
 */
export function checkWidgetLogic(document: BuilderDocument, page: Page, pageWidgets: Set<string>, widget: Widget, props: readonly PropDef[], fail: (message: string) => never, items: readonly string[] = []) {
  const itemTypes = items.length ? ownItems(document, page, widget) : new Map<string, VarType>();
  const checker: Checker = { document, page, pageWidgets, fail, count: 0, outputs: new Map(), items, itemTypes };
  if (widget.itemBindings !== undefined) {
    if (!widget.itemBindings || typeof widget.itemBindings !== 'object' || Array.isArray(widget.itemBindings)) fail('Item bindings are invalid.');
    for (const [name, binding] of Object.entries(widget.itemBindings)) {
      const prop = props.find((candidate) => candidate.name === name) ?? fail(`An item binding targets unknown property ${name}.`);
      if (!binding || typeof binding !== 'object' || Object.keys(binding).some((key) => !['item', 'path', 'type'].includes(key))) fail(`The item binding of ${prop.label} is invalid.`);
      if (!items.includes(binding.item)) fail(`${prop.label} reads item ${String(binding.item)}, but no parent repeats a list with that item name. Move it back into the repeated widget or bind it again.`);
      if (!parseJsonPath(binding.path)) fail(`${String(binding.path) || 'The item path'} is not supported. Use $ followed by .key, ['key'] or [index].`);
      const types: readonly string[] = bindableTypes(prop);
      if (!types.includes(binding.type) || !(apiTypes as readonly string[]).includes(binding.type)) fail(`${prop.label} cannot show a ${String(binding.type)} item field.`);
      if (itemTypes.has(binding.item)) checkOwnItem(document, itemTypes.get(binding.item)!, binding, prop.label, fail);
      if (widget.bindings?.[name]) fail(`${prop.label} is bound to a variable and an item field at once.`);
    }
  }
  if (widget.query !== undefined) {
    const query = widget.query;
    if (!query || typeof query !== 'object' || Object.keys(query).some((key) => !['call', 'args', 'path', 'item', 'infinite', 'paging', 'refresh', 'list'].includes(key))) fail('The list query is invalid.');
    if (!repeatableTypes.includes(widget.type)) fail('Only a Column, Row, List view, Grid view, Wrap or Page view can repeat its child for a list.');
    if (widget.children.length !== 1) fail('A widget that repeats for a list needs exactly one child, which is repeated for each item.');
    if (query.list !== undefined) {
      const variable = resolve(checker, query.list, 'The repeated list');
      if (!isListType(variable.type)) fail(`${variable.name} is ${typeLabel(document, variable.type)}, not a list. Choose a list field of a data type.`);
      if (query.call !== '' || query.path !== '' || Object.keys(query.args ?? {}).length || query.infinite !== undefined || query.paging !== undefined || query.refresh !== undefined) fail('A list of the app has no API call, values, infinite scroll or pull to refresh.');
    } else checkApiQuery(checker, widget, query);
    if (typeof query.item !== 'string' || !namePattern.test(query.item)) fail(`Item names start with a lowercase letter and use only letters and digits (${String(query.item)}).`);
    if (reserved.has(query.item)) fail(`${query.item} is reserved in Dart or in generated code. Choose another item name.`);
    if (items.includes(query.item)) fail(`A parent already repeats items named ${query.item}. Choose another item name.`);
    if (page.state?.some((variable) => variable.name === query.item)) fail(`${query.item} is a ${page.component ? 'component' : 'page'} variable. Choose another item name.`);
    if (page.params?.some((variable) => variable.name === query.item)) fail(`${query.item} is a component parameter. Choose another item name.`);
  }
  if (widget.bindings !== undefined) {
    if (!widget.bindings || typeof widget.bindings !== 'object' || Array.isArray(widget.bindings)) fail('Widget bindings are invalid.');
    for (const [name, ref] of Object.entries(widget.bindings)) {
      const prop = props.find((candidate) => candidate.name === name) ?? fail(`A binding targets unknown property ${name}.`);
      const types = bindableTypes(prop);
      if (!types.length) fail(`${prop.label} cannot be bound to a variable.`);
      const variable = resolve(checker, ref, prop.label);
      if (!bindableTo(prop, variable.type)) fail(`${prop.label} cannot show a ${typeLabel(document, variable.type)} variable (${variable.name}).${isDataType(variable.type) ? ' Choose one of its fields.' : ''}`);
    }
  }
  if (widget.conditional !== undefined && widget.conditional && typeof widget.conditional === 'object') {
    for (const cases of Object.values(widget.conditional)) {
      if (!Array.isArray(cases)) fail('Conditional values are invalid.');
      for (const entry of cases) {
        checkCondition(checker, entry?.condition);
        // Action outputs exist only while actions run, so a property cannot read one.
        if (entry.condition.terms.some((term) => [term.left, term.right].some((source) => source && typeof source === 'object' && 'output' in source))) fail('A conditional value compares variables, widget values or item fields, not action outputs.');
      }
    }
  }
  if (widget.visibleWhen !== undefined) {
    const variable = resolve(checker, widget.visibleWhen, 'Visibility');
    if (variable.type !== 'bool') fail(`Visibility needs a bool variable; ${variable.name} is ${typeLabel(document, variable.type)}.`);
  }
  if (widget.args !== undefined && widget.type === 'BuilderSlot') checkBuilderArgs(checker, widget);
  else if (widget.args !== undefined) checkComponentArgs(checker, widget);
  if (widget.actions !== undefined) {
    const component = widget.type === 'ComponentInstance' ? document.components?.find((candidate) => candidate.id === widget.props.component) : undefined;
    if (component) {
      const callbacks = component.callbacks ?? [];
      // Callback values become closure parameters, which would hide a variable or item of the same name here.
      const local = new Set([...(page.state ?? []), ...(page.params ?? [])].map((variable) => variable.name).concat(items));
      for (const callback of callbacks) {
        if (!widget.actions[callback.name]) continue;
        const hidden = callback.params?.find((param) => local.has(param.name));
        if (hidden) fail(`${component.name} passes ${hidden.name} to ${callback.name}, which hides a variable or item named ${hidden.name} on ${page.name}. Rename one of them.`);
      }
      checkTriggers(checker, widget.actions, instanceTriggers(component), component.name,
        (trigger) => (callbacks.find((callback) => callback.name === trigger)?.params ?? []).map((param) => [param.name, param.type]));
    } else checkTriggers(checker, widget.actions, widgetTriggers[widget.type] ?? [], 'This widget');
  }
}

/** Values a component instance passes: each names a parameter of its component and fits its type. */
function checkComponentArgs(checker: Checker, widget: Widget) {
  const { document, fail } = checker;
  const component = widget.type === 'CustomWidget'
    ? document.customWidgets?.find((candidate) => candidate.id === widget.props.custom)
    : document.components?.find((candidate) => candidate.id === widget.props.component);
  if (!component) return;
  if (!widget.args || typeof widget.args !== 'object' || Array.isArray(widget.args)) fail(`The values for ${component.name} are invalid.`);
  for (const [name, value] of Object.entries(widget.args!)) {
    const param = component.params?.find((candidate) => candidate.name === name) ?? fail(`${component.name} has no parameter named ${name}. Choose the values again.`);
    if (isSource(value) && ('widget' in value || 'output' in value)) fail(`${component.name} parameter ${name} can take a fixed value, a variable or an item field.`);
    checkValue(checker, value, param.type, `${component.name} parameter ${name}`);
  }
}

/** Values a widget builder placeholder passes to the component an instance chose, read where the component builds. */
function checkBuilderArgs(checker: Checker, widget: Widget) {
  const { document, page, fail } = checker;
  const builder = document.components?.find((candidate) => candidate.id === page.id)?.builders?.find((candidate) => candidate.name === widget.props.builder);
  if (!builder) return;
  if (!widget.args || typeof widget.args !== 'object' || Array.isArray(widget.args)) fail(`The values for ${builder.name} are invalid.`);
  for (const [name, value] of Object.entries(widget.args!)) {
    const param = builder.params?.find((candidate) => candidate.name === name) ?? fail(`Widget builder ${builder.name} has no value named ${name}. Choose the values again.`);
    if (isSource(value) && ('widget' in value || 'output' in value)) fail(`Widget builder ${builder.name} value ${name} can take a fixed value, a variable or an item field.`);
    checkValue(checker, value, param.type, `Widget builder ${builder.name} value ${name}`);
  }
}

/** Validate a page's own event actions, such as On page load. */
export function checkPageLogic(document: BuilderDocument, page: Page, pageWidgets: Set<string>, fail: (message: string) => never) {
  if (page.actions !== undefined) checkTriggers({ document, page, pageWidgets, fail, count: 0, outputs: new Map(), items: [] }, page.actions, pageTriggers, `Page ${page.name}`);
}

/**
 * Validate the action blocks of the app (`page` undefined), a page or a component seen as a page.
 * `ids` collects block IDs across the app, which must be unique.
 */
export function checkActionBlocks(document: BuilderDocument, blocks: unknown, page: Page | undefined, pageWidgets: Set<string>, ids: Set<string>, fail: (message: string) => never) {
  if (blocks === undefined) return;
  const where = page ? `${page.component ? 'Component' : 'Page'} ${page.name}` : 'The app';
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > MAX_ACTION_BLOCKS) fail(`${where} can hold 1–${MAX_ACTION_BLOCKS} action blocks; an empty list must be left out.`);
  const view = page ?? appLevel();
  // Parameters become Dart parameters of a State method, so they must not hide the page's own variables.
  const taken = new Set([...(page?.state ?? []), ...(page?.params ?? [])].map((variable) => variable.name));
  const names = new Set<string>();
  for (const block of blocks as ActionBlock[]) {
    if (!block || typeof block !== 'object' || Object.keys(block).some((key) => !['id', 'name', 'params', 'actions', 'returns'].includes(key))) fail(`${where} has an invalid action block.`);
    if (typeof block.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(block.id) || ids.has(block.id)) fail('Action block IDs must be unique and use letters, numbers, - or _.');
    ids.add(block.id);
    if (typeof block.name !== 'string' || !namePattern.test(block.name)) fail(`Action block names start with a lowercase letter and use only letters and digits (${String(block.name)}).`);
    if (reserved.has(block.name)) fail(`${block.name} is reserved in Dart or in generated code. Choose another block name.`);
    if (names.has(block.name)) fail(`${where} already has an action block named ${block.name}.`);
    names.add(block.name);
    const params = checkVariables(block.params, `Action block ${block.name}`, fail);
    if (block.params && !params.length) fail('An empty parameter list must be left out.');
    if (params.length > MAX_BLOCK_PARAMS) fail(`An action block can take at most ${MAX_BLOCK_PARAMS} parameters.`);
    const clash = params.find((param) => taken.has(param.name));
    if (clash) fail(`Action block ${block.name} has a parameter named ${clash.name}, like a ${page?.component ? 'component' : 'page'} variable or parameter. Rename the block parameter.`);
    const checker: Checker = { document, page: view, pageWidgets, fail, count: 0, outputs: new Map(params.map((param) => [param.name, param.type])), items: [] };
    checkActions(checker, block.actions, 0, true, () => {
      const returns = block.returns;
      if (returns === undefined) return;
      if (!returns || typeof returns !== 'object' || Object.keys(returns).sort().join() !== 'type,value' || !(varTypes as readonly string[]).includes(returns.type)) fail(`The return value of ${block.name} is invalid.`);
      checkValue(checker, returns.value, returns.type, `The return value of ${block.name}`);
    });
  }
}

/** Refuse blocks that run themselves, directly or through other blocks: the generated code would never finish. */
export function checkBlockCycles(document: BuilderDocument, fail: (message: string) => never) {
  const blocks = new Map(allBlocks(document).map((block) => [block.id, block]));
  const done = new Set<string>();
  const visiting: string[] = [];
  const visit = (id: string) => {
    if (done.has(id)) return;
    if (visiting.includes(id)) {
      const names = [...visiting.slice(visiting.indexOf(id)), id].map((entry) => blocks.get(entry)!.name);
      fail(`Action block ${names[0]} runs itself (${names.join(' → ')}). Remove one of those Execute action block actions.`);
    }
    visiting.push(id);
    eachAction(blocks.get(id)!.actions, (action) => { if (action.type === 'actionBlock' && blocks.has(action.block)) visit(action.block); });
    visiting.pop();
    done.add(id);
  };
  for (const id of blocks.keys()) visit(id);
}

/** A block as a logic holder: its actions, and its return value as a source, so renames and usage checks reach both. */
export function blockHolder(block: ActionBlock): LogicHolder {
  return { actions: { run: block.returns ? [...block.actions, { type: 'snackBar', message: block.returns.value }] : block.actions } };
}

/** Visit every action in a list, including those nested in conditions, loops and branches. */
export function eachAction(actions: Action[], visit: (action: Action) => void) {
  for (const action of actions) {
    visit(action);
    for (const list of nestedActions(action)) eachAction(list, visit);
  }
}

export type LogicHolder = { bindings?: Record<string, VarRef>; visibleWhen?: VarRef; actions?: Record<string, Action[]>; query?: WidgetQuery; args?: Record<string, ValueSource>; conditional?: Record<string, { condition: Condition }[]> };

/** Every value source in one widget or page's actions. */
export function sourcesIn(holder: LogicHolder): ValueSource[] {
  const sources: ValueSource[] = [...Object.values(holder.query?.args ?? {}), ...Object.values(holder.args ?? {})];
  for (const cases of Object.values(holder.conditional ?? {})) {
    for (const entry of cases) for (const term of entry.condition.terms) { sources.push(term.left); if (term.right) sources.push(term.right); }
  }
  for (const actions of Object.values(holder.actions ?? {})) {
    eachAction(actions, (action) => {
      if (action.type === 'updateState') { sources.push({ variable: action.target }); if (action.value) sources.push(action.value); }
      if (action.type === 'snackBar') sources.push(action.message);
      if (action.type === 'alertDialog' || action.type === 'confirmDialog') sources.push(action.title, action.message);
      if (action.type === 'setFormField') sources.push(action.value);
      if (action.type === 'pickDate') sources.push(action.initial);
      // The list a loop reads is a field of an API output, so renames and unread-output checks follow it too.
      if (action.type === 'loop') sources.push(action.list);
      if (action.type === 'apiCall' || action.type === 'callback' || action.type === 'actionBlock' || action.type === 'customAction') sources.push(...Object.values(action.args));
      if (action.type === 'navigate') sources.push(...Object.values(action.args ?? {}));
      if (action.type === 'controlPageView' && action.index) sources.push(action.index);
      if (action.type === 'condition') for (const term of action.condition.terms) { sources.push(term.left); if (term.right) sources.push(term.right); }
    });
  }
  // The values passed to a custom function are sources too (one level: they are never function calls themselves).
  for (const source of [...sources]) if (source && typeof source === 'object' && 'function' in source) sources.push(...Object.values(source.args ?? {}));
  return sources;
}

/** Function calls in a holder, for custom function renames, parameter changes and removal. */
export function functionCallsIn(holder: LogicHolder): FunctionCall[] {
  return sourcesIn(holder).filter((source): source is FunctionCall => Boolean(source) && typeof source === 'object' && 'function' in source);
}

/** Point widget-value sources at new IDs, for duplicated and pasted subtrees. */
export function remapWidgetSources(holder: LogicHolder, map: Map<string, string>) {
  for (const source of sourcesIn(holder)) if ('widget' in source && map.has(source.widget)) source.widget = map.get(source.widget)!;
  for (const actions of Object.values(holder.actions ?? {})) {
    eachAction(actions, (action) => {
      if ((action.type === 'setFormField' || action.type === 'resetFormField' || action.type === 'controlPageView' || action.type === 'controlTimer' || action.type === 'animate') && map.has(action.widget)) action.widget = map.get(action.widget)!;
      if (action.type === 'validateForm' && map.has(action.form)) action.form = map.get(action.form)!;
    });
  }
}

/** Every reference to a variable in one widget or page (the updateState target is the action's own object). */
export function refsIn(holder: LogicHolder): VarRef[] {
  const refs: VarRef[] = [...Object.values(holder.bindings ?? {}), ...(holder.query?.list ? [holder.query.list] : [])];
  if (holder.visibleWhen) refs.push(holder.visibleWhen);
  for (const actions of Object.values(holder.actions ?? {})) {
    eachAction(actions, (action) => { if (action.type === 'updateState') refs.push(action.target); });
  }
  for (const source of sourcesIn(holder)) if ('variable' in source && !refs.includes(source.variable)) refs.push(source.variable);
  return refs;
}

/** Widgets and pages that use a variable, as labels for a refusal message. Page scope only looks at that page. */
export function usersOf(document: BuilderDocument, scope: VarScope, name: string, page?: Page, pageWidgets?: Set<string>): LogicHolder[] {
  const holders: LogicHolder[] = [
    ...Object.entries(document.widgets).filter(([id]) => !pageWidgets || pageWidgets.has(id)).map(([, widget]) => widget),
    ...(page ? [page] : document.pages),
    ...(page ? page.actionBlocks ?? [] : allBlocks(document)).map(blockHolder),
  ];
  return holders.filter((holder) => refsIn(holder).some((ref) => ref.scope === scope && ref.name === name));
}

/** Rename every reference in the given widgets and pages (mutates them). */
export function renameRefs(holders: LogicHolder[], scope: VarScope, from: string, to: string) {
  for (const holder of holders) for (const ref of refsIn(holder)) if (ref.scope === scope && ref.name === from) ref.name = to;
}

/** Output names read anywhere in an action list, so unread outputs are not declared in generated code. */
export function outputsRead(actions: Action[]): Set<string> {
  const names = new Set<string>();
  for (const source of sourcesIn({ actions: { list: actions } })) if ('output' in source) names.add(source.output);
  return names;
}

/** Rename an output in the actions that follow the one that sets it (returns new actions). */
export function renameOutput(actions: Action[], from: string, to: string): Action[] {
  const copy = structuredClone(actions);
  for (const source of sourcesIn({ actions: { list: copy } })) if ('output' in source && source.output === from) source.output = to;
  return copy;
}

/** Rename a loop's item in the actions that read it (returns new actions). */
export function renameItem(actions: Action[], from: string, to: string): Action[] {
  const copy = structuredClone(actions);
  for (const source of sourcesIn({ actions: { list: copy } })) if ('item' in source && source.item === from) source.item = to;
  return copy;
}

type ApiRenames = { variables?: Record<string, string>; paths?: Record<string, string> };

/**
 * Follow renamed variables and JSON paths of one API call into the actions that call it and read its output
 * (mutates the actions). Outputs are scoped like in validation, so a same-named output of another call is untouched.
 */
export function renameApiFields(actions: Action[], callId: string, renames: ApiRenames, outer: Map<string, string> = new Map()) {
  const scope = new Map(outer);
  const fix = (source: ValueSource) => {
    if ('output' in source && source.field && scope.get(source.output) === callId && renames.paths?.[source.field]) source.field = renames.paths[source.field];
  };
  for (const action of actions) {
    const alone: Action = action.type === 'condition' ? { ...action, then: [], else: [] } : action.type === 'loop' ? { ...action, actions: [] } : action.type === 'parallel' ? { ...action, branches: [] } : action;
    for (const source of sourcesIn({ actions: { list: [alone] } })) fix(source);
    for (const list of nestedActions(action)) renameApiFields(list, callId, renames, scope);
    if (action.type === 'apiCall' && action.call === callId && renames.variables) {
      action.args = Object.fromEntries(Object.entries(action.args).map(([name, value]) => [renames.variables![name] ?? name, value]));
    }
    if (action.type === 'apiCall') scope.set(action.output, action.call);
    if (action.type === 'confirmDialog' || action.type === 'pickDate') scope.delete(action.output);
  }
}

/** Does any action in these holders call this API call? */
export function apiCallUsed(holders: LogicHolder[], callId: string): number {
  let count = 0;
  for (const holder of holders) {
    if (holder.query?.call === callId) count += 1;
    for (const actions of Object.values(holder.actions ?? {})) eachAction(actions, (action) => { if (action.type === 'apiCall' && action.call === callId) count += 1; });
  }
  return count;
}

/** Parse `$.data.items[0]['full name']` into keys and indexes, or undefined when it is not supported. */
export function parseJsonPath(path: string): (string | number)[] | undefined {
  if (typeof path !== 'string' || path.length > 256 || !path.startsWith('$')) return undefined;
  const steps: (string | number)[] = [];
  let rest = path.slice(1);
  while (rest) {
    const match = /^\.([A-Za-z_][A-Za-z0-9_-]*)/.exec(rest) ?? /^\[(\d{1,9})\]/.exec(rest) ?? /^\['([^'\\]*)'\]/.exec(rest) ?? /^\["([^"\\]*)"\]/.exec(rest);
    if (!match) return undefined;
    steps.push(match[0].startsWith('[') && /^\d/.test(match[1]) ? Number(match[1]) : match[1]);
    rest = rest.slice(match[0].length);
  }
  return steps;
}

