// Custom types of a Flutter Builder app: enums, and records with named, typed fields (which can be other custom types).
// A type is referred to by ID, so renaming it changes no variable. An enum value is its member name; a record value is
// JSON text with every field in the order the type defines them; a list field is a JSON array inside its record.
import { namePattern, nestedActions, ownItems, sourcesIn, reserved, scalarFits, defaultValue, varTypes, type Action, type Condition, type LogicHolder, type Scalar, type StateVariable, type ValueSource, type VarRef, type VarType } from './logic.ts';
import { allBlocks, blockHolder } from './logic.ts';
import { asPage, widgetDef, type BuilderDocument, type Page, type Widget } from './model.ts';

export type EnumDef = { id: string; name: string; values: string[] };
export type DataField = { name: string; type: VarType };
export type DataTypeDef = { id: string; name: string; fields: DataField[] };
export const MAX_TYPES = 100;
export const MAX_ENUM_VALUES = 200;
export const MAX_FIELDS = 50;
/** How deep records can hold records. */
export const MAX_TYPE_DEPTH = 5;
const MAX_RECORD_TEXT = 20_000;
/** Items a list field can start with. */
export const MAX_LIST_ITEMS = 100;

const typeNamePattern = /^[A-Z][A-Za-z0-9]{0,63}$/;
// Names the generated types file itself uses. Pages import the file with a prefix, so Flutter's names cannot clash.
const coreNames = new Set(['String', 'Object', 'Map', 'List', 'Set', 'Enum', 'Type', 'Function', 'Record', 'Color', 'Null', 'Never', 'Iterable', 'FormatException']);
const memberNames = new Set(['values', 'index', 'name', 'hashCode', 'runtimeType', 'toString', 'noSuchMethod', 'copyWith', 'toJson', 'fromJson', 'encode', 'decode', 'other', 'json', 'text', 'value', 'jsonDecode', 'jsonEncode', 'identical']);

export const isEnumType = (type: VarType): type is `enum:${string}` => type.startsWith('enum:');
export const isDataType = (type: VarType): type is `data:${string}` => type.startsWith('data:');
/** A list field of a record: `list:` and the type of its items. Only record fields are lists. */
export const isListType = (type: VarType): type is `list:${string}` => type.startsWith('list:');
export const itemTypeOf = (type: VarType) => type.slice('list:'.length) as VarType;
/** A custom type, whose Dart code lives in the generated types file. */
export const isCustomType = (type: VarType) => isEnumType(type) || isDataType(type) || isListType(type);
/** A value kept as JSON text: a record or a list. */
const isComposite = (type: VarType) => isDataType(type) || isListType(type);
export const enumOf = (document: BuilderDocument, type: VarType) => (isEnumType(type) ? document.enums?.find((entry) => entry.id === type.slice(5)) : undefined);
export const dataTypeOf = (document: BuilderDocument, type: VarType) => (isDataType(type) ? document.dataTypes?.find((entry) => entry.id === type.slice(5)) : undefined);
/** A type as people read it: String, or the name of a custom type. */
export const typeLabel = (document: BuilderDocument, type: VarType): string =>
  (isListType(type) ? `List of ${typeLabel(document, itemTypeOf(type))}` : isEnumType(type) || isDataType(type) ? (enumOf(document, type) ?? dataTypeOf(document, type))?.name ?? 'a deleted type' : type);
export const typeExists = (document: BuilderDocument, type: VarType) => (varTypes as readonly string[]).includes(type) || Boolean(enumOf(document, type) ?? dataTypeOf(document, type));
/** The custom types of an app as variable types, for the type lists of the editor. */
export const customTypes = (document: BuilderDocument): VarType[] => [
  ...(document.enums ?? []).map((entry) => `enum:${entry.id}` as const), ...(document.dataTypes ?? []).map((entry) => `data:${entry.id}` as const),
];

