// Writes small synthetic .fig files for tests: the import tests and the import E2E share it. Not part of the app.
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

// ---------------------------------------------------------------- a small Kiwi encoder for synthetic test files

class Writer {
  constructor() { this.bytes = []; }
  byte(value) { this.bytes.push(value & 255); }
  varUint(value) { value >>>= 0; do { let byte = value & 127; value >>>= 7; if (value) byte |= 128; this.byte(byte); } while (value); }
  varInt(value) { this.varUint((value << 1) ^ (value >> 31)); }
  varFloat(value) {
    if (value === 0) { this.byte(0); return; }
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    let bits = view.getInt32(0, true);
    bits = (bits >>> 23) | (bits << 9);
    this.byte(bits); this.byte(bits >> 8); this.byte(bits >> 16); this.byte(bits >> 24);
  }
  string(text) { for (const byte of Buffer.from(text, 'utf8')) this.byte(byte); this.byte(0); }
  buffer() { return Buffer.from(this.bytes); }
}
const builtin = { bool: -1, byte: -2, int: -3, uint: -4, float: -5, string: -6 };

/** definitions: [{ name, kind, fields: [{ name, type, array? }] }] (enum fields: [{ name, value }]). */
function encodeSchema(definitions) {
  const writer = new Writer();
  const index = new Map(definitions.map((definition, position) => [definition.name, position]));
  writer.varUint(definitions.length);
  for (const definition of definitions) {
    writer.string(definition.name);
    writer.byte(['ENUM', 'STRUCT', 'MESSAGE'].indexOf(definition.kind));
    writer.varUint(definition.fields.length);
    definition.fields.forEach((field, position) => {
      writer.string(field.name);
      writer.varInt(definition.kind === 'ENUM' ? 0 : (builtin[field.type] ?? index.get(field.type)));
      writer.byte(field.array ? 1 : 0);
      writer.varUint(definition.kind === 'ENUM' ? field.value : position + 1);
    });
  }
  return writer.buffer();
}

function encodeMessage(definitions, rootName, value) {
  const writer = new Writer();
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  const one = (type, item) => {
    switch (type) {
      case 'bool': writer.byte(item ? 1 : 0); return;
      case 'byte': writer.byte(item); return;
      case 'int': writer.varInt(item); return;
      case 'uint': writer.varUint(item); return;
      case 'float': writer.varFloat(item); return;
      case 'string': writer.string(item); return;
      default: encode(byName.get(type), item);
    }
  };
  function encode(definition, item) {
    if (definition.kind === 'ENUM') { writer.varUint(definition.fields.find((field) => field.name === item).value); return; }
    definition.fields.forEach((field, position) => {
      const present = item[field.name] !== undefined;
      if (definition.kind === 'STRUCT') { assert.ok(present, `${definition.name}.${field.name} is required`); }
      else if (!present) return;
      else writer.varUint(position + 1);
      const fieldValue = item[field.name];
      if (field.array) {
        if (field.type === 'byte') { writer.varUint(fieldValue.length); for (const byte of fieldValue) writer.byte(byte); return; }
        writer.varUint(fieldValue.length);
        for (const element of fieldValue) one(field.type, element);
      } else one(field.type, fieldValue);
    });
    if (definition.kind === 'MESSAGE') writer.varUint(0);
  }
  encode(byName.get(rootName), value);
  return writer.buffer();
}

