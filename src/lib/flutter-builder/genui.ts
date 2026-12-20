import { applyOperations, widgetDef, type BuilderDocument, type BuilderOperation, type PropValue } from './model.ts';

/** The deliberately small command surface accepted from a deterministic or provider-backed GenUI adapter. */
export type ApprovedGenUiCommand =
  | { type: 'addWidget'; id: string; widgetType: string; parentId: string; props?: Record<string, PropValue> }
  | { type: 'updateProps'; id: string; props: Record<string, PropValue> };

const maxCommands = 64;
const idPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const safeCategories = new Set(['Layout', 'Base', 'Form']);
const forbiddenProps = new Set(['action', 'route', 'onTap', 'onLongPress', 'onDoubleTap']);

function fail(message: string): never {
  throw new Error(`GenUI command rejected: ${message}`);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function props(value: unknown, widgetType: string): Record<string, PropValue> {
  const input = record(value ?? {}, `${widgetType} props`);
  const definition = widgetDef(widgetType)!;
  const allowed = new Set(definition.props.map((prop) => prop.name));
  for (const [name, propValue] of Object.entries(input)) {
    if (!allowed.has(name)) fail(`${widgetType} does not allow prop ${name}.`);
    if (forbiddenProps.has(name)) fail(`${name} cannot be supplied by generated UI.`);
    if (propValue !== null && typeof propValue !== 'string' && typeof propValue !== 'number' && typeof propValue !== 'boolean') {
      fail(`${widgetType}.${name} must be a scalar prop.`);
    }
  }
  return input as Record<string, PropValue>;
}

function widgetType(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) fail('widgetType is required.');
  const definition = widgetDef(value);
  if (!definition || !safeCategories.has(definition.category)) fail(`${value} is not an approved built-in UI widget.`);
  return value;
}

function id(value: unknown, label: string): string {
  if (typeof value !== 'string' || !idPattern.test(value)) fail(`${label} must be a valid widget ID.`);
  return value;
}

function operation(command: unknown): BuilderOperation {
  const input = record(command, 'each command');
  if (input.type === 'addWidget') {
    if (Object.keys(input).some((key) => !['type', 'id', 'widgetType', 'parentId', 'props'].includes(key))) fail('addWidget contains an unknown field.');
    const type = widgetType(input.widgetType);
    return { type: 'addWidget', id: id(input.id, 'id'), widgetType: type, parentId: id(input.parentId, 'parentId'), ...(input.props === undefined ? {} : { props: props(input.props, type) }) };
  }
  if (input.type === 'updateProps') {
    if (Object.keys(input).some((key) => !['type', 'id', 'props'].includes(key))) fail('updateProps contains an unknown field.');
    const target = id(input.id, 'id');
    // The target type is checked by applyOperations; this lookup is intentionally deferred until the current document is known.
    return { type: 'updateProps', id: target, props: record(input.props, 'props') as Record<string, PropValue> };
  }
  fail('only addWidget and updateProps are allowed; actions, routes and code are not executable GenUI commands.');
}

/** Apply only approved typed UI commands. Every operation is still validated by the Builder model. */
export function applyApprovedGenUiCommands(document: BuilderDocument, commands: unknown): BuilderDocument {
  if (!Array.isArray(commands) || commands.length < 1 || commands.length > maxCommands) fail(`commands must contain 1–${maxCommands} items.`);
  let next = document;
  for (const command of commands) {
    const candidate = operation(command);
    if (candidate.type === 'updateProps') {
      const existing = next.widgets[candidate.id];
      if (!existing) fail(`widget ${candidate.id} does not exist.`);
      candidate.props = props(candidate.props, existing.type);
    }
    next = applyOperations(next, [candidate]);
  }
  return next;
}