function parsed(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length > MAX_RECORD_TEXT) return undefined;
  try {
    const record = JSON.parse(value) as unknown;
    return record && typeof record === 'object' && !Array.isArray(record) ? record as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

/** The items of a list value, or undefined when it is not a list. */
export function listItems(value: unknown): unknown[] | undefined {
  if (typeof value !== 'string' || value.length > MAX_RECORD_TEXT) return undefined;
  try {
    const items = JSON.parse(value) as unknown;
    return Array.isArray(items) ? items : undefined;
  } catch { return undefined; }
}

/** The starting value of any type: an enum's first member, a record with each field at its own default, an empty list. */
export function typeDefault(document: BuilderDocument, type: VarType): Scalar {
  if (isListType(type)) return '[]';
  if (isEnumType(type)) return enumOf(document, type)?.values[0] ?? '';
  const record = dataTypeOf(document, type);
  return record ? JSON.stringify(Object.fromEntries(record.fields.map((field) => [field.name, jsonOf(field.type, typeDefault(document, field.type))]))) : defaultValue(type);
}

/** A value as it stands inside a record's JSON, and back. */
export const jsonOf = (type: VarType, value: Scalar): unknown => (isComposite(type) ? JSON.parse(String(value)) : value);
export const scalarOf = (type: VarType, value: unknown): unknown => (isComposite(type) ? JSON.stringify(value) : value);

/** Why a value does not fit a type, naming the field, or undefined when it fits. */
export function valueProblem(document: BuilderDocument, type: VarType, value: unknown, where: string): string | undefined {
  if (isListType(type)) {
    const items = listItems(value);
    if (!items) return `${where} must be a list.`;
    if (items.length > MAX_LIST_ITEMS) return `${where} can start with at most ${MAX_LIST_ITEMS} items.`;
    for (const [index, item] of items.entries()) {
      const problem = valueProblem(document, itemTypeOf(type), scalarOf(itemTypeOf(type), item), `${where} item ${index + 1}`);
      if (problem) return problem;
    }
    return undefined;
  }
  const custom = enumOf(document, type);
  if (custom) return typeof value === 'string' && custom.values.includes(value) ? undefined : `${where} is ${JSON.stringify(value)}, which is not a value of ${custom.name}. Choose one of ${custom.values.join(', ')}.`;
  const record = dataTypeOf(document, type);
  if (!record) return scalarFits(type, value) ? undefined : `${where} must be a ${typeLabel(document, type)}.`;
  const fields = parsed(value);
  if (!fields) return `${where} must be a ${record.name} record.`;
  const extra = Object.keys(fields).find((name) => !record.fields.some((field) => field.name === name));
  if (extra) return `${where} has a field ${extra}, which ${record.name} does not define.`;
  for (const field of record.fields) {
    if (!(field.name in fields)) return `${where} has no ${field.name}, a field of ${record.name}.`;
    const problem = valueProblem(document, field.type, scalarOf(field.type, fields[field.name]), `${where}.${field.name}`);
    if (problem) return problem;
  }
  return undefined;
}

/** The type at a dotted field path, such as `address.city`. A list also has a `length`, an int no action can change. */
export function fieldTypeAt(document: BuilderDocument, type: VarType, path: string): VarType | undefined {
  let current: VarType | undefined = type;
  for (const name of path.split('.')) {
    current = current && (isListType(current) ? (name === 'length' ? 'int' : undefined) : dataTypeOf(document, current)?.fields.find((field) => field.name === name)?.type);
  }
  return current;
}

/** The value at a dotted field path of a record value. */
export function fieldValueAt(document: BuilderDocument, type: VarType, value: Scalar, path: string): Scalar {
  let current: VarType = type;
  let at: unknown = value;
  for (const name of path.split('.')) {
    const next = fieldTypeAt(document, current, name)!;
    if (isListType(current)) return listItems(at)?.length ?? 0;
    at = scalarOf(next, parsed(at)?.[name]);
    if (at === undefined) return typeDefault(document, next);
    current = next;
  }
  return at as Scalar;
}

/** A record value with one field replaced. */
export function withFieldValue(document: BuilderDocument, type: VarType, value: Scalar, name: string, next: Scalar): string {
  const record = parsed(value) ?? {};
  const field = dataTypeOf(document, type)!.fields.find((entry) => entry.name === name)!;
  return JSON.stringify({ ...record, [name]: jsonOf(field.type, next) });
}

/** A variable read through a field path, as if the field were a variable of its own. */
export function fieldOf(document: BuilderDocument, variable: StateVariable, path: string): StateVariable | undefined {
  const type = fieldTypeAt(document, variable.type, path);
  return type && { ...variable, name: `${variable.name}.${path}`, type, initial: fieldValueAt(document, variable.type, variable.initial, path) };
}

/** Every field path inside a type, parents before their fields. */
export function fieldPaths(document: BuilderDocument, type: VarType, depth = MAX_TYPE_DEPTH): { path: string; type: VarType }[] {
  if (isListType(type)) return [{ path: 'length', type: 'int' }];
  const record = depth ? dataTypeOf(document, type) : undefined;
  return (record?.fields ?? []).flatMap((field) => [
    { path: field.name, type: field.type }, ...fieldPaths(document, field.type, depth - 1).map((inner) => ({ path: `${field.name}.${inner.path}`, type: inner.type })),
  ]);
}

/** Validate the custom types: names, members, fields, and records that never hold themselves. */
export function checkTypes(document: BuilderDocument, fail: (message: string) => never) {
  const names = new Set<string>();
  const ids = new Set<string>();
  const head = (entry: EnumDef | DataTypeDef, kind: string) => {
    if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(entry.id) || ids.has(`${kind}:${entry.id}`)) fail('Custom type IDs must be unique and use letters, numbers, - or _.');
    ids.add(`${kind}:${entry.id}`);
    if (typeof entry.name !== 'string' || !typeNamePattern.test(entry.name)) fail(`Type names start with a capital letter and use only letters and digits (${String(entry.name)}).`);
    if (coreNames.has(entry.name)) fail(`${entry.name} is a Dart type. Choose another name.`);
    if (names.has(entry.name)) fail(`Two custom types are named ${entry.name}.`);
    names.add(entry.name);
  };
  const member = (name: unknown, where: string, seen: Set<string>, what: string) => {
    if (typeof name !== 'string' || !namePattern.test(name)) fail(`${where}: a ${what} starts with a lowercase letter and uses only letters and digits (${String(name)}).`);
    if (reserved.has(name as string) || memberNames.has(name as string)) fail(`${where}: ${String(name)} is reserved in Dart. Choose another ${what} name.`);
    if (seen.has(name as string)) fail(`${where} has ${String(name)} twice.`);
    seen.add(name as string);
  };
  for (const [list, label] of [[document.enums, 'enums'], [document.dataTypes, 'data types']] as const) {
    if (list !== undefined && (!Array.isArray(list) || !list.length || list.length > MAX_TYPES)) fail(`An app can hold 1–${MAX_TYPES} ${label}; an empty list must be left out.`);
  }
  for (const entry of document.enums ?? []) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).sort().join() !== 'id,name,values') fail('An enum is invalid.');
    head(entry, 'enum');
    if (!Array.isArray(entry.values) || !entry.values.length || entry.values.length > MAX_ENUM_VALUES) fail(`Enum ${entry.name} needs 1–${MAX_ENUM_VALUES} values.`);
    const seen = new Set<string>();
    for (const value of entry.values) member(value, `Enum ${entry.name}`, seen, 'value');
  }
  for (const entry of document.dataTypes ?? []) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).sort().join() !== 'fields,id,name') fail('A data type is invalid.');
    head(entry, 'data');
    if (!Array.isArray(entry.fields) || !entry.fields.length || entry.fields.length > MAX_FIELDS) fail(`Data type ${entry.name} needs 1–${MAX_FIELDS} fields.`);
    const seen = new Set<string>();
    for (const field of entry.fields) {
      if (!field || typeof field !== 'object' || Object.keys(field).sort().join() !== 'name,type') fail(`Data type ${entry.name} has an invalid field.`);
      member(field.name, `Data type ${entry.name}`, seen, 'field');
      if (typeof field.type !== 'string' || !typeExists(document, isListType(field.type) ? itemTypeOf(field.type) : field.type)) fail(`Field ${field.name} of ${entry.name} has a type that does not exist. Choose another type.`);
    }
  }
  // A record can hold a list of itself (a comment and its replies), because a list starts empty.
  const visit = (entry: DataTypeDef, trail: DataTypeDef[]) => {
    if (trail.includes(entry)) fail(`Data type ${entry.name} holds itself (${[...trail.slice(trail.indexOf(entry)), entry].map((step) => step.name).join(' → ')}). Remove one of those fields.`);
    if (trail.length >= MAX_TYPE_DEPTH) fail(`Records can hold records at most ${MAX_TYPE_DEPTH} levels deep (${[...trail, entry].map((step) => step.name).join(' → ')}).`);
    for (const field of entry.fields) { const inner = dataTypeOf(document, field.type); if (inner) visit(inner, [...trail, entry]); }
  };
  for (const entry of document.dataTypes ?? []) visit(entry, []);
}