const enumOf = (name, values) => ({ name, kind: 'ENUM', fields: values.map((item, value) => ({ name: item, value })) });
const schema = [
  enumOf('NodeType', ['NONE', 'DOCUMENT', 'CANVAS', 'GROUP', 'FRAME', 'BOOLEAN_OPERATION', 'VECTOR', 'STAR', 'LINE', 'ELLIPSE', 'RECTANGLE', 'REGULAR_POLYGON', 'ROUNDED_RECTANGLE', 'TEXT', 'SLICE', 'SYMBOL', 'INSTANCE', 'VARIABLE_SET', 'VARIABLE', 'TEXT_PATH']),
  enumOf('ConstraintType', ['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE', 'FIXED_MIN', 'FIXED_MAX']),
  enumOf('TextCase', ['ORIGINAL', 'UPPER', 'LOWER', 'TITLE', 'SMALL_CAPS', 'SMALL_CAPS_FORCED']),
  enumOf('MaskType', ['ALPHA', 'OUTLINE', 'LUMINANCE']),
  enumOf('LayoutGridType', ['MIN', 'CENTER', 'STRETCH', 'MAX']),
  enumOf('LayoutGridPattern', ['STRIPES', 'GRID']),
  enumOf('Axis', ['X', 'Y']),
  enumOf('VariableResolvedDataType', ['BOOLEAN', 'FLOAT', 'STRING', 'COLOR', 'MAP']),
  enumOf('VariableDataType', ['BOOLEAN', 'FLOAT', 'STRING', 'ALIAS', 'COLOR']),
  enumOf('VariableField', ['MISSING', 'CORNER_RADIUS', 'PARAGRAPH_SPACING', 'PARAGRAPH_INDENT', 'STROKE_WEIGHT', 'STACK_SPACING', 'STACK_PADDING_LEFT', 'STACK_PADDING_TOP', 'STACK_PADDING_RIGHT', 'STACK_PADDING_BOTTOM', 'VISIBLE', 'TEXT_DATA', 'WIDTH', 'HEIGHT']),
  enumOf('InteractionType', ['ON_CLICK', 'AFTER_TIMEOUT', 'MOUSE_IN', 'MOUSE_OUT', 'ON_HOVER', 'MOUSE_DOWN', 'MOUSE_UP', 'ON_PRESS', 'NONE', 'DRAG', 'ON_KEY_DOWN', 'ON_VOICE']),
  enumOf('ConnectionType', ['NONE', 'INTERNAL_NODE', 'URL', 'BACK', 'CLOSE', 'SET_VARIABLE', 'UPDATE_MEDIA_RUNTIME', 'CONDITIONAL']),
  enumOf('NavigationType', ['NAVIGATE', 'OVERLAY', 'SWAP', 'SWAP_STATE', 'SCROLL_TO']),
  enumOf('TransitionType', ['INSTANT_TRANSITION', 'DISSOLVE', 'FADE', 'SLIDE_FROM_LEFT', 'SLIDE_FROM_RIGHT', 'SLIDE_FROM_TOP', 'SLIDE_FROM_BOTTOM', 'PUSH_FROM_LEFT', 'PUSH_FROM_RIGHT', 'SMART_ANIMATE']),
  enumOf('EasingType', ['IN_CUBIC', 'OUT_CUBIC', 'INOUT_CUBIC', 'LINEAR', 'IN_BACK_CUBIC', 'OUT_BACK_CUBIC', 'INOUT_BACK_CUBIC', 'CUSTOM_CUBIC', 'SPRING']),
  enumOf('PaintType', ['SOLID', 'GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND', 'IMAGE']),
  enumOf('StackMode', ['NONE', 'HORIZONTAL', 'VERTICAL']),
  enumOf('StackJustify', ['MIN', 'CENTER', 'MAX', 'SPACE_EVENLY', 'SPACE_BETWEEN']),
  enumOf('StackAlign', ['MIN', 'CENTER', 'MAX', 'BASELINE']),
  enumOf('StackSize', ['FIXED', 'RESIZE_TO_FIT', 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE']),
  enumOf('EffectType', ['INNER_SHADOW', 'DROP_SHADOW', 'FOREGROUND_BLUR', 'BACKGROUND_BLUR']),
  { name: 'GUID', kind: 'STRUCT', fields: [{ name: 'sessionID', type: 'uint' }, { name: 'localID', type: 'uint' }] },
  { name: 'Color', kind: 'STRUCT', fields: [{ name: 'r', type: 'float' }, { name: 'g', type: 'float' }, { name: 'b', type: 'float' }, { name: 'a', type: 'float' }] },
  { name: 'Vector', kind: 'STRUCT', fields: [{ name: 'x', type: 'float' }, { name: 'y', type: 'float' }] },
  { name: 'Matrix', kind: 'STRUCT', fields: ['m00', 'm01', 'm02', 'm10', 'm11', 'm12'].map((name) => ({ name, type: 'float' })) },
  { name: 'VariableID', kind: 'MESSAGE', fields: [{ name: 'guid', type: 'GUID' }] },
  { name: 'VariableAnyValue', kind: 'MESSAGE', fields: [{ name: 'boolValue', type: 'bool' }, { name: 'textValue', type: 'string' }, { name: 'floatValue', type: 'float' }, { name: 'alias', type: 'VariableID' }, { name: 'colorValue', type: 'Color' }] },
  { name: 'VariableData', kind: 'MESSAGE', fields: [{ name: 'value', type: 'VariableAnyValue' }, { name: 'dataType', type: 'VariableDataType' }, { name: 'resolvedDataType', type: 'VariableResolvedDataType' }] },
  { name: 'VariableDataValuesEntry', kind: 'MESSAGE', fields: [{ name: 'modeID', type: 'GUID' }, { name: 'variableData', type: 'VariableData' }] },
  { name: 'VariableDataValues', kind: 'MESSAGE', fields: [{ name: 'entries', type: 'VariableDataValuesEntry', array: true }] },
  { name: 'VariableSetMode', kind: 'MESSAGE', fields: [{ name: 'id', type: 'GUID' }, { name: 'name', type: 'string' }] },
  { name: 'VariableSetID', kind: 'MESSAGE', fields: [{ name: 'guid', type: 'GUID' }] },
  { name: 'VariableDataMapEntry', kind: 'MESSAGE', fields: [{ name: 'variableData', type: 'VariableData' }, { name: 'variableField', type: 'VariableField' }] },
  { name: 'VariableDataMap', kind: 'MESSAGE', fields: [{ name: 'entries', type: 'VariableDataMapEntry', array: true }] },
  { name: 'VariableModeBySetMapEntry', kind: 'MESSAGE', fields: [{ name: 'variableSetID', type: 'VariableSetID' }, { name: 'variableModeID', type: 'GUID' }] },
  { name: 'VariableModeBySetMap', kind: 'MESSAGE', fields: [{ name: 'entries', type: 'VariableModeBySetMapEntry', array: true }] },
  { name: 'LayoutGrid', kind: 'MESSAGE', fields: [{ name: 'type', type: 'LayoutGridType' }, { name: 'axis', type: 'Axis' }, { name: 'visible', type: 'bool' }, { name: 'numSections', type: 'int' }, { name: 'offset', type: 'float' }, { name: 'sectionSize', type: 'float' }, { name: 'gutterSize', type: 'float' }, { name: 'color', type: 'Color' }, { name: 'pattern', type: 'LayoutGridPattern' }] },
  { name: 'KeyTrigger', kind: 'MESSAGE', fields: [{ name: 'keyCodes', type: 'int', array: true }] },
  { name: 'PrototypeEvent', kind: 'MESSAGE', fields: [{ name: 'interactionType', type: 'InteractionType' }, { name: 'transitionTimeout', type: 'float' }, { name: 'keyTrigger', type: 'KeyTrigger' }] },
  { name: 'PrototypeAction', kind: 'MESSAGE', fields: [{ name: 'transitionNodeID', type: 'GUID' }, { name: 'transitionType', type: 'TransitionType' }, { name: 'transitionDuration', type: 'float' }, { name: 'easingType', type: 'EasingType' },
    { name: 'connectionType', type: 'ConnectionType' }, { name: 'navigationType', type: 'NavigationType' }, { name: 'connectionURL', type: 'string' }, { name: 'targetVariableID', type: 'GUID' }, { name: 'targetVariableData', type: 'VariableData' }] },
  { name: 'PrototypeInteraction', kind: 'MESSAGE', fields: [{ name: 'id', type: 'GUID' }, { name: 'event', type: 'PrototypeEvent' }, { name: 'actions', type: 'PrototypeAction', array: true }] },
  { name: 'PrototypeStartingPoint', kind: 'MESSAGE', fields: [{ name: 'name', type: 'string' }] },
  { name: 'ParentIndex', kind: 'MESSAGE', fields: [{ name: 'guid', type: 'GUID' }, { name: 'position', type: 'string' }] },
  { name: 'Image', kind: 'MESSAGE', fields: [{ name: 'hash', type: 'byte', array: true }] },
  { name: 'Paint', kind: 'MESSAGE', fields: [{ name: 'type', type: 'PaintType' }, { name: 'color', type: 'Color' }, { name: 'opacity', type: 'float' }, { name: 'visible', type: 'bool' }, { name: 'image', type: 'Image' }, { name: 'colorVar', type: 'VariableData' }] },
  { name: 'Effect', kind: 'MESSAGE', fields: [{ name: 'type', type: 'EffectType' }, { name: 'offset', type: 'Vector' }, { name: 'radius', type: 'float' }, { name: 'color', type: 'Color' }, { name: 'visible', type: 'bool' }] },
  { name: 'FontName', kind: 'MESSAGE', fields: [{ name: 'family', type: 'string' }, { name: 'style', type: 'string' }] },
  { name: 'TextData', kind: 'MESSAGE', fields: [{ name: 'characters', type: 'string' }, { name: 'characterStyleIDs', type: 'uint', array: true }, { name: 'styleOverrideTable', type: 'NodeChange', array: true }] },
  { name: 'GUIDPath', kind: 'MESSAGE', fields: [{ name: 'guids', type: 'GUID', array: true }] },
  { name: 'TextPathStart', kind: 'STRUCT', fields: [{ name: 'tValue', type: 'float' }, { name: 'forward', type: 'bool' }] },
  { name: 'VectorData', kind: 'MESSAGE', fields: [{ name: 'vectorNetworkBlob', type: 'uint' }, { name: 'normalizedSize', type: 'Vector' }] },
  { name: 'NodeChange', kind: 'MESSAGE', fields: [
    { name: 'guid', type: 'GUID' }, { name: 'parentIndex', type: 'ParentIndex' }, { name: 'type', type: 'NodeType' }, { name: 'name', type: 'string' },
    { name: 'size', type: 'Vector' }, { name: 'transform', type: 'Matrix' }, { name: 'fillPaints', type: 'Paint', array: true }, { name: 'effects', type: 'Effect', array: true },
    { name: 'stackMode', type: 'StackMode' }, { name: 'stackSpacing', type: 'float' }, { name: 'stackHorizontalPadding', type: 'float' }, { name: 'stackVerticalPadding', type: 'float' },
    { name: 'stackPrimaryAlignItems', type: 'StackJustify' }, { name: 'stackCounterAlignItems', type: 'StackAlign' }, { name: 'stackPrimarySizing', type: 'StackSize' },
    { name: 'fontSize', type: 'float' }, { name: 'fontName', type: 'FontName' }, { name: 'textData', type: 'TextData' }, { name: 'textTracking', type: 'float' }, { name: 'cornerRadius', type: 'float' },
    { name: 'symbolData', type: 'SymbolData' }, { name: 'vectorData', type: 'VectorData' }, { name: 'opacity', type: 'float' }, { name: 'visible', type: 'bool' },
    { name: 'futureThing', type: 'string' }, { name: 'guidPath', type: 'GUIDPath' }, { name: 'backgroundColor', type: 'Color' }, { name: 'frameMaskDisabled', type: 'bool' },
    { name: 'mask', type: 'bool' }, { name: 'styleID', type: 'uint' },
    { name: 'horizontalConstraint', type: 'ConstraintType' }, { name: 'verticalConstraint', type: 'ConstraintType' }, { name: 'textCase', type: 'TextCase' }, { name: 'maskType', type: 'MaskType' },
    { name: 'layoutGrids', type: 'LayoutGrid', array: true }, { name: 'variableSetModes', type: 'VariableSetMode', array: true }, { name: 'variableSetID', type: 'VariableSetID' },
    { name: 'variableResolvedType', type: 'VariableResolvedDataType' }, { name: 'variableDataValues', type: 'VariableDataValues' }, { name: 'variableConsumptionMap', type: 'VariableDataMap' },
    { name: 'variableModeBySetMap', type: 'VariableModeBySetMap' }, { name: 'prototypeInteractions', type: 'PrototypeInteraction', array: true }, { name: 'prototypeStartingPoint', type: 'PrototypeStartingPoint' },
    { name: 'variableScopes', type: 'string', array: true }, { name: 'strokePaints', type: 'Paint', array: true }, { name: 'strokeWeight', type: 'float' }, { name: 'cornerSmoothing', type: 'float' },
    { name: 'borderTopWeight', type: 'float' }, { name: 'borderRightWeight', type: 'float' }, { name: 'borderBottomWeight', type: 'float' }, { name: 'borderLeftWeight', type: 'float' }, { name: 'borderStrokeWeightsIndependent', type: 'bool' },
    { name: 'textPathStart', type: 'TextPathStart' },
  ] },
  { name: 'SymbolData', kind: 'MESSAGE', fields: [{ name: 'symbolID', type: 'GUID' }, { name: 'symbolOverrides', type: 'NodeChange', array: true }] },
  { name: 'Blob', kind: 'MESSAGE', fields: [{ name: 'bytes', type: 'byte', array: true }] },
  { name: 'Message', kind: 'MESSAGE', fields: [{ name: 'nodeChanges', type: 'NodeChange', array: true }, { name: 'blobs', type: 'Blob', array: true }] },
];

function canvasFig(message, { version = 101, compress = (bytes) => zlib.deflateRawSync(bytes) } = {}) {
  const chunk = (bytes) => { const length = Buffer.alloc(4); length.writeUInt32LE(bytes.length); return Buffer.concat([length, bytes]); };
  const header = Buffer.alloc(12);
  header.write('fig-kiwi', 0, 'latin1');
  header.writeUInt32LE(version, 8);
  return Buffer.concat([header, chunk(compress(encodeSchema(schema))), chunk(compress(encodeMessage(schema, 'Message', message)))]);
}

/** A ZIP with stored entries (what Figma writes for canvas.fig). */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** A vector network blob: segments are [start, end, start tangent, end tangent]; regions lists of segment loops. */
function networkBlob(vertices, segments, regions = []) {
  const parts = [];
  const u32 = (value) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); parts.push(bytes); };
  const f32 = (value) => { const bytes = Buffer.alloc(4); bytes.writeFloatLE(value); parts.push(bytes); };
  [vertices.length, segments.length, regions.length].forEach(u32);
  for (const [x, y] of vertices) { u32(0); f32(x); f32(y); }
  for (const [start, end, ts = [0, 0], te = [0, 0]] of segments) { u32(0); u32(start); ts.forEach(f32); u32(end); te.forEach(f32); }
  for (const loops of regions) { u32(1); u32(loops.length); for (const loop of loops) { u32(loop.length); loop.forEach(u32); } }
  return Buffer.concat(parts);
}

module.exports = { encodeSchema, encodeMessage, schema, canvasFig, zip, networkBlob };