/** A widget, page or action block that can use state, with the page whose state it sees and a name for messages. */
export type Place = { holder: LogicHolder; page?: Page; label: string };
export function places(document: BuilderDocument): Place[] {
  const found: Place[] = [];
  const blocks = (page: Page | undefined, list: ReturnType<typeof allBlocks>) => {
    for (const block of list) found.push({ holder: blockHolder(block), page, label: `action block ${block.name}${page ? ` on ${page.name}` : ''}` });
  };
  for (const page of [...document.pages, ...(document.components ?? []).map(asPage)]) {
    const visit = (id: string) => {
      const widget = document.widgets[id];
      if (!widget) return;
      const text = [widget.props.label, widget.props.title, widget.props.text].find((value) => typeof value === 'string' && value.trim());
      found.push({ holder: widget, page, label: `${widget.name ?? `${widgetDef(widget.type)?.label ?? widget.type}${text ? ` "${String(text).slice(0, 40)}"` : ''}`} on ${page.name}` });
      widget.children.forEach(visit);
    };
    visit(page.rootId);
    if (page.actions) found.push({ holder: { actions: page.actions }, page, label: `the events of ${page.name}` });
    blocks(page, page.actionBlocks ?? []);
  }
  blocks(undefined, document.actionBlocks ?? []);
  return found;
}

type Outputs = Map<string, VarType | { call: string }>;

/**
 * Every stored value that has a custom type: initial values, defaults of parameters, values given to parameters and
 * callbacks, values set by actions and values conditions compare with.
 */
function typedValues(document: BuilderDocument, typeOf: (ref: VarRef, page?: Page) => VarType | undefined, visit: (type: VarType, value: Scalar, label: string, set: (value: Scalar) => void) => void) {
  const calls = document.api?.calls ?? [];
  const components = document.components ?? [];
  const states: [StateVariable[] | undefined, string][] = [
    [document.appState, 'app state'],
    ...[...document.pages, ...components].flatMap((page) => [[page.state, `the state of ${page.name}`], [page.params, `the parameters of ${page.name}`]] as [StateVariable[] | undefined, string][]),
    ...calls.map((call) => [call.variables, `the variables of API call ${call.name}`] as [StateVariable[], string]),
  ];
  for (const [variables, label] of states) for (const variable of variables ?? []) visit(variable.type, variable.initial, `the initial value of ${variable.name} in ${label}`, (value) => { variable.initial = value; });
  const set = (type: VarType | undefined, value: ValueSource | undefined, label: string) => {
    if (type && value && 'literal' in value) visit(type, value.literal, label, (next) => { value.literal = next; });
  };
  const values = (params: readonly { name: string; type: VarType }[] | undefined, args: Record<string, ValueSource> | undefined, label: string) => {
    for (const param of params ?? []) set(param.type, args?.[param.name], label);
  };
  const sourceType = (source: ValueSource, page: Page | undefined, outputs: Outputs): VarType | undefined => {
    if ('variable' in source) return typeOf(source.variable, page);
    if ('item' in source) return source.type;
    if (!('output' in source)) return undefined;
    const output = outputs.get(source.output);
    if (typeof output !== 'object') return output;
    const path = calls.find((call) => call.id === output.call)?.paths.find((entry) => entry.name === source.field);
    return path && path.type !== 'List' ? path.type : undefined;
  };
  const condition = (entry: Condition, page: Page | undefined, label: string, outputs: Outputs) => { for (const term of entry.terms) set(sourceType(term.left, page, outputs), term.right, label); };
  const walk = (actions: Action[], page: Page | undefined, label: string, before: Outputs) => {
    const outputs: Outputs = new Map(before);
    for (const action of actions) {
      if (action.type === 'condition') condition(action.condition, page, label, outputs);
      if (action.type === 'updateState') {
        const type = typeOf(action.target, page);
        set(type && (action.operation === 'addItem' || action.operation === 'removeItem') ? itemTypeOf(type) : type, action.value, label);
      }
      if (action.type === 'navigate') values(document.pages.find((entry) => entry.id === action.page)?.params, action.args, label);
      if (action.type === 'callback') values(components.find((entry) => entry.id === page?.id)?.callbacks?.find((entry) => entry.name === action.name)?.params, action.args, label);
      if (action.type === 'apiCall') {
        values(calls.find((call) => call.id === action.call)?.variables, action.args, label);
        outputs.set(action.output, { call: action.call });
      }
      for (const list of nestedActions(action)) walk(list, page, label, outputs);
    }
  };
  for (const { holder, page, label } of places(document)) {
    for (const cases of Object.values(holder.conditional ?? {})) for (const entry of cases) condition(entry.condition, page, label, new Map());
    const widget = holder as Partial<Widget>;
    const component = widget.type === 'ComponentInstance' ? components.find((entry) => entry.id === widget.props?.component) : undefined;
    values(component?.params, holder.args, label);
    if (widget.type === 'BuilderSlot') values(components.find((entry) => entry.id === page?.id)?.builders?.find((entry) => entry.name === widget.props?.builder)?.params, holder.args, label);
    values(calls.find((call) => call.id === holder.query?.call)?.variables, holder.query?.args, label);
    for (const [trigger, actions] of Object.entries(holder.actions ?? {})) {
      walk(actions, page, label, new Map((component?.callbacks?.find((entry) => entry.name === trigger)?.params ?? []).map((param) => [param.name, param.type])));
    }
  }
}

const changeItems = (type: VarType, value: Scalar, change: (item: Scalar) => Scalar) =>
  JSON.stringify((listItems(value) ?? []).map((item) => jsonOf(itemTypeOf(type), change(scalarOf(itemTypeOf(type), item) as Scalar))));
const list = (labels: string[]) => { const unique = [...new Set(labels)]; return `${unique.slice(0, 4).join(', ')}${unique.length > 4 ? ` and ${unique.length - 4} more places` : ''}`; };

/**
 * Add or replace an enum. `renames` maps an old value to the one that takes its place, for a rename or a replacement;
 * a value that is gone without one, and is still used, is refused with the places that use it.
 */
export function applyEnum(document: BuilderDocument, next: EnumDef, renames: Record<string, string>, typeOf: (ref: VarRef, page?: Page) => VarType | undefined, fail: (message: string) => never) {
  const type: VarType = `enum:${next.id}`;
  const enums = (document.enums ??= []);
  const index = enums.findIndex((entry) => entry.id === next.id);
  if (index < 0) { enums.push(next); return; }
  const old = enums[index];
  for (const [from, to] of Object.entries(renames)) if (!old.values.includes(from) || !next.values.includes(to)) fail(`${old.name} cannot turn ${from} into ${to}: one of them is not a value of it.`);
  const gone = old.values.filter((value) => !next.values.includes(value) && !(value in renames));
  const missing = new Map<string, string[]>();
  const change = (at: VarType, value: Scalar, label: string): Scalar => {
    if (at === type) {
      if (gone.includes(String(value))) missing.set(String(value), [...(missing.get(String(value)) ?? []), label]);
      return renames[String(value)] ?? value;
    }
    if (isListType(at)) return changeItems(at, value, (item) => change(itemTypeOf(at), item, label));
    const record = dataTypeOf(document, at);
    const fields = record && parsed(value);
    if (!fields) return value;
    return JSON.stringify(Object.fromEntries(record.fields.map((field) => [field.name, jsonOf(field.type, change(field.type, scalarOf(field.type, fields[field.name]) as Scalar, label))])));
  };
  typedValues(document, typeOf, (at, value, label, set) => { if (isCustomType(at)) set(change(at, value, label)); });
  if (missing.size) fail([...missing].map(([value, labels]) => `${old.name} value ${value} is still used by ${list(labels)}.`).join(' ') + ' Choose a value to replace it with, or change those places first.');
  enums[index] = next;
}

/** Add or replace a record type. `renames` maps old field names to new ones, which follow into every reference and stored value. */
export function applyDataType(document: BuilderDocument, next: DataTypeDef, renames: Record<string, string>, refsIn: (holder: LogicHolder) => VarRef[], typeOf: (ref: VarRef, page?: Page) => VarType | undefined, fail: (message: string) => never) {
  const type: VarType = `data:${next.id}`;
  const types = (document.dataTypes ??= []);
  const index = types.findIndex((entry) => entry.id === next.id);
  if (index < 0) { types.push(next); return; }
  const old = types[index];
  const problems = new Map<string, string[]>();
  // References read a field by its path; every step that is a field of this type follows its new name.
  const follow = (from: VarType | undefined, path: string, label: string) => {
    let at = from;
    return path.split('.').map((name) => {
      const field = at && dataTypeOf(document, at)?.fields.find((entry) => entry.name === name);
      const owner = at;
      at = field ? field.type : undefined;
      if (owner !== type || !field) return name;
      const to = renames[name] ?? name;
      const after = next.fields.find((entry) => entry.name === to);
      const problem = !after ? `${old.name}.${name} is still used by` : after.type !== field.type ? `${old.name}.${name} cannot become ${typeLabel(document, after.type)} while it is used by` : undefined;
      if (problem) problems.set(problem, [...(problems.get(problem) ?? []), label]);
      return to;
    }).join('.');
  };
  // Items of a repeated list are read by a path too; their types are looked up before any reference changes.
  const repeats = Object.values(document.widgets).some((widget) => widget.query?.list);
  for (const { holder, page, label } of repeats ? places(document) : []) {
    const widget = holder as Partial<Widget>;
    if (!page || !widget.type) continue;
    const types = ownItems(document, page, widget as Widget);
    if (!types.size) continue;
    for (const field of [...Object.values(widget.itemBindings ?? {}), ...sourcesIn(holder).filter((source) => 'item' in source)]) {
      const own = types.get(field.item);
      if (own && field.path.startsWith('$.')) field.path = `$.${follow(own, field.path.slice(2), label)}`;
    }
  }
  for (const { holder, page, label } of places(document)) {
    for (const ref of refsIn(holder)) if (ref.field) ref.field = follow(typeOf({ scope: ref.scope, name: ref.name }, page), ref.field, label);
  }
  if (problems.size) fail([...problems].map(([problem, labels]) => `${problem} ${list(labels)}.`).join(' ') + ' Change those places first.');
  const change = (at: VarType, value: Scalar): Scalar => {
    if (isListType(at)) return changeItems(at, value, (item) => change(itemTypeOf(at), item));
    const before = dataTypeOf(document, at);
    const fields = before && parsed(value);
    if (!fields) return value;
    const back = Object.fromEntries(Object.entries(renames).map(([from, to]) => [to, from]));
    return JSON.stringify(Object.fromEntries((at === type ? next : before).fields.map((field) => {
      const name = at === type ? back[field.name] ?? field.name : field.name;
      const was = before.fields.find((entry) => entry.name === name);
      return [field.name, was && was.type === field.type ? jsonOf(field.type, change(field.type, scalarOf(field.type, fields[name]) as Scalar)) : undefined];
    })));
  };
  const stored: [VarType, Scalar, (value: Scalar) => void][] = [];
  typedValues(document, typeOf, (at, value, _label, set) => { if (isComposite(at)) stored.push([at, change(at, value), set]); });
  types[index] = next;
  // A new field, or one with another type, starts at its type's default; that needs the new definition in place.
  const filled = (at: VarType, value: unknown): unknown => {
    if (isListType(at)) return Array.isArray(value) ? value.map((item) => filled(itemTypeOf(at), item)) : [];
    const record = dataTypeOf(document, at);
    if (!record) return value === undefined ? jsonOf(at, typeDefault(document, at)) : value;
    const fields = (value ?? {}) as Record<string, unknown>;
    return Object.fromEntries(record.fields.map((field) => [field.name, filled(field.type, fields[field.name])]));
  };
  checkTypes(document, fail);
  for (const [at, value, set] of stored) set(JSON.stringify(filled(at, JSON.parse(String(value)))));
}

/** Where a custom type is used: variables, parameters, callback and API values, and fields of other types. */
export function typeUsers(document: BuilderDocument, type: VarType): string[] {
  const of = (list: readonly { name: string; type: string }[] | undefined, where: (name: string) => string) =>
    (list ?? []).filter((entry) => entry.type === type || entry.type === `list:${type}`).map((entry) => where(entry.name));
  return [
    ...of(document.appState, (name) => `app state ${name}`),
    ...document.pages.flatMap((page) => [...of(page.state, (name) => `${name} on ${page.name}`), ...of(page.params, (name) => `parameter ${name} of ${page.name}`)]),
    ...(document.components ?? []).flatMap((component) => [
      ...of(component.state, (name) => `${name} in ${component.name}`), ...of(component.params, (name) => `parameter ${name} of ${component.name}`),
      ...[...(component.callbacks ?? []), ...(component.builders ?? [])].flatMap((entry) => of(entry.params, (name) => `${component.name}.${entry.name} value ${name}`)),
    ]),
    ...(document.api?.calls ?? []).flatMap((call) => [...of(call.variables, (name) => `${name} of API call ${call.name}`), ...of(call.paths, (name) => `JSON path ${name} of ${call.name}`)]),
    ...(document.dataTypes ?? []).flatMap((entry) => of(entry.fields, (name) => `${entry.name}.${name}`)),
  ];
}
