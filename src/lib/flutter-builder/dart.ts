// Real Dart generation for Flutter Builder documents. Output targets plain
// Flutter (no VibeForge runtime dependency) and only files under lib/vibeforge/.
import { localizationFile } from './localization.ts';
import { asPage, bodyOf, themeColorName, breakpointsOf, chartValues, componentOf, cornerNames, dashLengths, shadowList, gradientStops, hasValidation, navBarPages, optionList, parsePath, propActive, propsFor, sideNames, widgetDef, type BuilderDocument, type Component, type CustomActionDef, type CustomFunctionDef, type CustomWidgetDef, type Page, type PropValue, type Widget } from './model.ts';
import { appLevel, ownItemType, defaultValue, findBlock, findVariable, instanceTap, eachAction, gestureTriggers, type ApiType, outputsRead, tappableTypes, widgetValueTypes, type Action, type ActionBlock, type Condition, type ItemField, type OutputType, type Scalar, type StateVariable, type ValueSource, type VarRef, type VarScope, type VarType } from './logic.ts';
import { authFile, dartFile, backendFile, databaseFile, operationCode, privatePath, SERVER_FILE, serverFile, usesBackendFile, usesDatabase } from './backend-dart.ts';
import { authProvider, callTexts, operationDef, secretPattern } from './backend.ts';
import { testDart } from './app-tests.ts';
import { environmentFile, envPattern, usesEnvironmentFile } from './environments.ts';
import { dataTypeOf, fieldValueAt, isCustomType, isDataType, isEnumType, isListType, itemTypeOf, listItems, scalarOf, typeDefault, typeLabel } from './data-types.ts';
import { extraFileOf, extraFiles } from './extra-dart.ts';
import { seriesValues, sliceColors, fittedRows, textLines } from './extra-widgets.ts';
import { apiClassName, bodyPlaceholder, callHeaders, callUrl, findApiCall, parseJsonPath, urlPlaceholder, type ApiCall, type ApiDefinitions } from './api.ts';
import { stateManagementOf } from './state-management.ts';

export const GENERATED_ROOT = 'lib/vibeforge';
export type GeneratedFile = { path: string; content: string };

export function dartString(value: string): string {
  let out = "'";
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (char === '\\') out += '\\\\';
    else if (char === "'") out += "\\'";
    else if (char === '$') out += '\\$';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f || (code >= 0x2028 && code <= 0x2029)) out += `\\u{${code.toString(16)}}`;
    else out += char;
  }
  return out + "'";
}

// Theme colors read in the page or component being generated, so its file imports app_colors.dart.
let themeColorReads = 0;

/** A color value as Dart: a constant Color, or a theme color read from the generated AppColors for the current mode. */
export function dartColor(hex: string): string {
  const token = themeColorName(hex);
  if (token !== undefined) {
    themeColorReads++;
    return `AppColors.of(context).${token}`;
  }
  const rgb = hex.slice(1, 7).toUpperCase();
  const alpha = hex.length === 9 ? hex.slice(7, 9).toUpperCase() : 'FF';
  return `const Color(0x${alpha}${rgb})`;
}

const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));
const integer = (value: number) => String(Math.trunc(value));

/** Stable, unique Dart class and file names derived from page names. */
export function pageIdentifiers(pages: Page[]): Map<string, { className: string; file: string }> {
  const used = new Set<string>();
  const result = new Map<string, { className: string; file: string }>();
  for (const page of pages) {
    const words = page.name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    let base = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('') || 'Screen';
    if (/^[0-9]/.test(base)) base = `Screen${base}`;
    if (!base.endsWith('Page')) base += 'Page';
    let className = base;
    for (let suffix = 2; used.has(className); suffix++) className = `${base}${suffix}`;
    used.add(className);
    const file = className.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();
    result.set(page.id, { className, file: `${file}.dart` });
  }
  return result;
}

/** Dart class and file names of components: `ProfileCard` → `ProfileCardWidget` in `profile_card_widget.dart`. */
export function componentIdentifiers(components: readonly Component[] = []): Map<string, { className: string; file: string }> {
  return new Map(components.map((component) => {
    const className = `${component.name}Widget`;
    const file = className.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();
    return [component.id, { className, file: `${file}.dart` }];
  }));
}

const indent = (text: string, depth: number) => text.split('\n').map((line) => (line ? '  '.repeat(depth) + line : line)).join('\n');

function args(entries: (string | false | undefined)[]): string {
  const present = entries.filter((entry): entry is string => Boolean(entry));
  if (!present.length) return '()';
  return `(\n${present.map((entry) => indent(entry, 1) + ',').join('\n')}\n)`;
}

/** Per-page widget state: fields of the generated State class, named by type and tree order like `_switchValue1`. */
type PageState = {
  fields: string[]; disposals: string[];
  /** Statements initState runs. */
  starts: string[]; counters: Map<string, number>;
  /** An action calls setState, so the page needs a State class. */
  mutates: boolean;
  /** Bindings read AppState, so the page rebuilds when it changes. */
  listensToApp: boolean;
  /** Bindings read the signed-in user, so the page rebuilds when the session changes. */
  listensToAuth: boolean;
  usesAuth: boolean;
  usesEnvironment: boolean;
  /** Actions write AppState. */
  usesApp: boolean;
  /** Names a custom type from the generated data_types.dart. */
  usesTypes: boolean;
  /** Input widget ID → its State field, assigned in tree order before building so actions can read any input. */
  names: Map<string, string>;
  /** Animated widget ID → the State field of its EffectController, when an action plays it. */
  effects: Map<string, string>;
  /** Actions call the generated API client. */
  usesApi: boolean;
  /** Action outputs declared so far as local variables, by name. */
  outputs: Map<string, OutputType>;
  /** Item names a repeated template reads, so an unused loop variable becomes `_`. */
  itemsRead: Set<string>;
  /** Components this page or component places, by ID, for imports. */
  components: Set<string>;
  /** A Page view keeps its pages alive through the generated KeepAlivePage. */
  usesKeepAlive: boolean;
  /** Responsive visibility reads the screen size from the generated responsive.dart. */
  usesResponsive: boolean;
  /** Actions run App level action blocks from the generated action_blocks.dart. */
  usesBlocks: boolean;
  /** A dotted, dashed or dash-dotted divider uses the generated dividers.dart. */
  usesDividers: boolean;
  /** A Blur uses ImageFilter from dart:ui. */
  usesImageFilter: boolean;
  /** A Vector uses the generated vectors.dart. */
  usesVectors: boolean;
  /** A Badge uses the generated badges.dart. */
  usesBadges: boolean;
  /** A Line chart uses the generated charts.dart. */
  usesCharts: boolean;
  /** A Tab bar uses the generated tabs.dart. */
  usesTabs: boolean;
  usesHaptics: boolean;
  usesMethodChannels: boolean;
  /** A Tooltip uses the generated tooltips.dart. */
  usesTooltips: boolean;
  /** A Progress bar uses the generated progress_bars.dart. */
  usesProgress: boolean;
  /** A Count controller uses the generated count_controls.dart. */
  usesCounts: boolean;
  /** A Credit card form uses the generated credit_card_form.dart. */
  usesCreditCard: boolean;
  /** A Media display uses the generated media_display.dart. */
  usesMediaDisplay: boolean;
  /** A Lottie animation uses the generated lottie_animation.dart and the lottie package. */
  usesLottie: boolean;
  /** A Rive animation uses the generated rive_animation.dart and the rive package. */
  usesRive: boolean;
  /** A Rating bar uses the generated rating_bars.dart. */
  usesRatings: boolean;
  /** Count limits with only one bound use dart:math. */
  usesMath: boolean;
  /** A Timer uses the generated timers.dart. */
  usesTimers: boolean;
  /** A Flippable card uses the generated flip_cards.dart. */
  usesFlipCards: boolean;
  /** An Expandable uses the generated expandables.dart. */
  usesExpandables: boolean;
  /** Navigates to a navigation bar tab through NavBarShell. */
  usesNavBar: boolean;
  /** Generated files from extra-dart.ts this page or component needs, without .dart. */
  supportFiles: Set<string>;
  /** Developer-owned Dart files (lib-relative) of the custom widgets placed. */
  customFiles: Set<string>;
};
/** `repeat` marks the template child of a repeating widget, whose key must differ per item. */
/** `params` prefixes component parameter reads: `widget.` inside a State class, nothing in a StatelessWidget. */
type Context = {
  /** Items of repeating widgets that show a list of the app's own state, by item name, with the type of an item. */
  itemTypes?: Map<string, VarType>;
  document: BuilderDocument; routes: Map<string, string>; page: Page; state: PageState; repeat?: { id: string; index: string };
  params: string; componentNames: Map<string, { className: string; file: string }>;
  /** Every file from extra-dart.ts the app needs so far. */
  supportFiles: Set<string>;
  /** Where the code being generated runs, for errors that name it: the page and widget. */
  place: string;
};
const freshState = (): PageState => (themeColorReads = 0, { fields: [], disposals: [], starts: [], counters: new Map(), supportFiles: new Set(), mutates: false, listensToApp: false, listensToAuth: false, usesAuth: false, usesEnvironment: false, usesApp: false, usesTypes: false, usesApi: false, names: new Map(), effects: new Map(), outputs: new Map(), itemsRead: new Set(), components: new Set(), usesKeepAlive: false, usesResponsive: false, usesBlocks: false, usesDividers: false, usesVectors: false, usesImageFilter: false, usesBadges: false, usesCharts: false, usesTooltips: false, usesProgress: false, usesCounts: false, usesCreditCard: false, usesMediaDisplay: false, usesLottie: false, usesRive: false, usesRatings: false, usesMath: false, usesTimers: false, usesFlipCards: false, usesExpandables: false, usesNavBar: false, usesTabs: false, usesHaptics: false, usesMethodChannels: false, customFiles: new Set() });

/** State field prefixes, named by type like the reference (`_switchValue1`). */
const fieldPrefixes: Record<string, string> = {
  TextField: 'textController', Switch: 'switchValue', SwitchListTile: 'switchValue', Checkbox: 'checkboxValue', CheckboxListTile: 'checkboxValue',
  CheckboxGroup: 'checkboxGroupValues', Dropdown: 'dropdownValue', ChoiceChips: 'choiceValue', RadioButton: 'radioValue', Slider: 'sliderValue', CountController: 'countControllerValue', RatingBar: 'ratingBarValue',
  Form: 'formKey', PageView: 'pageController', Carousel: 'carouselIndex', Timer: 'timerController',
  Calendar: 'calendarValue', PinCode: 'pinCodeValue', Signature: 'signatureValue', DragTarget: 'dropValue',
};
/** The State field holding a Page view's current page index, next to its controller. */
const pageIndexField = (controller: string) => controller.replace('pageController', 'pageIndex');

function nameFields(document: BuilderDocument, page: Page, state: PageState) {
  const visit = (id: string) => {
    const widget = document.widgets[id];
    const prefix = fieldPrefixes[widget.type];
    if (prefix) {
      const count = (state.counters.get(prefix) ?? 0) + 1;
      state.counters.set(prefix, count);
      state.names.set(id, `_${prefix}${count}`);
    }
    if (played.has(id)) {
      const count = (state.counters.get('effect') ?? 0) + 1;
      state.counters.set('effect', count);
      state.effects.set(id, `_effect${count}`);
    }
    widget.children.forEach(visit);
  };
  // Widgets whose animation an action plays need a controller.
  const played = new Set<string>();
  const scan = (actions: Action[]) => eachAction(actions, (action) => { if (action.type === 'animate') played.add(action.widget); });
  for (const widget of Object.values(document.widgets)) Object.values(widget.actions ?? {}).forEach(scan);
  Object.values(page.actions ?? {}).forEach(scan);
  for (const block of page.actionBlocks ?? []) scan(block.actions);
  visit(page.rootId);
}

/** Dart expression for an input widget's current value. */
function widgetValue(context: Context, id: string): { code: string; type: VarType } {
  const field = context.state.names.get(id)!;
  switch (context.document.widgets[id].type) {
    case 'TextField': return { code: `${field}.text`, type: 'String' };
    case 'RatingBar': {
      // A display-only rating shows its bound variable or fixed rating and keeps no field.
      const widget = context.document.widgets[id];
      if (value(widget, 'interactive') !== false) return { code: field, type: 'double' };
      const ref = widget.bindings?.initialValue;
      if (!ref) return { code: number(value(widget, 'initialValue') as number), type: 'double' };
      const read = readVar(context, ref, false);
      return { code: convert(read.code, read.type, 'double'), type: 'double' };
    }
    case 'Slider': return { code: field, type: 'double' };
    case 'CountController': case 'Carousel': return { code: field, type: 'int' };
    case 'Dropdown': case 'RadioButton': case 'ChoiceChips': return { code: `(${field} ?? '')`, type: 'String' };
    case 'PageView': return { code: pageIndexField(field), type: 'int' };
    case 'Timer': return { code: `${field}.ms`, type: 'int' };
    case 'Calendar': case 'PinCode': case 'DragTarget': return { code: field, type: 'String' };
    default: return { code: field, type: 'bool' };
  }
}

const TYPES_IMPORT = "import '../data_types.dart' as data_types;";
/** The Dart name of a type; custom types carry the prefix their file is imported with, so no Flutter name clashes. */
const typeCode = (document: BuilderDocument, type: VarType, prefix = 'data_types.'): string => (isListType(type) ? `List<${typeCode(document, itemTypeOf(type), prefix)}>` : isEnumType(type) || isDataType(type) ? `${prefix}${typeLabel(document, type)}` : type);

/** A constant expression of any type, without `const`, for use inside a constant. */
function constantCode(document: BuilderDocument, value: Scalar, type: VarType, prefix = 'data_types.'): string {
  if (isEnumType(type)) return `${typeCode(document, type, prefix)}.${value}`;
  if (isListType(type)) {
    const of = itemTypeOf(type);
    return `<${typeCode(document, of, prefix)}>[${(listItems(value) ?? []).map((item) => constantCode(document, scalarOf(of, item) as Scalar, of, prefix)).join(', ')}]`;
  }
  const record = dataTypeOf(document, type);
  if (!record) return literal(value, type).replace(/^const /, '');
  return `${typeCode(document, type, prefix)}(${record.fields.map((field) => `${field.name}: ${constantCode(document, fieldValueAt(document, type, value, field.name), field.type, prefix)}`).join(', ')})`;
}

/** A fixed value of any type. */
const valueCode = (document: BuilderDocument, value: Scalar, type: VarType, prefix = 'data_types.') =>
  (isDataType(type) || isListType(type) ? `const ${constantCode(document, value, type, prefix)}` : isEnumType(type) ? constantCode(document, value, type, prefix) : literal(value, type));

/** Whether a value's generated code names Color, outside its texts, so that its file must import it. */
const namesColor = (document: BuilderDocument, value: Scalar, type: VarType) =>
  type === 'Color' || (isCustomType(type) && /\bColor\b/.test(constantCode(document, value, type).replace(/'(?:\\.|[^'\\])*'/g, '')));

/** The fields of a page's or component's State that hold its own variables. */
const stateFields = (document: BuilderDocument, variables: readonly StateVariable[] | undefined) =>
  (variables ?? []).map((variable) => `${typeCode(document, variable.type)} ${variable.name} = ${valueCode(document, variable.initial, variable.type)};`);

/** `user.copyWith(address: user.address.copyWith(city: value))`: a record value with the field at `path` replaced. */
function withField(target: string, path: string[], value: string): string {
  const [name, ...rest] = path;
  return `${target}.copyWith(${name}: ${rest.length ? withField(`${target}.${name}`, rest, value) : value})`;
}

/**
 * The app's custom types: enums, and immutable records with copyWith, equality and JSON. A missing or mistyped JSON value
 * reads as the field's default, so saved data from an earlier version of the app still loads.
 */
function dataTypesFile(document: BuilderDocument): string {
  const enums = document.enums ?? [];
  const records = document.dataTypes ?? [];
  const toJson = (code: string, type: VarType): string => (isListType(type) ? (['String', 'int', 'double', 'bool'].includes(itemTypeOf(type)) ? code : `[for (final value in ${code}) ${toJson('value', itemTypeOf(type))}]`) : isEnumType(type) ? `${code}.name` : isDataType(type) ? `${code}.toJson()` : type === 'Color' ? `${code}.toARGB32()` : code);
  const fromJson = (name: string, type: VarType) => {
    const json = `json['${name}']`;
    const fallback = valueCode(document, typeDefault(document, type), type, '');
    if (isListType(type)) {
      // An item of another type is left out; the rest of the list still loads.
      const of = itemTypeOf(type);
      const name = typeCode(document, of, '');
      if (isEnumType(of)) return `switch (${json}) { final List<Object?> items => [...items.map((item) => ${name}.values.asNameMap()[item]).nonNulls], _ => const [] }`;
      const item = isDataType(of) ? `if (item case final Map<String, Object?> value) ${name}.fromJson(value)`
        : of === 'Color' ? 'if (item case final int value) Color(value)' : of === 'double' ? 'if (item case final num value) value.toDouble()' : `if (item case final ${name} value) value`;
      return `switch (${json}) { final List<Object?> items => [for (final item in items) ${item}], _ => const [] }`;
    }
    if (isEnumType(type)) return `${typeLabel(document, type)}.values.asNameMap()[${json}] ?? ${fallback}`;
    if (isDataType(type)) return `${typeLabel(document, type)}.fromJson(switch (${json}) { final Map<String, Object?> value => value, _ => const {} })`;
    if (type === 'Color') return `switch (${json}) { final int value => Color(value), _ => ${fallback} }`;
    if (type === 'double') return `switch (${json}) { final num value => value.toDouble(), _ => ${fallback} }`;
    return `switch (${json}) { final ${type} value => value, _ => ${fallback} }`;
  };
  const colors = records.some((record) => record.fields.some((field) => field.type === 'Color' || field.type === 'list:Color'));
  const lists = records.some((record) => record.fields.some((field) => isListType(field.type)));
  return [
    ...(records.length ? ["import 'dart:convert';", ...(colors ? ["import 'dart:ui' show Color;"] : []), '', `import 'package:flutter/foundation.dart' show immutable${lists ? ', listEquals' : ''};`, ''] : []),
    `// Custom types of ${document.appName.replace(/\s+/g, ' ')}. Files that use them import this one as data_types.`,
    ...enums.flatMap((entry) => ['', `enum ${entry.name} { ${entry.values.join(', ')} }`]),
    ...records.flatMap((record) => {
      const { name, fields } = record;
      const type = (field: { type: VarType }) => typeCode(document, field.type, '');
      return [
        '', '@immutable', `class ${name} {`,
        `  const ${name}({`, ...fields.map((field) => `    this.${field.name} = ${constantCode(document, typeDefault(document, field.type), field.type, '')},`).map((line) => line.replace(/ = (?=[A-Z][A-Za-z0-9]*\()/, ' = const ').replace(/ = <.*>\[\]/, ' = const []')), '  });', '',
        `  factory ${name}.fromJson(Map<String, Object?> json) => ${name}(`, ...fields.map((field) => `    ${field.name}: ${fromJson(field.name, field.type)},`), '  );', '',
        ...fields.map((field) => `  final ${type(field)} ${field.name};`), '',
        `  ${name} copyWith({${fields.map((field) => `${type(field)}? ${field.name}`).join(', ')}}) => ${name}(`, ...fields.map((field) => `    ${field.name}: ${field.name} ?? this.${field.name},`), '  );', '',
        `  Map<String, Object?> toJson() => {${fields.map((field) => `'${field.name}': ${toJson(field.name, field.type)}`).join(', ')}};`, '',
        '  /// The record as JSON text, and back; null when the text is not a saved record.',
        '  String encode() => jsonEncode(toJson());',
        `  static ${name}? decode(Object? text) {`, '    if (text is! String) return null;', '    try {',
        `      return switch (jsonDecode(text)) { final Map<String, Object?> json => ${name}.fromJson(json), _ => null };`, '    } on FormatException {', '      return null;', '    }', '  }', '',
        '  @override', `  bool operator ==(Object other) => other is ${name}${fields.map((field) => (isListType(field.type) ? ` && listEquals(other.${field.name}, ${field.name})` : ` && other.${field.name} == ${field.name}`)).join('')};`, '',
        '  @override', `  int get hashCode => Object.hashAll([${fields.map((field) => (isListType(field.type) ? `Object.hashAll(${field.name})` : field.name)).join(', ')}]);`, '',
        '  @override', '  String toString() => encode();', '}',
      ];
    }),
    '',
  ].join('\n');
}

/** Dart expression reading a variable. */
function readVar(context: Context, ref: VarRef, listen: boolean): { code: string; type: VarType } {
  const variable = findVariable(context.document, ref, context.page)!;
  if (ref.scope === 'page') return { code: variable.name, type: variable.type };
  if (ref.scope === 'param') return { code: `${context.params}${variable.name}`, type: variable.type };
  if (ref.scope === 'auth') {
    context.state.usesAuth = true;
    if (listen) context.state.listensToAuth = true;
    return { code: `AuthSession.instance.${variable.name}`, type: variable.type };
  }
  if (ref.scope === 'env') {
    context.state.usesEnvironment = true;
    return { code: `Environment.${variable.name}`, type: variable.type };
  }
  context.state.usesApp = true;
  if (variable.constant) return { code: `AppState.${variable.name}`, type: variable.type };
  if (listen) context.state.listensToApp = true;
  return { code: `AppState.instance.${variable.name}`, type: variable.type };
}

/** Convert an expression of one variable type to what a Dart parameter expects. */
function convert(code: string, from: VarType, to: VarType): string {
  if (from === to) return code;
  if (to === 'String' && isListType(from)) return `${code}${isEnumType(itemTypeOf(from)) ? '.map((item) => item.name)' : ''}.join(', ')`;
  if (to === 'String') return isEnumType(from) ? `${code}.name` : `${code}.toString()`;
  if (to === 'double' && from === 'int') return `${code}.toDouble()`;
  return code;
}

function literal(value: Scalar, type: VarType): string {
  if (type === 'String') return dartString(String(value));
  if (type === 'Color') return dartColor(String(value));
  if (type === 'double') return number(Number(value));
  if (type === 'int') return String(Math.trunc(Number(value)));
  return String(value === true);
}

/** An input's initial value expression; `late` when it reads page state, so it runs after the State object exists. */
function initialOf(context: Context, id: string): { late: string; code: string } {
  const widget = context.document.widgets[id];
  const v = (name: string) => value(widget, name);
  const ref = widget.bindings?.initialValue;
  const bound = (type: VarType) => {
    if (!ref) return undefined;
    const variable = readVar(context, ref, false);
    return convert(variable.code, variable.type, type);
  };
  const pick = (type: VarType, fallback: string) => { const code = bound(type); return code ? { late: 'late ', code } : { late: '', code: fallback }; };
  switch (widget.type) {
    case 'TextField': return pick('String', dartString(v('initialValue') as string));
    case 'Slider': {
      const start = pick('double', number(v('initialValue') as number));
      return start.late ? { late: start.late, code: `${start.code}.clamp(${number(v('min') as number)}, ${number(v('max') as number)})` } : start;
    }
    case 'CountController': {
      const start = pick('int', integer(v('initialValue') as number));
      return start.late ? { late: start.late, code: countClamp(widget, start.code) } : start;
    }
    case 'RatingBar': {
      const start = pick('double', number(v('initialValue') as number));
      return start.late ? { late: start.late, code: `${start.code}.clamp(0.0, ${number(v('iconCount') as number)})` } : start;
    }
    case 'Calendar': case 'PinCode': return pick('String', dartString(v('initialValue') as string));
    case 'Signature': return { late: '', code: 'false' };
    case 'DragTarget': return { late: '', code: "''" };
    case 'CheckboxGroup': return { late: '', code: `<String>{${optionList(v('initialValues')).map(dartString).join(', ')}}` };
    case 'Dropdown': case 'RadioButton': case 'ChoiceChips': return { late: '', code: v('initialValue') ? dartString(v('initialValue') as string) : 'null' };
    default: return pick('bool', String(v('initialValue') === true));
  }
}

/** A fixed text, looked up by the language the app shows when it has translations. */
function translated(context: Context, widget: Widget, name: string): string {
  const text = dartString(value(widget, name) as string);
  const others = (context.document.languages ?? []).slice(1).filter((code) => widget.translations?.[name]?.[code] !== undefined);
  if (!others.length) return text;
  context.state.supportFiles.add('localization');
  return `context.tr(${text}, const {${others.map((code) => `'${code}': ${dartString(widget.translations![name][code])}`).join(', ')}})`;
}

/** A count kept between the Count controller's Minimum and Maximum, either of which may be unset. */
function countClamp(widget: Widget, code: string): string {
  const [min, max] = [value(widget, 'min'), value(widget, 'max')] as (number | null)[];
  if (min !== null && max !== null) return `(${code}).clamp(${integer(min)}, ${integer(max)})`;
  if (min !== null) return `math.max(${code}, ${integer(min)})`;
  if (max !== null) return `math.min(${code}, ${integer(max)})`;
  return code;
}

/** Assign a value to an input field, keeping a Dropdown value among its options. */
function setField(context: Context, id: string, code: string, literalEmpty: boolean): string {
  const widget = context.document.widgets[id];
  const field = context.state.names.get(id)!;
  if (widget.type === 'TextField') return `${field}.text = ${code};`;
  context.state.mutates = true;
  if (widget.type === 'Slider') code = `(${code}).clamp(${number(value(widget, 'min') as number)}, ${number(value(widget, 'max') as number)})`;
  if (widget.type === 'CountController') {
    code = countClamp(widget, code);
    if (code.startsWith('math.')) context.state.usesMath = true;
  }
  if (widget.type === 'RatingBar') code = `(${code}).clamp(0.0, ${number(value(widget, 'iconCount') as number)})`;
  if (['Dropdown', 'RadioButton', 'ChoiceChips'].includes(widget.type)) {
    if (literalEmpty) code = 'null';
    else if (widget.type === 'Dropdown') code = `const [${optionList(value(widget, 'options')).map(dartString).join(', ')}].contains(${code}) ? ${code} : null`;
  }
  return `setState(() => ${field} = ${code});`;
}

function resetField(context: Context, id: string): string {
  const widget = context.document.widgets[id];
  const field = context.state.names.get(id)!;
  const { code } = initialOf(context, id);
  if (widget.type === 'TextField') return `${field}.text = ${code};`;
  context.state.mutates = true;
  if (widget.type === 'CheckboxGroup') return `setState(() => ${field}\n  ..clear()\n  ..addAll(${code}));`;
  return `setState(() => ${field} = ${code});`;
}

/** Text validator patterns, matching the reference's Username, Email and Website presets. */
const validatorPatterns: Record<string, string> = {
  username: '^[A-Za-z0-9_.-]+$',
  email: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$',
  website: '^(https?://)?([A-Za-z0-9-]+\\.)+[A-Za-z]{2,}(/\\S*)?$',
};

/** Validation in the reference's order: required, minimum, maximum, then the text validator. An empty optional field passes. */
function validator(widget: Widget): string {
  const v = (name: string) => value(widget, name);
  // Always braced: dart format may wrap a long condition, and the recommended lints then require a block.
  const check = (test: string, result: string) => `if (${test}) {\n  return ${result};\n}`;
  const lines = ['final text = value ?? \'\';'];
  lines.push(check('text.isEmpty', v('required') === true ? dartString(v('requiredMessage') as string) : 'null'));
  if (v('minLength') !== null) lines.push(check(`text.length < ${integer(v('minLength') as number)}`, dartString(v('minLengthMessage') as string)));
  if (v('maxLength') !== null) lines.push(check(`text.length > ${integer(v('maxLength') as number)}`, dartString(v('maxLengthMessage') as string)));
  const pattern = v('validator') === 'regex' ? v('pattern') as string : v('validator') ? validatorPatterns[v('validator') as string] : undefined;
  if (pattern) lines.push(check(`!RegExp(${dartString(pattern)}).hasMatch(text)`, dartString(v('patternMessage') as string)));
  lines.push('return null;');
  return `(value) {\n${indent(lines.join('\n'), 1)}\n}`;
}

/** A field of the current list item; a missing or mistyped value reads as the type's default. */
function itemRead(context: Context, field: ItemField): string {
  context.state.itemsRead.add(field.item);
  const own = context.itemTypes?.get(field.item);
  if (own) return convert(field.path === '$' ? field.item : `${field.item}.${field.path.slice(2)}`, ownItemType(context.document, own, field.path)!, field.type);
  context.state.usesApi = true;
  const steps = parseJsonPath(field.path)!.map((step) => (typeof step === 'number' ? String(step) : dartString(step)));
  return `(${jsonRead(context.document, `jsonAt(${field.item}, const <Object>[${steps.join(', ')}])`, field.type)} ?? ${defaultCode(context, field.type)})`;
}

/** The default of a type as code; a custom type needs the types file. */
function defaultCode(context: Context, type: VarType): string {
  if (isCustomType(type)) context.state.usesTypes = true;
  return valueCode(context.document, typeDefault(context.document, type), type);
}

/** A JSON value read as a type, null when it does not fit. */
function jsonRead(document: BuilderDocument, code: string, type: VarType | 'List'): string {
  if (type !== 'List' && isEnumType(type)) return `${typeCode(document, type)}.values.asNameMap()[${code}]`;
  if (type !== 'List' && isDataType(type)) return `switch (${code}) { final Map<String, Object?> value => ${typeCode(document, type)}.fromJson(value), _ => null }`;
  return `${{ String: 'jsonString', int: 'jsonInt', double: 'jsonDouble', bool: 'jsonBool', List: 'jsonList' }[type as ApiType | 'List']}(${code})`;
}

type Readable = Exclude<ValueSource, { literal: Scalar }>;
function read(context: Context, source: Readable): { code: string; type: VarType } {
  if ('item' in source) return { code: itemRead(context, source), type: source.type };
  if ('output' in source) {
    const output = context.state.outputs.get(source.output) ?? 'bool';
    if (typeof output === 'string') return { code: source.output, type: output };
    const call = findApiCall(context.document, output.call)!;
    if (source.field === 'errorMessage' && !call.paths.some((path) => path.name === 'errorMessage')) return { code: `${source.output}.errorMessage`, type: 'String' };
    if (source.field === 'succeeded') return { code: `${source.output}.succeeded`, type: 'bool' };
    if (source.field === 'statusCode') return { code: `${source.output}.statusCode`, type: 'int' };
    if (source.field === 'body') return { code: `${source.output}.bodyText`, type: 'String' };
    const path = call.paths.find((candidate) => candidate.name === source.field)!;
    // A missing or mistyped JSON value reads as the type's default, like an unset variable.
    const type = path.type as VarType;
    return { code: `(${apiClassName(call.name)}.${path.name}(${source.output}.jsonBody) ?? ${defaultCode(context, type)})`, type };
  }
  if ('function' in source) {
    // A custom function from a developer-owned file, called with its named parameters.
    const custom = context.document.customFunctions!.find((candidate) => candidate.id === source.function)!;
    context.state.customFiles.add(custom.file);
    const args = (custom.params ?? []).filter((param) => source.args[param.name] !== undefined)
      .map((param) => `${param.name}: ${valueOf(context, source.args[param.name], param.type)}`);
    return { code: `${custom.name}(${args.join(', ')})`, type: custom.returns };
  }
  return 'variable' in source ? readVar(context, source.variable, false) : widgetValue(context, source.widget);
}

function valueOf(context: Context, source: ValueSource, type: VarType): string {
  if ('literal' in source) {
    if (isCustomType(type)) context.state.usesTypes = true;
    return valueCode(context.document, source.literal, type);
  }
  const value = read(context, source);
  return convert(value.code, value.type, type);
}

function conditionCode(context: Context, condition: Condition): string {
  const terms = condition.terms.map((term) => {
    const left = read(context, term.left as Readable);
    if (term.op === 'isEmpty' || term.op === 'isNotEmpty') return `${left.code}.${term.op}`;
    const numeric = left.type === 'int' || left.type === 'double';
    const right = numeric && 'literal' in term.right! ? String(term.right.literal) : numeric ? read(context, term.right as Readable).code : valueOf(context, term.right!, left.type);
    return `${left.code} ${term.op} ${right}`;
  });
  return terms.length === 1 ? terms[0] : terms.map((term) => `(${term})`).join(condition.combine === 'and' ? ' && ' : ' || ');
}

/** A condition read while building: app state it reads makes the page listen, so the value follows changes. */
function buildCondition(context: Context, condition: Condition): string {
  const reads = (scope: VarScope) => condition.terms.some((term) => [term.left, term.right].some((source) => source && 'variable' in source && source.variable.scope === scope));
  if (reads('app')) {
    context.state.usesApp = true;
    context.state.listensToApp = true;
  }
  if (reads('auth')) context.state.listensToAuth = true;
  return conditionCode(context, condition);
}

/** SQL errors name the page and widget that ran them. */
const placeArgument = (context: Context, call: ApiCall) => (call.operation?.sql !== undefined ? [`calledFrom: ${dartString(context.place)}`] : []);

/** Statements for an action list and whether they await (alert dialogs), so the callback must be async. */
type Statements = { lines: string[]; awaits: boolean };


function actionStatements(context: Context, actions: Action[], used = outputsRead(actions)): Statements {
  let awaits = false;
  const lines = actions.flatMap((action): string[] => {
    switch (action.type) {
      case 'navigate': {
        // Values travel as route arguments; the page reads them back with its own types.
        const target = context.document.pages.find((page) => page.id === action.page)!;
        const values = (target.params ?? []).filter((param) => action.args?.[param.name]).map((param) => `${dartString(param.name)}: ${valueOf(context, action.args![param.name], param.type)}`);
        const route = dartString(context.routes.get(action.page)!);
        // A navigation bar tab is switched to inside the shell; outside it, the shell replaces the stack on that tab.
        if (target.navBar && hasNavBarShell(context.document)) {
          context.state.usesNavBar = true;
          return [`if (!NavBarShell.go(context, ${route})) {`, `  Navigator.of(context).pushNamedAndRemoveUntil(${route}, (route) => false);`, '}'];
        }
        const passed = values.length ? `, arguments: <String, Object?>{${values.join(', ')}}` : '';
        // Without back navigation the target becomes the only route, so Back cannot return to where the user was.
        if (action.allowBack === false) return [`Navigator.of(context).pushNamedAndRemoveUntil(${route}, (route) => false${passed});`];
        return [`Navigator.of(context).pushNamed(${route}${passed});`];
      }
      case 'generateCurrentPageLink': {
        const route = dartString(context.routes.get(context.page.id) ?? '');
        const params = (context.page.params ?? []).map((param) => {
          const value = `${context.params}${param.name}`;
          return `${dartString(param.name)}: ${value}.toString()`;
        });
        const link = `Uri.base.resolve(${route}).replace(queryParameters: <String, String>{${params.join(', ')}}).toString()`;
        context.state.outputs.set(action.output, 'String');
        return [used.has(action.output) ? `final ${action.output} = ${link};` : `${link};`];
      }
      case 'methodChannel': {
        // MethodChannel is asynchronous; a missing plugin (including Flutter web) becomes a visible, non-throwing status.
        awaits = true;
        context.state.usesMethodChannels = true;
        const invoke = `(const MethodChannel(${dartString(action.channel)})).invokeMethod<Object?>(${dartString(action.method)})`;
        if (!used.has(action.output)) return [`try {`, `  await ${invoke};`, '} on MissingPluginException {', '  // This target has no native plugin handler.', '} on PlatformException {', '  // The native handler reported an error.', '}'];
        return [
          `String ${action.output};`,
          'try {',
          `  ${action.output} = (await ${invoke})?.toString() ?? '';`,
          '} on MissingPluginException {',
          `  ${action.output} = 'Unsupported on this target';`,
          '} on PlatformException catch (error) {',
          `  ${action.output} = 'Native method failed: \${error.code}';`,
          '}',
        ];
      }
      case 'back': return ['Navigator.of(context).maybePop();'];
      // Page parts build in a Builder, so this context is below the page's Scaffold; inside a component it is below the placing page's.
      case 'openDrawer': return ['Scaffold.maybeOf(context)?.openDrawer();'];
      case 'openEndDrawer': return ['Scaffold.maybeOf(context)?.openEndDrawer();'];
      case 'closeDrawers': return ['Scaffold.maybeOf(context)?.closeDrawer();', 'Scaffold.maybeOf(context)?.closeEndDrawer();'];
      case 'snackBar': return [`ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(${valueOf(context, action.message, 'String')})));`];
      case 'alertDialog': {
        awaits = true;
        const noTitle = 'literal' in action.title && action.title.literal === '';
        const dialog = 'AlertDialog' + args([
          !noTitle && `title: Text(${valueOf(context, action.title, 'String')})`,
          `content: Text(${valueOf(context, action.message, 'String')})`,
          `actions: [TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text(${dartString(action.dismiss)}))]`,
        ]);
        // The rest of the list runs after the dialog closes, and only while the page is still mounted.
        return [`await showDialog<void>(\n  context: context,\n  builder: (dialogContext) => ${indent(dialog, 1).trimStart()},\n);`, 'if (!context.mounted) return;'];
      }
      case 'confirmDialog': {
        awaits = true;
        const noTitle = 'literal' in action.title && action.title.literal === '';
        const button = (label: string, result: boolean) => `TextButton(onPressed: () => Navigator.of(dialogContext).pop(${result}), child: const Text(${dartString(label)}))`;
        const dialog = 'AlertDialog' + args([
          !noTitle && `title: Text(${valueOf(context, action.title, 'String')})`,
          `content: Text(${valueOf(context, action.message, 'String')})`,
          `actions: ${items([button(action.cancel, false), button(action.confirm, true)])}`,
        ]);
        const call = `await showDialog<bool>(\n  context: context,\n  builder: (dialogContext) => ${indent(dialog, 1).trimStart()},\n)`;
        context.state.outputs.set(action.output, 'bool');
        // Dismissing the dialog without a choice counts as cancel; an unread result is not stored.
        return [used.has(action.output) ? `final ${action.output} = ${call} ?? false;` : `${call};`, 'if (!context.mounted) return;'];
      }
      case 'condition': {
        const then = actionStatements(context, action.then, used);
        const otherwise = actionStatements(context, action.else, used);
        awaits ||= then.awaits || otherwise.awaits;
        if (!then.lines.length && !otherwise.lines.length) return [];
        const test = conditionCode(context, action.condition);
        const block = (lines: string[]) => `{\n${indent(lines.join('\n'), 1)}\n}`;
        if (!then.lines.length) return [`if (!(${test})) ${block(otherwise.lines)}`];
        return [`if (${test}) ${block(then.lines)}${otherwise.lines.length ? ` else ${block(otherwise.lines)}` : ''}`];
      }
      case 'validateForm': return [`if (!(${context.state.names.get(action.form)}.currentState?.validate() ?? false)) {\n  return;\n}`];
      case 'setFormField': {
        const type = widgetValueTypes[context.document.widgets[action.widget].type] ?? 'bool';
        return [setField(context, action.widget, valueOf(context, action.value, type), 'literal' in action.value && action.value.literal === '')];
      }
      case 'resetFormField': return [resetField(context, action.widget)];
      case 'setLanguage':
        awaits = true;
        context.state.supportFiles.add('localization');
        return [`await AppLocale.use(${dartString(action.language)});`];
      case 'haptic':
        context.state.usesHaptics = true;
        return [`HapticFeedback.${{ light: 'lightImpact', medium: 'mediumImpact', heavy: 'heavyImpact', selection: 'selectionClick', vibrate: 'vibrate' }[action.style]}();`];
      case 'pickDate': {
        awaits = true;
        context.state.supportFiles.add('pickers');
        context.state.outputs.set(action.output, 'String');
        const invoke = `await ${action.pick === 'date' ? 'pickDate' : 'pickTime'}(context, ${valueOf(context, action.initial, 'String')})`;
        return [used.has(action.output) ? `final ${action.output} = ${invoke};` : `${invoke};`, 'if (!context.mounted) return;'];
      }
      case 'loop': {
        const outer = context.state.itemsRead;
        context.state.itemsRead = new Set();
        const outputs = context.state.outputs;
        if (action.index) context.state.outputs = new Map([...outputs, [action.index, 'int']]);
        const body = actionStatements(context, action.actions, used);
        context.state.outputs = outputs;
        const reads = context.state.itemsRead.has(action.item);
        context.state.itemsRead.forEach((item) => outer.add(item));
        context.state.itemsRead = outer;
        if (!body.lines.length) return [];
        awaits ||= body.awaits;
        const output = context.state.outputs.get(action.list.output) as { call: string };
        const list = `${apiClassName(findApiCall(context.document, output.call)!.name)}.${action.list.field}(${action.list.output}.jsonBody)`;
        const counted = action.index !== undefined && outputsRead(action.actions).has(action.index);
        return [`for (final ${counted ? `(${action.index}, ${reads ? action.item : '_'})` : reads ? action.item : '_'} in ${counted ? `(${list} ?? const <Object?>[]).indexed` : `${list} ?? const <Object?>[]`}) {\n${indent(body.lines.join('\n'), 1)}\n}`];
      }
      case 'parallel': {
        const branches = action.branches.map((branch) => actionStatements(context, branch, used)).filter((branch) => branch.lines.length);
        if (!branches.length) return [];
        awaits = true;
        const run = branches.map((branch) => `() async {\n${indent(branch.lines.join('\n'), 1)}\n}()`);
        return [`await Future.wait<void>(${items(run)});`, 'if (!context.mounted) return;'];
      }
      case 'animate': return [`${context.state.effects.get(action.widget)!}.${action.operation}();`];
      case 'controlTimer': return [`${context.state.names.get(action.widget)!}.${action.operation}();`];
      case 'controlPageView': {
        // Animated like a swipe; skipped while the Page view is not built (hidden by Visible when).
        awaits = true;
        const controller = context.state.names.get(action.widget)!;
        // Pages from a list are known only once loaded: the last page is the end of the scroll extent.
        const view = context.document.widgets[action.widget];
        const last = view.query
          ? `(${controller}.position.maxScrollExtent / ${controller}.position.viewportDimension).round()`
          : String(Math.max(0, view.children.length - 1));
        const motion = 'duration: const Duration(milliseconds: 300), curve: Curves.ease';
        const move = action.operation === 'next' ? `nextPage(${motion})` : action.operation === 'previous' ? `previousPage(${motion})`
          : `animateToPage(${action.operation === 'first' ? '0' : action.operation === 'last' ? String(last) : `(${valueOf(context, action.index!, 'int')}).clamp(0, ${last})`}, ${motion})`;
        return [`if (${controller}.hasClients) {
  await ${controller}.${move};
  if (!context.mounted) return;
}`];
      }
      case 'apiCall': {
        awaits = true;
        context.state.usesApi = true;
        const call = findApiCall(context.document, action.call)!;
        const values = call.variables.filter((variable) => action.args[variable.name]).map((variable) => `${variable.name}: ${valueOf(context, action.args[variable.name], variable.type)}`);
        const invoke = `await ${apiClassName(call.name)}.call(${[...values, ...placeArgument(context, call)].join(', ')})`;
        context.state.outputs.set(action.output, { call: call.id });
        return [used.has(action.output) ? `final ${action.output} = ${invoke};` : `${invoke};`, 'if (!context.mounted) return;'];
      }
      case 'callback': {
        awaits = true;
        const callback = context.document.components?.find((candidate) => candidate.id === context.page.id)?.callbacks?.find((candidate) => candidate.name === action.name);
        const values = (callback?.params ?? []).map((param) => (action.args[param.name] ? valueOf(context, action.args[param.name], param.type) : defaultCode(context, param.type)));
        // The instance may not handle the callback, so the call is null-aware; the rest waits for its actions.
        return [`await ${context.params}${action.name}?.call(${values.join(', ')});`, 'if (!context.mounted) return;'];
      }
      case 'actionBlock': {
        awaits = true;
        const { block, app } = findBlock(context.document, context.page, action.block)!;
        if (app) context.state.usesBlocks = true;
        const values = (block.params ?? []).filter((param) => action.args[param.name]).map((param) => `${param.name}: ${valueOf(context, action.args[param.name], param.type)}`);
        const invoke = `await ${blockFunction(block, app)}(${['context', ...values].join(', ')})`;
        const type = block.returns?.type;
        if (action.output && type) context.state.outputs.set(action.output, type);
        // A block stopped early (its page closed, or a form failed validation) returns null: the output reads as the type's default.
        return [action.output && type && used.has(action.output) ? `final ${action.output} = ${invoke} ?? ${literal(defaultValue(type), type)};` : `${invoke};`, 'if (!context.mounted) return;'];
      }
      case 'customAction': {
        // Developer code: awaited like an action block; a returned value becomes the output.
        awaits = true;
        const custom = context.document.customActions!.find((entry) => entry.id === action.action)!;
        context.state.customFiles.add(custom.file);
        const values = (custom.params ?? []).filter((param) => action.args[param.name]).map((param) => `${param.name}: ${valueOf(context, action.args[param.name], param.type)}`);
        const invoke = `await ${custom.name}(${['context', ...values].join(', ')})`;
        if (action.output && custom.returns) context.state.outputs.set(action.output, custom.returns);
        return [action.output && custom.returns && used.has(action.output) ? `final ${action.output} = ${invoke};` : `${invoke};`, 'if (!context.mounted) return;'];
      }
      case 'updateState': {
        const target = readVar(context, action.target, false);
        const list = isListType(target.type) && ['addItem', 'removeItem', 'clear'].includes(action.operation);
        const step = list ? (action.value ? valueOf(context, action.value, itemTypeOf(target.type)) : '') : action.value ? valueOf(context, action.value, target.type) : target.type === 'double' ? '1.0' : '1';
        const next = action.operation === 'addItem' ? `[...${target.code}, ${step.replace(/^const /, '')}]`
          : action.operation === 'removeItem' ? `[for (final entry in ${target.code}) if (entry != ${step}) entry]`
          : action.operation === 'clear' ? 'const []'
          : action.operation === 'toggle' ? `!${target.code}`
          : action.operation === 'increment' ? `${target.code} + ${step}`
            : action.operation === 'decrement' ? `${target.code} - ${step}`
              : valueOf(context, action.value!, target.type);
        // A field of a record is changed by replacing the record with a copy.
        const whole = action.target.field ? readVar(context, { scope: action.target.scope, name: action.target.name }, false).code : target.code;
        const assigned = action.target.field ? withField(whole, action.target.field.split('.'), next) : next;
        if (action.target.scope === 'app') return [`${whole} = ${assigned};`];
        context.state.mutates = true;
        return [`setState(() => ${whole} = ${assigned});`];
      }
    }
  });
  return { lines, awaits };
}

/** The Dart function an action block becomes: a static of ActionBlocks at App level, a State method at Page and Component level. */
const blockFunction = (block: ActionBlock, app: boolean) => (app ? `ActionBlocks.${block.name}` : `_${block.name}Block`);

/**
 * An action block as an async function taking the caller's BuildContext and its parameters, each with its default.
 * A block that returns a value returns null when it stops early, so its caller can fall back to the default.
 */
function blockCode(context: Context, block: ActionBlock, app: boolean): string {
  const outer = context.state.outputs;
  context.state.outputs = new Map([...outer, ...(block.params ?? []).map((param) => [param.name, param.type] as const)]);
  const tail: Action[] = block.returns ? [{ type: 'snackBar', message: block.returns.value }] : [];
  const used = outputsRead([...block.actions, ...tail]);
  const body = actionStatements(context, block.actions, used);
  const result = block.returns && valueOf(context, block.returns.value, block.returns.type);
  context.state.outputs = outer;
  const stop = block.returns ? 'return null;' : 'return;';
  const lines = body.lines.join('\n').replace(/^(\s*)return;$/gm, `$1${stop}`).replace(/if \(!context\.mounted\) return;$/gm, `if (!context.mounted) ${stop}`);
  const params = (block.params ?? []).map((param) => `${param.type} ${param.name} = ${literal(param.initial, param.type)}`);
  const signature = `${app ? 'static ' : ''}Future<${block.returns ? `${block.returns.type}?` : 'void'}> ${app ? block.name : `_${block.name}Block`}(BuildContext context${params.length ? `, {${params.join(', ')}}` : ''}) async {`;
  return [
    `/// Action block ${block.name}${block.returns ? `, returning a ${block.returns.type}` : ''}.`,
    signature,
    ...(lines ? [indent(lines, 1)] : []),
    ...(result ? [`  return ${result};`] : []),
    '}',
  ].join('\n');
}

/** Page and Component level blocks become methods of the State class, so they can use its variables and inputs. */
function addBlockMethods(context: Context, blocks: readonly ActionBlock[] = []) {
  for (const block of blocks) context.state.fields.push(blockCode(context, block, false).split('\n').join('\n  '));
}

/** The app has a navigation bar shell when two or more pages are tabs. */
export const hasNavBarShell = (document: BuilderDocument): boolean => navBarPages(document).length >= 2;

/**
 * The navigation bar shell: every tab page is built once in an IndexedStack, so a tab keeps its scroll position, inputs and state
 * while another tab shows, and switching tabs is not a route push (Back does not walk through earlier tabs).
 */
function navBarFile(document: BuilderDocument, names: Map<string, { className: string; file: string }>): string {
  const tabs = navBarPages(document);
  const material = (document.navBarStyle ?? 'material') === 'material';
  const classOf = (page: Page) => names.get(page.id)!.className;
  const children = tabs.map((page) => gated(document, names, page, `const ${classOf(page)}()`).slice('const '.length)).join(', ');
  const guarded = tabs.some((page) => page.requiresSignIn);
  const signIn = guarded ? document.pages.find((page) => page.id === document.backend?.signInPage) : undefined;
  const body = `IndexedStack(index: _index, children: const [${children}])`;
  const destinations = tabs.map((page) => `          NavigationDestination(icon: const Icon(Icons.${page.navBar!.icon}), label: ${dartString(page.navBar!.label)}),`);
  return [
    "import 'package:flutter/material.dart';",
    '',
    ...(guarded ? ["import 'auth_session.dart';"] : []),
    ...[...tabs, ...(signIn && !tabs.includes(signIn) ? [signIn] : [])].map((page) => `import 'pages/${names.get(page.id)!.file}';`).sort(),
    '',
    '/// The navigation bar tabs, in bar order.',
    'class NavBarShell extends StatefulWidget {',
    '  const NavBarShell({super.key, required this.initialRoute});',
    '',
    '  /// The route of the tab shown first.',
    '  final String initialRoute;',
    '',
    `  static const routes = <String>[${tabs.map((page) => `${classOf(page)}.routeName`).join(', ')}];`,
    '',
    '  static _NavBarShellState? _active;',
    '',
    '  /// Switches to the tab for [route] and closes the pages opened above the shell.',
    '  /// Returns false when [route] is not a tab or no shell is showing, so the caller can open the shell instead.',
    '  static bool go(BuildContext context, String route) {',
    '    final index = routes.indexOf(route);',
    '    final shell = _active;',
    '    if (index < 0 || shell == null || !shell.mounted) return false;',
    '    shell._select(index);',
    '    Navigator.of(context).popUntil((open) => routes.contains(open.settings.name) || open.isFirst);',
    '    return true;',
    '  }',
    '',
    '  @override',
    '  State<NavBarShell> createState() => _NavBarShellState();',
    '}',
    '',
    'class _NavBarShellState extends State<NavBarShell> {',
    '  late int _index = NavBarShell.routes.indexOf(widget.initialRoute).clamp(0, NavBarShell.routes.length - 1);',
    '',
    '  @override',
    '  void initState() {',
    '    super.initState();',
    '    NavBarShell._active = this;',
    '  }',
    '',
    '  @override',
    '  void dispose() {',
    '    if (identical(NavBarShell._active, this)) NavBarShell._active = null;',
    '    super.dispose();',
    '  }',
    '',
    '  void _select(int index) {',
    '    if (index != _index) setState(() => _index = index);',
    '  }',
    '',
    '  @override',
    '  Widget build(BuildContext context) {',
    ...(material ? [
      '    return Scaffold(',
      `      body: ${body},`,
      '      bottomNavigationBar: NavigationBar(',
      '        selectedIndex: _index,',
      '        onDestinationSelected: _select,',
      '        destinations: [',
      ...destinations,
      '        ],',
      '      ),',
      '    );',
    ] : [
      '    // Each tab page draws its own bar; its items navigate to the tabs.',
      `    return ${body};`,
    ]),
    '  }',
    '}',
    '',
  ].join('\n');
}

/** App level action blocks, as static functions any page or component can run. */
function actionBlocksFile(context: Context): string {
  context.page = appLevel();
  context.state = freshState();
  context.params = '';
  const functions = (context.document.actionBlocks ?? []).map((block) => {
    context.place = `App action block ${block.name}`;
    return indent(blockCode(context, block, true), 1);
  });
  const { usesApi, usesApp, usesAuth, usesNavBar, usesHaptics, customFiles } = context.state;
  context.state.supportFiles.forEach((file) => context.supportFiles.add(file));
  const own = [...[...context.state.supportFiles].map((file) => `import '${file}.dart';`).sort(), ...(usesApi ? ["import 'api_calls.dart';"] : []), ...(usesApp ? ["import 'app_state.dart';"] : []), ...(usesAuth ? ["import 'auth_session.dart';"] : []), ...(context.state.usesEnvironment ? ["import 'environment.dart';"] : []), ...(context.state.usesTypes ? ["import 'data_types.dart' as data_types;"] : []), ...(usesNavBar ? ["import 'nav_bar.dart';"] : []),
    ...[...customFiles].map((file) => `import '../${file}';`).sort()];
  return [
    "import 'package:flutter/material.dart';",
    ...(usesHaptics ? ["import 'package:flutter/services.dart';"] : []),
    '',
    ...(own.length ? [...own, ''] : []),
    '/// App level action blocks, which any page or component can run.',
    'abstract final class ActionBlocks {',
    functions.join('\n\n'),
    '}',
    '',
  ].join('\n');
}

/** A callback that runs input state updates first, then the actions. */
function callback(statements: Statements, params = '', first: string[] = []): string {
  const lines = [...first, ...statements.lines];
  const head = `(${params})${statements.awaits ? ' async' : ''}`;
  if (!lines.length) return `${head} {}`;
  if (!statements.lines.length && first.length === 1) return `${head} => ${first[0].replace(/;$/, '')}`;
  return `${head} {\n${indent(lines.join('\n'), 1)}\n}`;
}

function stateField(context: Context, id: string, declare: (name: string) => string, dispose = false): string {
  const name = context.state.names.get(id)!;
  context.state.fields.push(declare(name));
  if (dispose) context.state.disposals.push(`${name}.dispose();`);
  return name;
}

const items = (values: string[]) => `[${values.length ? `\n${indent(values.map((entry) => entry + ',').join('\n'), 1)}\n` : ''}]`;

function value(widget: Widget, name: string): PropValue {
  const def = widgetDef(widget.type)!;
  const prop = def.props.find((entry) => entry.name === name)!;
  const props = { ...Object.fromEntries(def.props.map((entry) => [entry.name, entry.default])), ...widget.props };
  return propActive(prop, props, widget.conditional) ? props[name] : prop.default;
}

function child(context: Context, widget: Widget, fallback = false): string | undefined {
  const [id] = widget.children;
  if (id) return `child: ${build(context, id)}`;
  return fallback ? 'child: const SizedBox.shrink()' : undefined;
}

function list(context: Context, widget: Widget, gap?: string): string {
  if (widget.query) return repeated(context, widget, gap);
  const children = widget.children.map((childId) => build(context, childId) + ',').join('\n');
  return `children: [${children ? `\n${indent(children, 1)}\n` : ''}]`;
}

/** The template child once per item of the list a FutureBuilder loaded, with an optional gap between items. */
function repeated(context: Context, widget: Widget, gap?: string, wrap = (code: string) => code): string {
  const { item } = widget.query!;
  const [templateId] = widget.children;
  const outer = context.repeat;
  context.repeat = { id: templateId, index: `${item}Index` };
  context.state.itemsRead.delete(item);
  const template = wrap(build(context, templateId));
  context.repeat = outer;
  const variable = context.state.itemsRead.has(item) ? item : '_';
  const entry = gap ? `...[\n  if (${item}Index > 0) const ${gap},\n  ${indent(template, 1).trimStart()},\n]` : template;
  return `children: [\n  for (final (${item}Index, ${variable}) in ${item}List.indexed)\n    ${indent(entry, 2).trimStart()},\n]`;
}

/**
 * Infinite scroll: the State keeps the items loaded so far and loads the next page when the item after the last one
 * builds (its progress indicator), passing the reference's paging values. An empty page ends the list; a failed one
 * shows Retry. Returns the builder arguments for `ListView.builder`, `GridView.builder` and `PageView.builder`.
 */
function paged(context: Context, widget: Widget, wrap = (code: string) => code): { items: string; itemCount: string; itemBuilder: string; refresh?: string } {
  const query = widget.query!;
  const call = findApiCall(context.document, query.call)!;
  const n = (context.state.counters.get('paged') ?? 0) + 1;
  context.state.counters.set('paged', n);
  const [items, pages, last, loading, done, failed, load] = ['Items', 'Pages', 'Last', 'Loading', 'Done', 'Failed', ''].map((name) => (name ? `_paged${name}${n}` : `_loadPage${n}`));
  context.state.usesApi = true;
  context.state.mutates = true;
  const className = apiClassName(call.name);
  // The page counter and the last response are kept only when a paging value reads them.
  const sources = Object.values(query.paging ?? {});
  const [countsPages, keepsLast] = [sources.includes('nextPageIndex'), sources.some((source) => typeof source === 'object')];
  // The first page (a refresh) starts the paging values over: page 0, no items, no last response.
  const valuesFor = (first: boolean) => call.variables.flatMap((variable) => {
    const source = query.paging?.[variable.name];
    if (source === 'nextPageIndex') return [`${variable.name}: ${convert(first ? '0' : pages, 'int', variable.type)}`];
    if (source === 'loadedItems') return [`${variable.name}: ${convert(first ? '0' : `${items}.length`, 'int', variable.type)}`];
    if (source) {
      const path = call.paths.find((candidate) => candidate.name === source.lastResponse)!;
      const fallback = defaultCode(context, path.type as VarType);
      return [`${variable.name}: ${convert(first ? fallback : `(${className}.${path.name}(${last}?.jsonBody) ?? ${fallback})`, path.type as VarType, variable.type)}`];
    }
    return query.args[variable.name] ? [`${variable.name}: ${valueOf(context, query.args[variable.name], variable.type)}`] : [];
  });
  const values = valuesFor(false);
  const generation = `_pagedGeneration${n}`;
  const method = [
    `Future<void> ${load}() async {`,
    `  if (${loading} || ${done}) return;`,
    `  ${loading} = true;`,
    ...(query.refresh ? [`  final generation = ${generation};`] : []),
    `  final response = await ${className}.call(${values.join(', ')});`,
    // A refresh started meanwhile owns the list now; this older page is dropped.
    query.refresh ? `  if (!mounted || generation != ${generation}) return;` : '  if (!mounted) return;',
    `  final page = ${className}.${query.path}(response.jsonBody) ?? const <Object?>[];`,
    '  setState(() {',
    `    ${loading} = false;`,
    `    ${failed} = !response.succeeded;`,
    '    if (response.succeeded) {',
    ...(keepsLast ? [`      ${last} = response;`] : []),
    ...(countsPages ? [`      ${pages}++;`] : []),
    `      ${items}.addAll(page);`,
    `      ${done} = page.isEmpty;`,
    '    }',
    '  });',
    '}',
  ].join('\n  ');
  context.state.fields.push(`final ${items} = <Object?>[];`, ...(countsPages ? [`int ${pages} = 0;`] : []), ...(keepsLast ? [`ApiCallResponse? ${last};`] : []), `bool ${loading} = false;`, `bool ${done} = false;`, `bool ${failed} = false;`, method);
  let refresh: string | undefined;
  if (query.refresh) {
    refresh = `_refreshPage${n}`;
    context.state.fields.push(`int ${generation} = 0;`, [
      `Future<void> ${refresh}() async {`,
      `  final generation = ++${generation};`,
      `  final response = await ${className}.call(${valuesFor(true).join(', ')});`,
      `  if (!mounted || generation != ${generation}) return;`,
      '  if (!response.succeeded) {',
      "    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not refresh')));",
      '    return;',
      '  }',
      `  final page = ${className}.${query.path}(response.jsonBody) ?? const <Object?>[];`,
      '  setState(() {',
      `    ${items}`,
      '      ..clear()',
      '      ..addAll(page);',
      ...(keepsLast ? [`    ${last} = response;`] : []),
      ...(countsPages ? [`    ${pages} = 1;`] : []),
      `    ${loading} = false;`,
      `    ${failed} = false;`,
      `    ${done} = page.isEmpty;`,
      '  });',
      '}',
    ].join('\n  '));
  }
  const { item } = query;
  const [templateId] = widget.children;
  const outer = context.repeat;
  context.repeat = { id: templateId, index: `${item}Index` };
  context.state.itemsRead.delete(item);
  const template = wrap(build(context, templateId));
  context.repeat = outer;
  const reads = context.state.itemsRead.has(item);
  const tail = `${failed}\n    ? Center(child: TextButton(onPressed: () => setState(() => ${failed} = false), child: const Text('Retry')))\n    : Builder(\n        builder: (context) {\n          ${load}();\n          return const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()));\n        },\n      )`;
  const itemBuilder = `(context, ${item}Index) {\n${indent([
    `if (${item}Index >= ${items}.length) {\n  return ${tail};\n}`,
    ...(reads ? [`final ${item} = ${items}[${item}Index];`] : []),
    `return ${template};`,
  ].join('\n'), 1)}\n}`;
  return { items, itemCount: `${items}.length + (${done} ? 0 : 1)`, itemBuilder, refresh };
}

/** Load the API list when the widget first builds, cache it in the page State, and show progress until it arrives. */
function withQuery(context: Context, widget: Widget, code: string): string {
  const query = widget.query!;
  if (query.list) {
    const { code: list } = readVar(context, query.list, true);
    return 'Builder' + args([`builder: (context) {\n${indent([`final ${query.item}List = ${list};`, `return ${code};`].join('\n'), 1)}\n}`]);
  }
  const call = findApiCall(context.document, query.call)!;
  const count = (context.state.counters.get('apiQuery') ?? 0) + 1;
  context.state.counters.set('apiQuery', count);
  const field = `_apiQuery${count}`;
  context.state.fields.push(`Future<ApiCallResponse>? ${field};`);
  context.state.usesApi = true;
  const values = call.variables.filter((variable) => query.args[variable.name]).map((variable) => `${variable.name}: ${valueOf(context, query.args[variable.name], variable.type)}`);
  const invoke = `${apiClassName(call.name)}.call(${[...values, ...placeArgument(context, call)].join(', ')})`;
  const loader = 'FutureBuilder<ApiCallResponse>' + args([
    `future: ${field} ??= ${invoke}`,
    `builder: (context, snapshot) {\n${indent([
      'final response = snapshot.data;',
      'if (response == null) {',
      '  return const Center(child: CircularProgressIndicator());',
      '}',
      // A failed request or a missing list shows no items.
      `final ${query.item}List = ${apiClassName(call.name)}.${query.path}(response.jsonBody) ?? const <Object?>[];`,
      `return ${code};`,
    ].join('\n'), 1)}\n}`,
  ]);
  if (!query.refresh) return loader;
  // Pull to refresh shows the new response only if it succeeds; a failure keeps the items and says so.
  const refresh = [
    'final next = ' + invoke + ';',
    'final response = await next;',
    'if (!context.mounted) return;',
    'if (!response.succeeded) {',
    "  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not refresh')));",
    '  return;',
    '}',
    // A block body: an arrow would return the Future, which setState refuses.
    `setState(() {\n  ${field} = next;\n});`,
  ];
  return 'RefreshIndicator' + args([`onRefresh: () async {\n${indent(refresh.join('\n'), 1)}\n}`, `child: ${loader}`]);
}

function build(context: Context, id: string): string {
  const widget = context.document.widgets[id];
  const own = [widget.props.label, widget.props.title, widget.props.text].find((entry) => typeof entry === 'string' && entry.trim());
  const outer = context.place;
  // Children set their own place and put this one back.
  context.place = `${context.page.name}, ${widget.name ?? `${widgetDef(widget.type)?.label ?? widget.type}${own ? ` ${String(own).slice(0, 40)}` : ''}`}`;
  try { return buildAt(context, id, widget); } finally { context.place = outer; }
}
function buildAt(context: Context, id: string, widget: Widget): string {
  const around = context.itemTypes;
  if (widget.query?.list) {
    const type = findVariable(context.document, widget.query.list, context.page)!.type;
    context.itemTypes = new Map(around).set(widget.query.item, itemTypeOf(type));
  } else if (widget.query && around?.has(widget.query.item)) (context.itemTypes = new Map(around)).delete(widget.query.item);
  let code = buildWidget(context, id);
  context.itemTypes = around;
  if (widget.query && !widget.query.infinite) code = withQuery(context, widget, code);
  if (widget.opacity !== undefined) code = 'Opacity' + args([`opacity: ${number(widget.opacity)}`, `child: ${code}`]);
  const tapsWhole = (tappableTypes as readonly string[]).includes(widget.type)
    || (widget.type === 'ComponentInstance' && instanceTap(componentOf(context.document, widget) ?? {}));
  const gestures = tapsWhole ? gestureTriggers.filter((trigger) => widget.actions?.[trigger]?.length) : [];
  if (widget.semantics) {
    const { label, hint, header, exclude } = widget.semantics;
    code = exclude && !label && !hint && !header ? `ExcludeSemantics${args([`child: ${code}`])}` : 'Semantics' + args([
      // Inside a tap target the label joins the button; elsewhere it is one node of its own.
      !gestures.length && 'container: true',
      header && 'header: true',
      label && `label: ${dartString(label)}`,
      hint && `hint: ${dartString(hint)}`,
      exclude && 'excludeSemantics: true',
      `child: ${code}`,
    ]);
  }
  // Gestures on a layout or display widget: the whole widget is the target, announced as a button when it can be tapped.
  if (gestures.length) {
    code = 'GestureDetector' + args(['behavior: HitTestBehavior.opaque', ...gestures.map((trigger) => `${trigger}: ${callback(actionStatements(context, widget.actions![trigger]))}`), `child: ${code}`]);
    if (gestures.includes('onTap')) code = 'Semantics' + args(['button: true', `child: ${code}`]);
  }
  if (widget.animation) {
    const { effect, trigger, duration, delay, curve, repeat } = widget.animation;
    context.state.supportFiles.add('animations');
    const controller = context.state.effects.get(id);
    if (controller) context.state.fields.push(`final ${controller} = EffectController();`);
    code = 'AnimatedEffect' + args([
      `effect: Effect.${effect}`,
      controller && `controller: ${controller}`,
      trigger === 'action' && 'onLoad: false',
      duration !== 600 && `duration: const Duration(milliseconds: ${duration})`,
      delay > 0 && `delay: const Duration(milliseconds: ${delay})`,
      curve !== 'easeInOut' && `curve: Curves.${curve}`,
      repeat && 'repeat: true',
      `child: ${code}`,
    ]);
  }
  if (widget.heroTag !== undefined) code = 'Hero' + args([`tag: ${dartString(widget.heroTag)}`, `child: ${code}`]);
  const conditions: string[] = [];
  if (widget.visibleWhen) conditions.push(readVar(context, widget.visibleWhen, true).code);
  if (widget.hiddenOn?.length) {
    // Responsive visibility: hidden at the listed screen sizes, evaluated from the current width.
    context.state.usesResponsive = true;
    conditions.push(`!const {${widget.hiddenOn.map((size) => `ScreenSize.${size}`).join(', ')}}.contains(screenSizeOf(context))`);
  }
  if (!conditions.length) return code;
  return 'Visibility' + args([`visible: ${conditions.join(' && ')}`, `child: ${code}`]);
}

function responsiveFile(document: BuilderDocument): string {
  const { small, medium, large } = breakpointsOf(document);
  return [
    "import 'package:flutter/widgets.dart';",
    '',
    '/// Screen sizes from the Builder theme breakpoints, narrowest first.',
    'enum ScreenSize { mobile, tablet, tabletLandscape, desktop }',
    '',
    `const double kBreakpointSmall = ${number(small)};`,
    `const double kBreakpointMedium = ${number(medium)};`,
    `const double kBreakpointLarge = ${number(large)};`,
    '',
    '/// The screen size for the current width: Mobile below small, Tablet below medium, Tablet landscape below large.',
    'ScreenSize screenSizeOf(BuildContext context) {',
    '  final width = MediaQuery.sizeOf(context).width;',
    '  if (width < kBreakpointSmall) return ScreenSize.mobile;',
    '  if (width < kBreakpointMedium) return ScreenSize.tablet;',
    '  if (width < kBreakpointLarge) return ScreenSize.tabletLandscape;',
    '  return ScreenSize.desktop;',
    '}',
    '',
    '/// A responsive value: the Mobile value, or the value for a wider screen size, falling back to the next narrower one.',
    'double responsiveValue(BuildContext context, double mobile, {double? tablet, double? tabletLandscape, double? desktop}) {',
    '  return switch (screenSizeOf(context)) {',
    '    ScreenSize.mobile => mobile,',
    '    ScreenSize.tablet => tablet ?? mobile,',
    '    ScreenSize.tabletLandscape => tabletLandscape ?? tablet ?? mobile,',
    '    ScreenSize.desktop => desktop ?? tabletLandscape ?? tablet ?? mobile,',
    '  };',
    '}',
    '',
  ].join('\n');
}

function buildWidget(context: Context, id: string): string {
  const widget = context.document.widgets[id];
  // A repeated template's key carries the item index, because sibling keys must differ.
  const key = context.repeat?.id === id ? `key: ValueKey('vf:${id}:$${context.repeat.index}')` : `key: const ValueKey(${dartString(`vf:${id}`)})`;
  const v = (name: string) => value(widget, name);
  const def = widgetDef(widget.type)!;
  if (extraFileOf[widget.type]) context.state.supportFiles.add(extraFileOf[widget.type]);
  const isDefault = (name: string) => v(name) === def.props.find((prop) => prop.name === name)!.default;
  // A bound property reads its state variable instead of the fixed value.
  const bound = (name: string, type: VarType, listen = true) => {
    const item = widget.itemBindings?.[name];
    if (item) return convert(itemRead(context, item), item.type, type);
    const ref = widget.bindings?.[name];
    if (!ref) return undefined;
    const read = readVar(context, ref, listen);
    return convert(read.code, read.type, type);
  };
  // A conditional value: the first case whose condition holds, else the fixed value.
  const cases = (name: string) => widget.conditional?.[name];
  const pick = (name: string, base: string, render: (value: PropValue) => string) => (cases(name) ?? [])
    .reduceRight((rest, entry) => `${buildCondition(context, entry.condition)} ? ${render(entry.value)} : ${rest}`, base);
  const colorOf = (value: PropValue) => (value === null ? 'null' : dartColor(value as string));
  const str = (name: string) => bound(name, 'String') ?? pick(name, translated(context, widget, name), (value) => dartString(value as string));
  // An input's event handler: its own state update first, then the actions for that event.
  const handler = (trigger: string, params: string, first: string[] = []) => callback(actionStatements(context, widget.actions?.[trigger] ?? []), params, first);
  const has = (trigger: string) => Boolean(widget.actions?.[trigger]?.length);
  // A responsive value is chosen at runtime for the screen size; otherwise the fixed number.
  const responsive = (name: string) => widget.responsive?.[name];
  const num = (name: string) => {
    const values = responsive(name);
    const base = number(v(name) as number);
    if (!values) return base;
    context.state.usesResponsive = true;
    const named = (['tablet', 'tabletLandscape', 'desktop'] as const).filter((size) => values[size] !== undefined).map((size) => `${size}: ${number(values[size]!)}`);
    return `responsiveValue(context, ${base}, ${named.join(', ')})`;
  };
  // Uniform values become EdgeInsets.all / BorderRadius.circular; any override switches to the per-side form.
  const insets = (name: string, always = false) => {
    const all = v(name) as number;
    if (responsive(name)) return `EdgeInsets.all(${num(name)})`;
    const sides = sideNames.map((side) => (v(`${name}${side}`) as number | null) ?? all);
    if (sideNames.every((side) => v(`${name}${side}`) === null)) return all !== 0 || always ? `const EdgeInsets.all(${number(all)})` : undefined;
    return `const EdgeInsets.fromLTRB(${sides.map(number).join(', ')})`;
  };
  const radius = (name: string) => {
    const all = v(name) as number;
    if (cornerNames.every((corner) => v(`${name}${corner}`) === null)) return all > 0 ? `BorderRadius.circular(${number(all)})` : undefined;
    const corners = cornerNames.map((corner) => [corner[0].toLowerCase() + corner.slice(1), (v(`${name}${corner}`) as number | null) ?? all] as const);
    const set = corners.filter(([, value]) => value > 0);
    return set.length ? `BorderRadius.only(${set.map(([corner, value]) => `${corner}: Radius.circular(${number(value)})`).join(', ')})` : undefined;
  };
  switch (widget.type) {
    case 'Column': case 'Row': {
      return widget.type + args([
        key,
        !isDefault('mainAxisAlignment') && `mainAxisAlignment: MainAxisAlignment.${v('mainAxisAlignment')}`,
        !isDefault('crossAxisAlignment') && `crossAxisAlignment: CrossAxisAlignment.${v('crossAxisAlignment')}`,
        v('crossAxisAlignment') === 'baseline' && 'textBaseline: TextBaseline.alphabetic',
        !isDefault('mainAxisSize') && `mainAxisSize: MainAxisSize.${v('mainAxisSize')}`,
        (v('spacing') !== 0 || responsive('spacing')) && `spacing: ${num('spacing')}`,
        list(context, widget),
      ]);
    }
    case 'Container': {
      const color = v('color') as string | null;
      const corners = radius('borderRadius');
      const borderColor = v('borderColor') as string | null;
      const shadowColor = v('shadowColor') as string | null;
      const boxShadow = (color: string, blur: number, spread: number, x: number, y: number) => 'BoxShadow' + args([
        `color: ${dartColor(color)}`, `blurRadius: ${number(blur)}`, spread !== 0 && `spreadRadius: ${number(spread)}`, `offset: Offset(${number(x)}, ${number(y)})`,
      ]);
      const shadow = shadowColor !== null && `boxShadow: [${[
        boxShadow(shadowColor, v('shadowBlur') as number, v('shadowSpread') as number, v('shadowOffsetX') as number, v('shadowOffsetY') as number),
        ...(shadowList(v('moreShadows')) ?? []).map((extra) => boxShadow(extra.color, extra.blur, extra.spread, extra.x, extra.y)),
      ].join(', ')}]`;
      const gradient = gradientCode(v);
      const boundFill = bound('color', 'Color');
      const boundBorder = bound('borderColor', 'Color');
      const hasColor = color !== null || Boolean(cases('color')) || Boolean(boundFill);
      const hasBorder = borderColor !== null || Boolean(cases('borderColor')) || Boolean(boundBorder);
      const fill = boundFill ?? pick('color', colorOf(color), colorOf);
      // A border without a color is no border; its width can depend on a condition of its own.
      const borderWidth = pick('borderWidth', number(v('borderWidth') as number), (value) => number(value as number));
      const borderOf = (value: PropValue) => (value === null ? 'null' : `Border.all(color: ${dartColor(value as string)}, width: ${borderWidth})`);
      // A dashed border is painted over the box by the generated DashedBorderPainter; BoxDecoration only has solid borders.
      const dashes = dashLengths(v('borderDash') ?? '') ?? [];
      const dashed = hasBorder && dashes.length > 0;
      // Flutter clips to the shape of the decoration, so clipping needs one.
      const clips = v('clipContent') === true && widget.children.length > 0;
      const decorated = clips || Boolean(corners) || (hasBorder && !dashed) || Boolean(shadow) || Boolean(gradient);
      // A gradient paints over the fill color, so the color is left out.
      const decoration = decorated && 'decoration: BoxDecoration' + args([
        hasColor && !gradient && `color: ${fill}`,
        gradient && `gradient: ${gradient}`,
        corners && `borderRadius: ${corners}`,
        hasBorder && !dashed && `border: ${boundBorder ? `Border.all(color: ${boundBorder}, width: ${borderWidth})` : pick('borderColor', borderOf(borderColor), borderOf)}`,
        shadow,
      ]);
      const padding = insets('padding');
      const margin = insets('margin');
      // Only a size: a SizedBox lays out the same (sized_box_for_whitespace). Without a child, a Container with one
      // dimension grows in the other, so it stays a Container unless both are set.
      const sized = v('alignment') === 'none' && !padding && !margin && !hasColor && !decorated
        && (v('width') !== null || v('height') !== null) && (widget.children.length > 0 || (v('width') !== null && v('height') !== null));
      const box = (sized ? 'SizedBox' : 'Container') + args([
        !dashed && key,
        v('width') !== null && `width: ${num('width')}`,
        v('height') !== null && `height: ${num('height')}`,
        v('alignment') !== 'none' && `alignment: Alignment.${v('alignment')}`,
        padding && `padding: ${padding}`,
        !dashed && margin && `margin: ${margin}`,
        !decorated && hasColor && `color: ${fill}`,
        decoration || undefined,
        clips && 'clipBehavior: Clip.antiAlias',
        child(context, widget),
      ]);
      if (!dashed) return box;
      // The painter draws inside the box like Border.all, so the margin stays outside it.
      context.state.usesVectors = true;
            const painted = 'CustomPaint' + args([
        !margin && key,
        'foregroundPainter: DashedBorderPainter' + args([
          `color: ${boundBorder ?? pick('borderColor', colorOf(borderColor), colorOf)}`,
          `width: ${borderWidth}`,
          corners && `borderRadius: ${corners}`,
          `dash: const [${dashes.map(number).join(', ')}]`,
        ]),
        `child: ${box}`,
      ]);
      return margin ? 'Padding' + args([key, `padding: ${margin}`, `child: ${painted}`]) : painted;
    }
    case 'Padding':
      return 'Padding' + args([key, `padding: ${insets('padding', true)}`, child(context, widget)]);
    case 'Center':
      return 'Center' + args([key, child(context, widget)]);
    case 'SizedBox':
      return 'SizedBox' + args([
        key,
        v('width') !== null && `width: ${num('width')}`,
        v('height') !== null && `height: ${num('height')}`,
        child(context, widget),
      ]);
    case 'Expanded':
      return 'Expanded' + args([key, !isDefault('flex') && `flex: ${integer(v('flex') as number)}`, child(context, widget, true)]);
    case 'SingleChildScrollView':
      return 'SingleChildScrollView' + args([key, v('direction') === 'horizontal' && 'scrollDirection: Axis.horizontal', child(context, widget)]);
    case 'Stack':
      return 'Stack' + args([
        key,
        !isDefault('alignment') && `alignment: AlignmentDirectional.${v('alignment')}`,
        !isDefault('fit') && `fit: StackFit.${v('fit')}`,
        list(context, widget),
      ]);
    case 'Positioned':
      return 'Positioned' + args([
        key,
        ...(['left', 'top', 'right', 'bottom', 'width', 'height'] as const).map((side) => v(side) !== null && `${side}: ${number(v(side) as number)}`),
        child(context, widget, true),
      ]);
    case 'Align':
      return 'Align' + args([key, `alignment: Alignment.${v('alignment')}`, child(context, widget)]);
    case 'ListView': {
      const spacing = v('spacing') as number;
      if (widget.query?.infinite) {
        const horizontal = v('direction') === 'horizontal';
        const list = paged(context, widget);
        const view = `ListView.${spacing > 0 ? 'separated' : 'builder'}` + args([
          !horizontal && key,
          horizontal && 'scrollDirection: Axis.horizontal',
          list.refresh && 'physics: const AlwaysScrollableScrollPhysics()',
          v('shrinkWrap') === true && 'shrinkWrap: true',
          v('padding') !== 0 && `padding: const EdgeInsets.all(${number(v('padding') as number)})`,
          `itemCount: ${list.itemCount}`,
          `itemBuilder: ${list.itemBuilder}`,
          spacing > 0 && `separatorBuilder: (context, index) => const SizedBox(${horizontal ? 'width' : 'height'}: ${number(spacing)})`,
        ]);
        if (list.refresh) return 'RefreshIndicator' + args([`onRefresh: ${list.refresh}`, `child: ${view}`]);
        return horizontal ? 'SizedBox' + args([key, `height: ${number(v('height') as number)}`, `child: ${view}`]) : view;
      }
      const children = widget.children.map((childId) => build(context, childId));
      const separated = spacing > 0 && children.length > 1;
      const gapBox = v('direction') === 'horizontal' ? `SizedBox(width: ${number(spacing)})` : `SizedBox(height: ${number(spacing)})`;
      const items = separated ? children.flatMap((entry, index) => (index ? [`const ${gapBox}`, entry] : [entry])) : children;
      const view = 'ListView' + args([
        v('direction') === 'vertical' && key,
        v('direction') === 'horizontal' && 'scrollDirection: Axis.horizontal',
        widget.query?.refresh && 'physics: const AlwaysScrollableScrollPhysics()',
        v('shrinkWrap') === true && 'shrinkWrap: true',
        v('padding') !== 0 && `padding: const EdgeInsets.all(${number(v('padding') as number)})`,
        widget.query ? repeated(context, widget, spacing > 0 ? gapBox : undefined) : `children: [${items.length ? `\n${indent(items.map((entry) => entry + ',').join('\n'), 1)}\n` : ''}]`,
      ]);
      // A horizontal list needs a bounded height inside a Column.
      return v('direction') === 'horizontal' ? 'SizedBox' + args([key, `height: ${number(v('height') as number)}`, `child: ${view}`]) : view;
    }
    case 'TabBar': {
      context.state.usesTabs = true;
      // One tab per child, labelled by the matching line; a missing line falls back to Tab N, as the issues panel warns.
      const lines = String(v('labels')).split('\n').map((line) => line.trim());
      const labels = widget.children.map((_, index) => lines[index] || `Tab ${index + 1}`);
      const appFont = context.document.theme?.fontFamily;
      const style = 'TextStyle' + args([
        `fontSize: ${number(v('labelFontSize') as number)}`,
        `fontWeight: FontWeight.${v('labelFontWeight')}`,
        appFont && `fontFamily: ${dartString(appFont)}`,
      ]);
      const color = (name: string) => v(name) !== null && `${name}: ${colorOf(v(name))}`;
      return 'TabsView' + args([
        key,
        `labels: const [${labels.map(dartString).join(', ')}]`,
        v('initialIndex') !== 0 && `initialIndex: ${integer(v('initialIndex') as number)}`,
        v('isScrollable') === true && 'isScrollable: true',
        `labelStyle: const ${style}`,
        color('labelColor'), color('unselectedLabelColor'), color('indicatorColor'),
        !isDefault('indicatorWeight') && `indicatorWeight: ${number(v('indicatorWeight') as number)}`,
        v('indicatorSize') === 'label' && 'indicatorSize: TabBarIndicatorSize.label',
        color('dividerColor'),
        v('viewSpacing') !== 0 && `viewSpacing: ${number(v('viewSpacing') as number)}`,
        typeof v('viewHeight') === 'number' && `viewHeight: ${number(v('viewHeight') as number)}`,
        `children: ${items(widget.children.map((childId) => build(context, childId)))}`,
      ]);
    }
    case 'PageView': {
      // An initial page past the last one starts on the last page; pages from a list are counted when they load.
      const start = integer(widget.query ? v('initialPage') as number : Math.min(v('initialPage') as number, Math.max(0, widget.children.length - 1)));
      const controller = stateField(context, id, (name) => `final ${name} = PageController(initialPage: ${start});`, true);
      const index = pageIndexField(controller);
      context.state.fields.push(`int ${index} = ${start};`);
      context.state.mutates = true;
      const vertical = v('direction') === 'vertical';
      const keepAlive = v('keepAlive') === true;
      if (keepAlive) context.state.usesKeepAlive = true;
      const wrapPage = (code: string) => (keepAlive ? `KeepAlivePage(child: ${code})` : code);
      const pages = widget.query ? [] : widget.children.map((childId) => wrapPage(build(context, childId)));
      const loaded = widget.query?.infinite ? paged(context, widget, wrapPage) : undefined;
      const pageCount = loaded ? `${loaded.items}.length` : widget.query ? `${widget.query.item}List.length` : String(pages.length);
      const view = (loaded ? 'PageView.builder' : 'PageView') + args([
        `controller: ${controller}`,
        vertical && 'scrollDirection: Axis.vertical',
        v('allowSwipe') === false && 'physics: const NeverScrollableScrollPhysics()',
        v('pageSnapping') === false && 'pageSnapping: false',
        `onPageChanged: ${handler('onChanged', 'index', [`setState(() => ${index} = index);`])}`,
        loaded ? `itemCount: ${loaded.itemCount}` : widget.query ? repeated(context, widget, undefined, wrapPage) : `children: ${items(pages)}`,
        loaded && `itemBuilder: ${loaded.itemBuilder}`,
      ]);
      // The indicator: one dot per page over the pages at its alignment; the current dot grows by the expansion factor.
      const [width, height] = [v('dotWidth') as number, v('dotHeight') as number];
      const grown = number((vertical ? height : width) * (v('expansionFactor') as number));
      const active = dartColor(v('activeIndicatorColor') as string);
      const inactive = dartColor(v('indicatorColor') as string);
      const outline = v('indicatorOutline') === true;
      const dot = 'AnimatedContainer' + args([
        'duration: const Duration(milliseconds: 200)',
        v('dotSpacing') !== 0 && `margin: const EdgeInsets.${vertical ? 'symmetric(vertical' : 'symmetric(horizontal'}: ${number((v('dotSpacing') as number) / 2)})`,
        `width: ${vertical ? number(width) : `${index} == page ? ${grown} : ${number(width)}`}`,
        `height: ${vertical ? `${index} == page ? ${grown} : ${number(height)}` : number(height)}`,
        'decoration: BoxDecoration' + args([
          `color: ${index} == page ? ${active} : ${outline ? 'null' : inactive}`,
          outline && `border: ${index} == page ? null : Border.all(color: ${inactive})`,
          `borderRadius: BorderRadius.circular(${number(v('dotRadius') as number)})`,
        ]),
      ]);
      const indicator = v('showIndicator') === true && (widget.query || pages.length > 0) && 'Align' + args([
        `alignment: const Alignment(${number(v('indicatorX') as number)}, ${number(v('indicatorY') as number)})`,
        'child: Padding' + args([
          `padding: ${insets('indicatorPadding', true)}`,
          `child: ${vertical ? 'Column' : 'Row'}(\n  mainAxisSize: MainAxisSize.min,\n  children: List.generate(${pageCount}, (page) => ${indent(dot, 1).trimStart()}),\n)`,
        ]),
      ]);
      const body = indicator ? `Stack(\n  children: [\n    ${indent(view, 2).trimStart()},\n    ${indent(indicator, 2).trimStart()},\n  ],\n)` : view;
      const margin = insets('margin');
      return 'SizedBox' + args([key, `height: ${number(v('height') as number)}`, `child: ${margin ? `Padding(\n  padding: ${margin},\n  child: ${indent(body, 1).trimStart()},\n)` : body}`]);
    }
    case 'GridView':
      if (widget.query?.infinite) {
        const grid = paged(context, widget);
        const view = 'GridView.builder' + args([
          key,
          grid.refresh && 'physics: const AlwaysScrollableScrollPhysics()',
          'gridDelegate: SliverGridDelegateWithFixedCrossAxisCount' + args([
            `crossAxisCount: ${integer(v('crossAxisCount') as number)}`,
            v('mainAxisSpacing') !== 0 && `mainAxisSpacing: ${number(v('mainAxisSpacing') as number)}`,
            v('crossAxisSpacing') !== 0 && `crossAxisSpacing: ${number(v('crossAxisSpacing') as number)}`,
            !isDefault('childAspectRatio') && `childAspectRatio: ${number(v('childAspectRatio') as number)}`,
          ]),
          v('shrinkWrap') === true && 'shrinkWrap: true',
          v('padding') !== 0 && `padding: const EdgeInsets.all(${number(v('padding') as number)})`,
          `itemCount: ${grid.itemCount}`,
          `itemBuilder: ${grid.itemBuilder}`,
        ]);
        return grid.refresh ? 'RefreshIndicator' + args([`onRefresh: ${grid.refresh}`, `child: ${view}`]) : view;
      }
      return 'GridView.count' + args([
        key,
        widget.query?.refresh && 'physics: const AlwaysScrollableScrollPhysics()',
        `crossAxisCount: ${integer(v('crossAxisCount') as number)}`,
        v('mainAxisSpacing') !== 0 && `mainAxisSpacing: ${number(v('mainAxisSpacing') as number)}`,
        v('crossAxisSpacing') !== 0 && `crossAxisSpacing: ${number(v('crossAxisSpacing') as number)}`,
        !isDefault('childAspectRatio') && `childAspectRatio: ${number(v('childAspectRatio') as number)}`,
        v('shrinkWrap') === true && 'shrinkWrap: true',
        v('padding') !== 0 && `padding: const EdgeInsets.all(${number(v('padding') as number)})`,
        list(context, widget),
      ]);
    case 'Wrap':
      return 'Wrap' + args([
        key,
        v('direction') === 'vertical' && 'direction: Axis.vertical',
        v('spacing') !== 0 && `spacing: ${number(v('spacing') as number)}`,
        v('runSpacing') !== 0 && `runSpacing: ${number(v('runSpacing') as number)}`,
        !isDefault('alignment') && `alignment: WrapAlignment.${v('alignment')}`,
        !isDefault('crossAxisAlignment') && `crossAxisAlignment: WrapCrossAlignment.${v('crossAxisAlignment')}`,
        list(context, widget),
      ]);
    case 'Card':
      return 'Card' + args([
        key,
        v('color') !== null && `color: ${dartColor(v('color') as string)}`,
        `elevation: ${number(v('elevation') as number)}`,
        `margin: ${insets('margin', true)}`,
        `shape: RoundedRectangleBorder(borderRadius: ${radius('borderRadius') ?? 'BorderRadius.zero'})`,
        child(context, widget),
      ]);
    case 'Flexible':
      return 'Flexible' + args([
        key,
        !isDefault('flex') && `flex: ${integer(v('flex') as number)}`,
        v('fit') === 'tight' && 'fit: FlexFit.tight',
        child(context, widget, true),
      ]);
    case 'Spacer':
      return 'Spacer' + args([key, !isDefault('flex') && `flex: ${integer(v('flex') as number)}`]);
    case 'AspectRatio':
      return 'AspectRatio' + args([key, `aspectRatio: ${number(v('aspectRatio') as number)}`, child(context, widget)]);
    case 'TextField': {
      const text = initialOf(context, id);
      const controller = stateField(context, id, (name) => `${text.late}final ${name} = TextEditingController(text: ${text.code});`, true);
      const decoration = 'InputDecoration' + args([
        v('label') !== '' && `labelText: ${translated(context, widget, 'label')}`,
        v('hint') !== '' && `hintText: ${translated(context, widget, 'hint')}`,
        'border: const OutlineInputBorder()',
      ]);
      // A field with validation rules becomes a TextFormField, checked by the enclosing Form.
      const validated = hasValidation(propsFor(widget.type, widget.props));
      return (validated ? 'TextFormField' : 'TextField') + args([
        key,
        `controller: ${controller}`,
        v('enabled') === false && 'enabled: false',
        !isDefault('keyboardType') && `keyboardType: TextInputType.${v('keyboardType')}`,
        v('obscureText') === true && 'obscureText: true',
        v('maxLines') !== 1 && `maxLines: ${v('maxLines') === null ? 'null' : integer(v('maxLines') as number)}`,
        `decoration: ${decoration}`,
        has('onChanged') && `onChanged: ${handler('onChanged', '_')}`,
        has('onSubmitted') && `${validated ? 'onFieldSubmitted' : 'onSubmitted'}: ${handler('onSubmitted', '_')}`,
        validated && v('autovalidate') === true && 'autovalidateMode: AutovalidateMode.onUserInteraction',
        validated && `validator: ${validator(widget)}`,
      ]);
    }
    case 'CreditCardForm': {
      context.state.usesCreditCard = true;
      const fontFamily = v('fontFamily') !== '' && `fontFamily: ${dartString(v('fontFamily') as string)}`;
      return 'CreditCardForm' + args([
        key,
        v('obscureCardNumber') !== true && 'obscureCardNumber: false',
        v('obscureCvv') !== true && 'obscureCvv: false',
        !isDefault('lineSpacing') && `lineSpacing: ${number(v('lineSpacing') as number)}`,
        `textColor: ${dartColor(v('textColor') as string)}`,
        `fontSize: ${number(v('fontSize') as number)}`,
        `fontWeight: FontWeight.${v('fontWeight')}`,
        fontFamily,
        !isDefault('lineHeight') && `lineHeight: ${number(v('lineHeight') as number)}`,
        !isDefault('letterSpacing') && `letterSpacing: ${number(v('letterSpacing') as number)}`,
        !isDefault('textAlign') && `textAlign: TextAlign.${v('textAlign')}`,
        !isDefault('borderType') && `borderType: CreditCardBorderType.${v('borderType')}`,
        v('filled') === true && 'filled: true',
        `borderColor: ${dartColor(v('borderColor') as string)}`,
        `fillColor: ${dartColor(v('fillColor') as string)}`,
        !isDefault('borderWidth') && `borderWidth: ${number(v('borderWidth') as number)}`,
        `borderRadius: ${radius('borderRadius') ?? 'BorderRadius.zero'}`,
        `padding: const EdgeInsets.symmetric(horizontal: ${number(v('paddingX') as number)}, vertical: ${number(v('paddingY') as number)})`,
        v('dense') === true && 'dense: true',
      ]);
    }
    case 'Form': {
      // Form takes the GlobalKey, so the source-map key moves to a KeyedSubtree around it.
      const formKey = stateField(context, id, (name) => `final ${name} = GlobalKey<FormState>();`);
      return 'KeyedSubtree' + args([key, 'child: Form' + args([`key: ${formKey}`, child(context, widget, true)])]);
    }
    case 'Switch': case 'SwitchListTile': {
      const on = initialOf(context, id);
      const field = stateField(context, id, (name) => `${on.late}bool ${name} = ${on.code};`);
      const tile = widget.type === 'SwitchListTile';
      return widget.type + args([
        key,
        `value: ${field}`,
        tile && `title: Text(${translated(context, widget, 'title')})`,
        tile && v('subtitle') !== '' && `subtitle: Text(${dartString(v('subtitle') as string)})`,
        v('activeTrackColor') !== null && `activeTrackColor: ${dartColor(v('activeTrackColor') as string)}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
      ]);
    }
    case 'Checkbox': case 'CheckboxListTile': {
      const checked = initialOf(context, id);
      const field = stateField(context, id, (name) => `${checked.late}bool ${name} = ${checked.code};`);
      const tile = widget.type === 'CheckboxListTile';
      return widget.type + args([
        key,
        `value: ${field}`,
        tile && `title: Text(${translated(context, widget, 'title')})`,
        tile && v('subtitle') !== '' && `subtitle: Text(${dartString(v('subtitle') as string)})`,
        tile && !isDefault('controlAffinity') && `controlAffinity: ListTileControlAffinity.${v('controlAffinity')}`,
        v('activeColor') !== null && `activeColor: ${dartColor(v('activeColor') as string)}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value ?? false);`])}`,
      ]);
    }
    case 'CheckboxGroup': {
      const options = optionList(v('options'));
      const field = stateField(context, id, (name) => `final ${name} = ${initialOf(context, id).code};`);
      return 'Column' + args([
        key,
        'mainAxisSize: MainAxisSize.min',
        `children: ${items(options.map((option) => 'CheckboxListTile' + args([
          `value: ${field}.contains(${dartString(option)})`,
          `title: Text(${dartString(option)})`,
          v('activeColor') !== null && `activeColor: ${dartColor(v('activeColor') as string)}`,
          `onChanged: ${handler('onChanged', 'checked', [`setState(() => checked ?? false ? ${field}.add(${dartString(option)}) : ${field}.remove(${dartString(option)}));`])}`,
        ])))}`,
      ]);
    }
    case 'RadioButton': case 'ChoiceChips': case 'Dropdown': {
      const options = optionList(v('options'));
      const initial = v('initialValue') as string;
      const field = stateField(context, id,
        (name) => `String? ${name}${initial ? ` = ${dartString(initial)}` : ''};`);
      if (widget.type === 'RadioButton') {
        return 'RadioGroup<String>' + args([
          key,
          `groupValue: ${field}`,
          `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
          'child: Column' + args([
            'mainAxisSize: MainAxisSize.min',
            `children: ${items(options.map((option) => `RadioListTile<String>(value: ${dartString(option)}, title: Text(${dartString(option)}))`))}`,
          ]),
        ]);
      }
      if (widget.type === 'ChoiceChips') {
        return 'Wrap' + args([
          key,
          v('spacing') !== 0 && `spacing: ${number(v('spacing') as number)}`,
          `children: ${items(options.map((option) => 'ChoiceChip' + args([
            `label: Text(${dartString(option)})`,
            `selected: ${field} == ${dartString(option)}`,
            `onSelected: ${handler('onChanged', 'selected', [`setState(() => ${field} = selected ? ${dartString(option)} : null);`])}`,
          ])))}`,
        ]);
      }
      return 'DropdownButton<String>' + args([
        key,
        `value: ${field}`,
        v('hint') !== '' && `hint: Text(${dartString(v('hint') as string)})`,
        'isExpanded: true',
        `items: ${items(options.map((option) => `DropdownMenuItem(value: ${dartString(option)}, child: Text(${dartString(option)}))`))}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
      ]);
    }
    case 'CountController': {
      context.state.usesCounts = true;
      const start = initialOf(context, id);
      if (start.code.startsWith('math.')) context.state.usesMath = true;
      const field = stateField(context, id, (name) => `${start.late}int ${name} = ${start.code};`);
      const color = (name: string, param = name) => !isDefault(name) && v(name) !== null && `${param}: ${dartColor(v(name) as string)}`;
      const num = (name: string, param = name) => !isDefault(name) && `${param}: ${number(v(name) as number)}`;
      const gradient = gradientCode(v);
      const corners = radius('borderRadius');
      return 'CountControl' + args([
        key,
        `count: ${field}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
        !isDefault('stepSize') && `step: ${integer(v('stepSize') as number)}`,
        v('min') !== null && `min: ${integer(v('min') as number)}`,
        v('max') !== null && `max: ${integer(v('max') as number)}`,
        !isDefault('decrementIcon') && `decrementIcon: Icons.${v('decrementIcon')}`,
        !isDefault('incrementIcon') && `incrementIcon: Icons.${v('incrementIcon')}`,
        num('iconSize'),
        color('iconColor'),
        color('disabledIconColor'),
        color('textColor'),
        num('fontSize'),
        !isDefault('fontWeight') && `fontWeight: FontWeight.${v('fontWeight')}`,
        v('shape') === 'circle' && 'circle: true',
        num('width'),
        num('height'),
        color('fillColor'),
        color('borderColor'),
        corners && `borderRadius: ${corners}`,
        num('borderWidth'),
        num('elevation'),
        gradient && `gradient: ${gradient}`,
        v('fontFamily') !== '' && `fontFamily: ${dartString(v('fontFamily') as string)}`,
        v('lineHeight') !== null && `lineHeight: ${number(v('lineHeight') as number)}`,
        !isDefault('letterSpacing') && `letterSpacing: ${number(v('letterSpacing') as number)}`,
        !isDefault('textAlign') && `textAlign: TextAlign.${v('textAlign')}`,
      ]);
    }
    case 'RatingBar': {
      context.state.usesRatings = true;
      const interactive = v('interactive') !== false;
      // A display-only rating follows its bound value as it changes and keeps no field of its own.
      const start = initialOf(context, id);
      const shown = interactive
        ? stateField(context, id, (name) => `${start.late}double ${name} = ${start.code};`)
        : (bound('initialValue', 'double') ?? number(v('initialValue') as number));
      const field = context.state.names.get(id)!;
      const color = (name: string) => !isDefault(name) && v(name) !== null && `${name}: ${dartColor(v(name) as string)}`;
      return 'IconRatingBar' + args([
        key,
        `rating: ${shown}`,
        interactive && `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
        !isDefault('iconCount') && `count: ${integer(v('iconCount') as number)}`,
        !isDefault('icon') && `icon: Icons.${v('icon')}`,
        !isDefault('iconSize') && `size: ${number(v('iconSize') as number)}`,
        color('ratedColor'),
        color('unratedColor'),
        !isDefault('iconPadding') && `padding: ${number(v('iconPadding') as number)}`,
        v('axis') === 'vertical' && 'vertical: true',
      ]);
    }
    case 'Slider': {
      const start = initialOf(context, id);
      const field = stateField(context, id, (name) => `${start.late}double ${name} = ${start.code};`);
      return 'Slider' + args([
        key,
        `value: ${field}`,
        !isDefault('min') && `min: ${number(v('min') as number)}`,
        !isDefault('max') && `max: ${number(v('max') as number)}`,
        v('divisions') !== null && `divisions: ${integer(v('divisions') as number)}`,
        v('activeColor') !== null && `activeColor: ${dartColor(v('activeColor') as string)}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
      ]);
    }
    case 'Text': {
      const style = [
        `fontSize: ${num('fontSize')}`,
        !isDefault('fontWeight') && `fontWeight: FontWeight.${v('fontWeight')}`,
        (v('color') !== null || cases('color') || widget.bindings?.color || widget.itemBindings?.color) && `color: ${bound('color', 'Color') ?? pick('color', colorOf(v('color')), colorOf)}`,
        v('fontFamily') !== '' && `fontFamily: ${dartString(v('fontFamily') as string)}`,
        v('lineHeight') !== null && `height: ${number(v('lineHeight') as number)}`,
      ].filter(Boolean).join(', ');
      return 'Text' + args([
        str('text'),
        key,
        `style: TextStyle(${style})`,
        !isDefault('textAlign') && `textAlign: TextAlign.${v('textAlign')}`,
        v('maxLines') !== null && `maxLines: ${integer(v('maxLines') as number)}`,
        !isDefault('overflow') && `overflow: TextOverflow.${v('overflow')}`,
      ]);
    }
    case 'Icon':
      return 'Icon' + args([
        `Icons.${v('icon')}`,
        key,
        `size: ${num('size')}`,
        (v('color') !== null || widget.bindings?.color || cases('color')) && `color: ${bound('color', 'Color') ?? pick('color', colorOf(v('color')), colorOf)}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
      ]);
    case 'BarChart': case 'PieChart': {
      const strings = (name: string) => textLines(v(name)).map(dartString);
      const changed = (name: string, code: string) => !isDefault(name) && `${name}: ${code}`;
      const common = [
        key,
        `values: const [${seriesValues(v('values'))!.map(number).join(', ')}]`,
        strings('labels').length > 0 && `labels: const [${strings('labels').slice(0, seriesValues(v('values'))!.length).join(', ')}]`,
      ];
      const label = v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`;
      if (widget.type === 'PieChart') {
        return 'PieChartView' + args([
          ...common,
          sliceColors(v('colors'))!.length > 0 && `colors: const [${sliceColors(v('colors'))!.slice(0, seriesValues(v('values'))!.length).map((color) => dartColor(color).replace('const ', '')).join(', ')}]`,
          changed('diameter', number(v('diameter') as number)),
          changed('hole', number(v('hole') as number)),
          v('showLegend') === false && 'showLegend: false',
          label,
        ]);
      }
      const chart = 'BarChartView' + args([
        ...common,
        changed('height', number(v('height') as number)),
        changed('barColor', colorOf(v('barColor'))),
        changed('barShare', number(v('barShare') as number)),
        !isDefault('borderRadius') && `radius: ${number(v('borderRadius') as number)}`,
        v('showValues') === true && 'showValues: true',
        v('showValues') === true && changed('valuePrefix', dartString(v('valuePrefix') as string)),
        v('showValues') === true && changed('decimals', integer(v('decimals') as number)),
        label,
      ]);
      return typeof v('width') === 'number' ? 'SizedBox' + args([`width: ${number(v('width') as number)}`, `child: ${chart}`]) : chart;
    }
    case 'Barcode': return 'BarcodeView' + args([
      key,
      `data: ${str('data')}`,
      !isDefault('width') && `width: ${number(v('width') as number)}`,
      !isDefault('height') && `height: ${number(v('height') as number)}`,
      !isDefault('color') && `color: ${colorOf(v('color'))}`,
      !isDefault('backgroundColor') && `backgroundColor: ${colorOf(v('backgroundColor'))}`,
      v('showText') === false && 'showText: false',
    ]);
    case 'Markdown': return 'MarkdownView' + args([
      key,
      `data: ${str('data')}`,
      !isDefault('fontSize') && `fontSize: ${number(v('fontSize') as number)}`,
      v('color') !== null && `color: ${colorOf(v('color'))}`,
      v('linkColor') !== null && `linkColor: ${colorOf(v('linkColor'))}`,
      v('selectable') === true && 'selectable: true',
    ]);
    case 'DataTable': return 'TextDataTable' + args([
      key,
      `columns: const [${textLines(v('columns')).map(dartString).join(', ')}]`,
      `rows: const ${items(fittedRows(v('rows'), v('columns')).map((row) => `[${row.map(dartString).join(', ')}]`))}`,
      v('sortable') === false && 'sortable: false',
      v('headingColor') !== null && `headingColor: ${colorOf(v('headingColor'))}`,
      v('stripeColor') !== null && `stripeColor: ${colorOf(v('stripeColor'))}`,
      ...['rowHeight', 'columnSpacing', 'fontSize'].map((name) => !isDefault(name) && `${name}: ${number(v(name) as number)}`),
    ]);
    case 'Carousel': {
      const first = Math.min(v('initialPage') as number, Math.max(0, widget.children.length - 1));
      // The slide it shows is kept only when something reads or sets it: an unread field is an analyzer warning.
      const named = `"widget":${JSON.stringify(id)}`;
      const kept = JSON.stringify([context.document.widgets, context.page]).includes(named);
      const field = kept ? stateField(context, id, (name) => `int ${name} = ${integer(first)};`) : '';
      if (kept) context.state.mutates = true;
      return 'Carousel' + args([
      key,
      !isDefault('height') && `height: ${number(v('height') as number)}`,
      !isDefault('viewportFraction') && `viewportFraction: ${number(v('viewportFraction') as number)}`,
      first !== 0 && `initialPage: ${integer(first)}`,
      (kept || has('onChanged')) && `onChanged: ${handler('onChanged', kept ? 'index' : '_', kept ? [`setState(() => ${field} = index);`] : [])}`,
      v('enlargeCenter') === false && 'enlargeCenter: false',
      v('loop') === false && 'loop: false',
      v('autoPlay') !== null && `autoPlay: const Duration(milliseconds: ${integer(v('autoPlay') as number)})`,
      `children: ${items(widget.children.map((childId) => build(context, childId)))}`,
      ]);
    }
    case 'SwipeableStack': return 'SwipeStack' + args([
      key,
      ...['height', 'threshold'].map((name) => !isDefault(name) && `${name}: ${number(v(name) as number)}`),
      !isDefault('visibleCards') && `visibleCards: ${integer(v('visibleCards') as number)}`,
      v('loop') === true && 'loop: true',
      has('onSwipeLeft') && `onSwipeLeft: ${handler('onSwipeLeft', '')}`,
      has('onSwipeRight') && `onSwipeRight: ${handler('onSwipeRight', '')}`,
      `children: ${items(widget.children.map((childId) => build(context, childId)))}`,
    ]);
    case 'StickyHeader': {
      const [header, ...content] = widget.children.map((childId) => build(context, childId));
      return 'StickyHeader' + args([
        key,
        `header: ${header ?? 'const SizedBox.shrink()'}`,
        `content: ${content.length === 1 ? content[0] : content.length ? 'Column' + args(['crossAxisAlignment: CrossAxisAlignment.stretch', `children: ${items(content)}`]) : 'const SizedBox.shrink()'}`,
      ]);
    }
    case 'Calendar': {
      const start = initialOf(context, id);
      const field = stateField(context, id, (name) => `${start.late}String ${name} = ${start.code};`);
      context.state.mutates = true;
      return 'CalendarView' + args([
        key,
        `selected: ${field}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
        v('mondayFirst') === false && 'mondayFirst: false',
        v('selectedColor') !== null && `selectedColor: ${colorOf(v('selectedColor'))}`,
        v('textColor') !== null && `textColor: ${colorOf(v('textColor'))}`,
      ]);
    }
    case 'PinCode': {
      const start = initialOf(context, id);
      const field = stateField(context, id, (name) => `${start.late}String ${name} = ${start.code};`);
      context.state.mutates = true;
      return 'PinCodeInput' + args([
        key,
        `code: ${field}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
        has('onCompleted') && `onCompleted: ${handler('onCompleted', '_')}`,
        !isDefault('length') && `length: ${integer(v('length') as number)}`,
        v('digitsOnly') === false && 'digitsOnly: false',
        v('obscure') === true && 'obscure: true',
        v('autofocus') === true && 'autofocus: true',
        !isDefault('shape') && `shape: PinShape.${v('shape')}`,
        ...['size', 'spacing', 'fontSize'].map((name) => !isDefault(name) && `${name}: ${number(v(name) as number)}`),
        v('activeColor') !== null && `activeColor: ${colorOf(v('activeColor'))}`,
        v('borderColor') !== null && `borderColor: ${colorOf(v('borderColor'))}`,
        !isDefault('semanticLabel') && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
      ]);
    }
    case 'Signature': {
      const field = stateField(context, id, (name) => `bool ${name} = false;`);
      context.state.mutates = true;
      return 'SignaturePad' + args([
        key,
        `signed: ${field}`,
        `onChanged: ${handler('onChanged', 'value', [`setState(() => ${field} = value);`])}`,
        ...['height', 'penWidth', 'borderRadius'].map((name) => !isDefault(name) && `${name}: ${number(v(name) as number)}`),
        ...['penColor', 'backgroundColor', 'borderColor'].map((name) => !isDefault(name) && `${name}: ${colorOf(v(name))}`),
        !isDefault('clearLabel') && `clearLabel: ${dartString(v('clearLabel') as string)}`,
      ]);
    }
    case 'Draggable': return 'DragSource' + args([
      key,
      `data: ${str('data')}`,
      v('longPress') === true && 'longPress: true',
      !isDefault('dragOpacity') && `dragOpacity: ${number(v('dragOpacity') as number)}`,
      `child: ${widget.children.length ? build(context, widget.children[0]) : 'const SizedBox.shrink()'}`,
    ]);
    case 'DragTarget': {
      const field = stateField(context, id, (name) => `String ${name} = '';`);
      context.state.mutates = true;
      const accepts = textLines(v('accepts')).filter(Boolean).map(dartString);
      return 'DropZone' + args([
        key,
        `dropped: ${field}`,
        `onDropped: ${handler('onAccept', 'value', [`setState(() => ${field} = value);`])}`,
        accepts.length > 0 && `accepts: const [${accepts.join(', ')}]`,
        !isDefault('hoverColor') && `hoverColor: ${colorOf(v('hoverColor'))}`,
        `child: ${widget.children.length ? build(context, widget.children[0]) : 'const SizedBox.shrink()'}`,
      ]);
    }
    case 'LineChart': {
      context.state.usesCharts = true;
      // A conditional series switches the whole list; every list is a constant.
      const series = (value: PropValue) => `const [${(chartValues(value) ?? []).map(number).join(', ')}]`;
      const area = v('areaColor') as string | null;
      const chart = 'LineChartView' + args([
        key,
        `values: ${pick('values', series(v('values')), series)}`,
        !isDefault('height') && `height: ${number(v('height') as number)}`,
        (!isDefault('lineColor') || cases('lineColor')) && `lineColor: ${pick('lineColor', colorOf(v('lineColor')), colorOf)}`,
        !isDefault('lineWidth') && `lineWidth: ${number(v('lineWidth') as number)}`,
        v('curved') === false && 'curved: false',
        (area !== null || cases('areaColor')) && `areaColor: ${pick('areaColor', colorOf(area), colorOf)}`,
        v('showDots') === true && 'showDots: true',
        v('tooltip') === false && 'tooltip: false',
        v('tooltip') !== false && v('valuePrefix') !== '' && `valuePrefix: ${dartString(v('valuePrefix') as string)}`,
        v('tooltip') !== false && !isDefault('decimals') && `decimals: ${integer(v('decimals') as number)}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
      ]);
      // A fixed width makes a compact chart that can sit in a Row, such as a sparkline.
      return typeof v('width') === 'number' ? 'SizedBox' + args([`width: ${number(v('width') as number)}`, `child: ${chart}`]) : chart;
    }
    case 'Image': {
      const [focusX, focusY] = [v('focusX') as number | null, v('focusY') as number | null];
      const focus = focusX === null && focusY === null ? `Alignment.${v('alignment')}` : `Alignment(${number(Math.round(((focusX ?? 0.5) * 2 - 1) * 1000) / 1000)}, ${number(Math.round(((focusY ?? 0.5) * 2 - 1) * 1000) / 1000)})`;
      const centered = focus === 'Alignment.center' || focus === `Alignment(${number(0)}, ${number(0)})`;
      const zoom = v('zoom') as number;
      const image = (v('source') === 'asset' ? 'Image.asset' : 'Image.network') + args([
        v('source') === 'asset' ? dartString(v('asset') as string) : str('url'),
        key,
        v('width') !== null && `width: ${number(v('width') as number)}`,
        v('height') !== null && `height: ${number(v('height') as number)}`,
        `fit: BoxFit.${v('fit')}`,
        !centered && `alignment: ${focus.startsWith('Alignment(') ? 'const ' : ''}${focus}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
        'errorBuilder: (context, error, stackTrace) => const Icon(Icons.broken_image)',
      ]);
      const corner = (v('borderRadius') as number | undefined) ?? 0;
      // Scaling around the focus point keeps that part of the covering image in place; the clip cuts the rest off.
      const zoomed = zoom > 1 ? 'Transform.scale' + args([`scale: ${number(zoom)}`, !centered && `alignment: ${focus.startsWith('Alignment(') ? 'const ' : ''}${focus}`, `child: ${image}`]) : image;
      return corner > 0 ? 'ClipRRect' + args([`borderRadius: BorderRadius.circular(${number(corner)})`, `child: ${zoomed}`]) : zoom > 1 ? 'ClipRect' + args([`child: ${zoomed}`]) : image;
    }
    case 'MediaDisplay': {
      context.state.usesMediaDisplay = true;
      const width = v('width') !== null && `width: ${number(v('width') as number)}`;
      const height = v('height') !== null && `height: ${number(v('height') as number)}`;
      return 'MediaDisplayView' + args([
        key,
        `mediaPath: ${str('mediaPath')}`,
        `mediaType: MediaDisplayType.${v('mediaType')}`,
        width,
        height,
        `fit: BoxFit.${v('fit')}`,
        `alignment: Alignment.${v('alignment')}`,
        !isDefault('borderRadius') && `borderRadius: ${number(v('borderRadius') as number)}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
        v('showUnsupportedMessage') === false && 'showUnsupportedMessage: false',
      ]);
    }
    case 'LottieAnimation': {
      context.state.usesLottie = true;
      const path = bound('path', 'String') ?? dartString(v('path') as string);
      return 'VibeForgeLottie' + args([
        key,
        `path: ${path}`,
        `source: LottieSource.${v('source')}`,
        `animationType: LottieAnimationType.${v('animationType')}`,
        v('autoAnimate') === false && 'autoAnimate: false',
        v('width') !== null && `width: ${number(v('width') as number)}`,
        v('height') !== null && `height: ${number(v('height') as number)}`,
        `fit: BoxFit.${v('fit')}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
      ]);
    }
    case 'RiveAnimation': {
      context.state.usesRive = true;
      const path = bound('path', 'String') ?? dartString(v('path') as string);
      return 'VibeForgeRive' + args([
        key,
        `path: ${path}`,
        `source: RiveSource.${v('source')}`,
        v('artboard') !== '' && `artboard: ${dartString(v('artboard') as string)}`,
        v('stateMachine') !== '' && `stateMachine: ${dartString(v('stateMachine') as string)}`,
        v('autoAnimate') === false && 'autoAnimate: false',
        v('width') !== null && `width: ${number(v('width') as number)}`,
        v('height') !== null && `height: ${number(v('height') as number)}`,
        `fit: RiveFit.${v('fit')}`,
        v('semanticLabel') !== '' && `semanticLabel: ${dartString(v('semanticLabel') as string)}`,
      ]);
    }
    case 'VectorPath': {
      context.state.usesVectors = true;
      const path = (parsePath(v('pathData')) ?? []).map((command) => {
        if (command.op === 'Z') return '..close()';
        if (command.op === 'C') return `..cubicTo(${[command.x1, command.y1, command.x2, command.y2, command.x, command.y].map(number).join(', ')})`;
        return `..${command.op === 'M' ? 'moveTo' : 'lineTo'}(${number(command.x)}, ${number(command.y)})`;
      }).join('');
      const stroke = v('strokeColor') as string | null;
      const fill = v('fillColor') as string | null;
      const gradient = gradientCode(v);
      const stretch = v('fit') === 'width';
      const dashes = dashLengths(v('dashPattern')) ?? [];
      const custom = 'CustomPaint' + args([
        !stretch && key,
        stretch ? `size: Size.infinite` : `size: const Size(${number(v('width') as number)}, ${number(v('height') as number)})`,
        'painter: VectorPainter' + args([
          `path: Path()${path}`,
          stretch && `designSize: const Size(${number(v('width') as number)}, ${number(v('height') as number)})`,
          fill !== null && !gradient && `fill: ${dartColor(fill)}`,
          gradient && `gradient: ${gradient.replace(/^const /, '')}`,
          stroke !== null && `stroke: ${dartColor(stroke)}`,
          stroke !== null && `strokeWidth: ${number(v('strokeWidth') as number)}`,
          stroke !== null && v('strokeCap') !== 'round' && `strokeCap: StrokeCap.${v('strokeCap')}`,
          stroke !== null && dashes.length > 0 && `dash: const [${dashes.map(number).join(', ')}]`,
        ]),
      ]);
      const painted = stretch ? 'SizedBox' + args([key, 'width: double.infinity', `height: ${number(v('height') as number)}`, `child: ${custom}`]) : custom;
      return v('semanticLabel') === '' ? painted : 'Semantics' + args([`label: ${dartString(v('semanticLabel') as string)}`, 'image: true', `child: ${painted}`]);
    }
    case 'Divider': case 'VerticalDivider': {
      const vertical = widget.type === 'VerticalDivider';
      const space = vertical ? 'width' : 'height';
      const length = v(vertical ? 'height' : 'width') as number | null;
      const style = v('lineStyle') as string;
      const fields = [
        !isDefault(space) && `${style === 'solid' ? space : 'extent'}: ${number(v(space) as number)}`,
        `thickness: ${number(v('thickness') as number)}`,
        v('color') !== null && `color: ${dartColor(v('color') as string)}`,
        !isDefault('indent') && `indent: ${number(v('indent') as number)}`,
        !isDefault('endIndent') && `endIndent: ${number(v('endIndent') as number)}`,
      ];
      // Dotted, dashed and dash-dotted lines are painted by the generated StyledDivider; solid lines are Flutter's own.
      if (style !== 'solid') context.state.usesDividers = true;
      const line = style === 'solid'
        ? (vertical ? 'VerticalDivider' : 'Divider') + args([length === null && key, ...fields])
        : 'StyledDivider' + args([length === null && key, `style: LineStyle.${style}`, vertical && 'vertical: true', ...fields]);
      return length === null ? line : 'SizedBox' + args([key, `${vertical ? 'height' : 'width'}: ${number(length)}`, `child: ${line}`]);
    }
    case 'Transform': {
      const kind = v('transformType') as string;
      const origin = !isDefault('originOffsetX') || !isDefault('originOffsetY') ? `origin: Offset(${number(v('originOffsetX') as number)}, ${number(v('originOffsetY') as number)})` : undefined;
      const centered = isDefault('originX') && isDefault('originY');
      const alignment = `alignment: ${centered ? 'Alignment.center' : `Alignment(${number(v('originX') as number)}, ${number(v('originY') as number)})`}`;
      if (kind === 'translate') return 'Transform.translate' + args([key, `offset: Offset(${number(v('translateX') as number)}, ${number(v('translateY') as number)})`, child(context, widget)]);
      if (kind === 'scale') return 'Transform.scale' + args([key, `scaleX: ${number(v('scaleX') as number)}`, `scaleY: ${number(v('scaleY') as number)}`, !centered && alignment, origin, child(context, widget)]);
      if (kind === 'skew') return 'Transform' + args([key, `transform: Matrix4.skew(${number(v('skewX') as number)}, ${number(v('skewY') as number)})`, alignment, origin, child(context, widget)]);
      // Degrees in the editor, radians in Flutter; positive turns clockwise.
      return 'Transform.rotate' + args([key, `angle: ${number((v('rotate') as number) * Math.PI / 180)}`, !centered && alignment, origin, child(context, widget)]);
    }
    case 'Badge': {
      context.state.usesBadges = true;
      const text = bound('text', 'String') ?? dartString(v('text') as string);
      const show = bound('showBadge', 'bool') ?? (v('showBadge') === false ? 'false' : undefined);
      return 'ValueBadge' + args([
        key,
        `text: ${text}`,
        show !== undefined && `show: ${show}`,
        !isDefault('badgeColor') && v('badgeColor') !== null && `color: ${dartColor(v('badgeColor') as string)}`,
        !isDefault('textColor') && v('textColor') !== null && `textColor: ${dartColor(v('textColor') as string)}`,
        !isDefault('fontSize') && `fontSize: ${number(v('fontSize') as number)}`,
        !isDefault('elevation') && `elevation: ${number(v('elevation') as number)}`,
        v('position') === 'start' && 'atStart: true',
        !isDefault('paddingX') && `paddingX: ${number(v('paddingX') as number)}`,
        !isDefault('paddingY') && `paddingY: ${number(v('paddingY') as number)}`,
        v('animate') === false && 'animate: false',
        child(context, widget),
      ]);
    }
    case 'ProgressBar': {
      context.state.usesProgress = true;
      const progress = bound('progress', 'double') ?? number(v('progress') as number);
      const text = bound('text', 'String') ?? (v('text') ? dartString(v('text') as string) : undefined);
      const linear = v('shape') === 'linear';
      const num = (name: string, param = name) => !isDefault(name) && `${param}: ${number(v(name) as number)}`;
      return 'ValueProgressBar' + args([
        key,
        `progress: ${progress}`,
        linear && 'linear: true',
        v('animate') === true && 'animate: true',
        !isDefault('progressColor') && v('progressColor') !== null && `progressColor: ${dartColor(v('progressColor') as string)}`,
        !isDefault('backgroundColor') && v('backgroundColor') !== null && `backgroundColor: ${dartColor(v('backgroundColor') as string)}`,
        text !== undefined && `text: ${text}`,
        text !== undefined && !isDefault('textColor') && v('textColor') !== null && `textColor: ${dartColor(v('textColor') as string)}`,
        text !== undefined && num('fontSize'),
        !linear && num('diameter'),
        !linear && v('diameterPercent') !== null && `diameterPercent: ${number(v('diameterPercent') as number)}`,
        !linear && num('startAngle'),
        !linear && v('strokeCap') !== 'butt' && `strokeCap: StrokeCap.${v('strokeCap')}`,
        linear && v('width') !== null && `width: ${number(v('width') as number)}`,
        linear && v('widthPercent') !== null && `widthPercent: ${number(v('widthPercent') as number)}`,
        linear && num('endRadius'),
        num('thickness'),
        !isDefault('fontWeight') && `fontWeight: FontWeight.${v('fontWeight')}`,
        v('fontFamily') !== '' && `fontFamily: ${dartString(v('fontFamily') as string)}`,
        v('lineHeight') !== null && `lineHeight: ${number(v('lineHeight') as number)}`,
        !isDefault('letterSpacing') && `letterSpacing: ${number(v('letterSpacing') as number)}`,
        !isDefault('textAlign') && `textAlign: TextAlign.${v('textAlign')}`,
      ]);
    }
    case 'CardFront': case 'CardBack': case 'ExpandableHeader': case 'ExpandableCollapsed': case 'ExpandableExpanded':
      // A fixed slot keeps its key around its content.
      return 'KeyedSubtree' + args([key, child(context, widget, true)]);
    case 'FlippableCard':
      context.state.usesFlipCards = true;
      return 'FlipCard' + args([
        key,
        `front: ${build(context, widget.children[0])}`,
        `back: ${build(context, widget.children[1])}`,
        v('direction') === 'vertical' && 'vertical: true',
        !isDefault('duration') && `duration: const Duration(milliseconds: ${integer(v('duration') as number)})`,
        v('flipOnTap') === false && 'flipOnTap: false',
      ]);
    case 'Expandable':
      context.state.usesExpandables = true;
      return 'ExpandableSection' + args([
        key,
        `header: ${build(context, widget.children[0])}`,
        `collapsed: ${build(context, widget.children[1])}`,
        `expanded: ${build(context, widget.children[2])}`,
        v('initiallyExpanded') === true && 'initiallyExpanded: true',
        v('tapHeaderToToggle') === false && 'tapHeaderToToggle: false',
        v('tapBodyToToggle') === true && 'tapBodyToToggle: true',
        v('backgroundColor') !== null && `backgroundColor: ${dartColor(v('backgroundColor') as string)}`,
        v('headerAlignment') !== 'left' && `headerAlignment: Alignment.${v('headerAlignment') === 'center' ? 'center' : 'centerRight'}`,
        v('showIcon') === false && 'showIcon: false',
        v('showIcon') !== false && !isDefault('iconSize') && `iconSize: ${number(v('iconSize') as number)}`,
        v('iconColor') !== null && `iconColor: ${dartColor(v('iconColor') as string)}`,
      ]);
    case 'Timer': {
      context.state.usesTimers = true;
      const countUp = v('timerType') === 'countUp';
      const settings = [
        `initialMs: ${integer(v('initialTime') as number)}`,
        countUp && 'countDown: false',
        countUp && v('endTime') !== null && `endMs: ${integer(v('endTime') as number)}`,
        (v('format') as string).endsWith('.SS') && 'tick: const Duration(milliseconds: 10)',
      ].filter(Boolean).join(', ');
      const controller = stateField(context, id, (name) => `final ${name} = TimerController(${settings});`, true);
      const style = [
        `fontSize: ${number(v('fontSize') as number)}`,
        !isDefault('fontWeight') && `fontWeight: FontWeight.${v('fontWeight')}`,
        v('color') !== null && `color: ${dartColor(v('color') as string)}`,
      ].filter(Boolean).join(', ');
      return 'CountTimer' + args([
        key,
        `controller: ${controller}`,
        !isDefault('format') && `format: ${dartString(v('format') as string)}`,
        `style: TextStyle(${style})`,
        has('onTimerEnd') && `onEnd: ${handler('onTimerEnd', '')}`,
      ]);
    }
    case 'MouseRegion':
      return 'MouseRegion' + args([
        key,
        v('cursor') !== 'defer' && `cursor: SystemMouseCursors.${v('cursor')}`,
        v('opaque') === false && 'opaque: false',
        has('onMouseEnter') && `onEnter: ${handler('onMouseEnter', '_')}`,
        has('onMouseExit') && `onExit: ${handler('onMouseExit', '_')}`,
        child(context, widget),
      ]);
    case 'Tooltip': {
      context.state.usesTooltips = true;
      const message = bound('message', 'String') ?? dartString(v('message') as string);
      const num = (name: string, param = name) => !isDefault(name) && `${param}: ${number(v(name) as number)}`;
      const tooltipComponent = v('tooltipType') === 'component' ? context.document.components?.find((component) => component.id === v('component')) : undefined;
      if (tooltipComponent) context.state.components.add(tooltipComponent.id);
      const customShadows = (shadowList(v('customShadows')) ?? []).map((extra) => `BoxShadow(color: ${dartColor(extra.color)}, blurRadius: ${number(extra.blur)}, spreadRadius: ${number(extra.spread)}, offset: Offset(${number(extra.x)}, ${number(extra.y)}))`);
      return 'TailTooltip' + args([
        key,
        `message: ${message}`,
        tooltipComponent && `content: ${context.componentNames.get(tooltipComponent.id)!.className}()`,
        !isDefault('textColor') && v('textColor') !== null && `textColor: ${dartColor(v('textColor') as string)}`,
        num('fontSize'),
        v('triggerMode') === 'tap' && 'tapTrigger: true',
        v('showOnFocus') === true && 'showOnFocus: true',
        v('direction') !== 'above' && `direction: TooltipDirection.${v('direction')}`,
        num('tailWidth'),
        num('tailLength'),
        num('offset'),
        !isDefault('backgroundColor') && v('backgroundColor') !== null && `color: ${dartColor(v('backgroundColor') as string)}`,
        num('borderRadius'),
        num('elevation'),
        num('paddingX'),
        num('paddingY'),
        !isDefault('waitDuration') && `waitDuration: const Duration(milliseconds: ${v('waitDuration')})`,
        !isDefault('showDuration') && `showDuration: const Duration(milliseconds: ${v('showDuration')})`,
        customShadows.length > 0 && `shadows: const [${customShadows.join(', ')}]`,
        child(context, widget),
      ]);
    }
    case 'Blur': {
      context.state.usesImageFilter = true;
      const enabled = bound('applyBlur', 'bool') ?? (v('applyBlur') === false ? 'false' : undefined);
      const blur = `ImageFilter.blur(sigmaX: ${number(v('sigmaX') as number)}, sigmaY: ${number(v('sigmaY') as number)})`;
      const clip = v('clip') as string;
      const keyed = clip === 'none' ? key : undefined;
      const inner = v('backdrop')
        ? 'BackdropFilter' + args([keyed, enabled !== undefined && `enabled: ${enabled}`, `filter: ${blur}`, child(context, widget)])
        : 'ImageFiltered' + args([keyed, enabled !== undefined && `enabled: ${enabled}`, `imageFilter: ${blur}`, child(context, widget)]);
      if (clip === 'none') return inner;
      if (clip === 'circle') return 'ClipOval' + args([key, `child: ${inner}`]);
      const radius = v('borderRadius') as number;
      return radius ? 'ClipRRect' + args([key, `borderRadius: BorderRadius.circular(${number(radius)})`, `child: ${inner}`]) : 'ClipRect' + args([key, `child: ${inner}`]);
    }
    case 'Button': {
      const variant = { elevated: 'ElevatedButton', filled: 'FilledButton', outlined: 'OutlinedButton', text: 'TextButton' }[v('variant') as string];
      const action = v('action');
      const route = action === 'navigate' ? context.routes.get(v('route') as string) : undefined;
      // The simple On tap setting runs first, then the action list.
      const legacy: Action[] = action === 'back' ? [{ type: 'back' }] : route ? [{ type: 'navigate', page: v('route') as string }] : [];
      const statements = actionStatements(context, [...legacy, ...(widget.actions?.onTap ?? [])]);
      // Disabled: null onPressed, which Flutter draws with the disabled colors; a Boolean variable decides it at runtime.
      const disabledVar = bound('disabled', 'bool');
      const onPressed = disabledVar ? `${disabledVar} ? null : ${callback(statements)}` : v('disabled') === true ? 'null' : callback(statements);
      const fill = bound('backgroundColor', 'Color') ?? (v('backgroundColor') !== null || cases('backgroundColor') ? pick('backgroundColor', colorOf(v('backgroundColor')), colorOf) : undefined);
      const ink = bound('foregroundColor', 'Color') ?? (v('foregroundColor') !== null || cases('foregroundColor') ? pick('foregroundColor', colorOf(v('foregroundColor')), colorOf) : undefined);
      const [padX, padY] = [v('paddingHorizontal') as number | null, v('paddingVertical') as number | null];
      // A button text style replaces the theme's label style, so it names the app font again.
      const appFont = context.document.theme?.fontFamily;
      const textStyle = (v('fontSize') !== null || !isDefault('fontWeight')) && 'textStyle: TextStyle' + args([
        appFont && `fontFamily: ${dartString(appFont)}`,
        v('fontSize') !== null && `fontSize: ${number(v('fontSize') as number)}`,
        !isDefault('fontWeight') && `fontWeight: FontWeight.${v('fontWeight')}`,
      ]);
      const style = [
        fill && `backgroundColor: ${fill}`,
        ink && `foregroundColor: ${ink}`,
        v('disabledBackgroundColor') !== null && `disabledBackgroundColor: ${dartColor(v('disabledBackgroundColor') as string)}`,
        v('disabledForegroundColor') !== null && `disabledForegroundColor: ${dartColor(v('disabledForegroundColor') as string)}`,
        v('elevation') !== null && `elevation: ${number(v('elevation') as number)}`,
        (padX !== null || padY !== null) && `padding: const EdgeInsets.symmetric(${[padX !== null && `horizontal: ${number(padX)}`, padY !== null && `vertical: ${number(padY)}`].filter(Boolean).join(', ')})`,
        v('borderRadius') !== null && `shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(${number(v('borderRadius') as number)}))`,
        v('borderColor') !== null && `side: BorderSide(color: ${dartColor(v('borderColor') as string)}, width: ${number(v('borderWidth') as number)})`,
        textStyle,
      ].filter((entry): entry is string => Boolean(entry));
      const label = `Text(${str('label')})`;
      const icon = v('icon') !== 'none' ? `Icon(Icons.${v('icon')})` : undefined;
      const button = `${variant}${icon ? '.icon' : ''}` + args([
        key,
        `onPressed: ${onPressed}`,
        style.length > 0 && `style: ${variant}.styleFrom${args(style)}`,
        icon && `icon: ${icon}`,
        icon ? `label: ${label}` : `child: ${label}`,
      ]);
      // A width or height sizes the button from outside, so it can fill a row or stand at a design's height.
      if (v('width') === null && v('height') === null) return button;
      return 'SizedBox' + args([v('width') !== null && `width: ${number(v('width') as number)}`, v('height') !== null && `height: ${number(v('height') as number)}`, `child: ${button}`]);
    }
    case 'ComponentInstance': {
      const component = componentOf(context.document, widget)!;
      context.state.components.add(component.id);
      // A value read from app state rebuilds the page when it changes, like a bound property.
      const values = (component.params ?? []).filter((param) => widget.args?.[param.name]).map((param) => {
        const arg = widget.args![param.name];
        if ('variable' in arg) { const variable = readVar(context, arg.variable, true); return `${param.name}: ${convert(variable.code, variable.type, param.type)}`; }
        return `${param.name}: ${valueOf(context, arg, param.type)}`;
      });
      // Each handled callback becomes an async closure whose parameters are the values the component passes.
      const handlers = (component.callbacks ?? []).filter((entry) => widget.actions?.[entry.name]?.length).map((entry) => {
        const outer = context.state.outputs;
        context.state.outputs = new Map([...outer, ...(entry.params ?? []).map((param) => [param.name, param.type] as const)]);
        const statements = actionStatements(context, widget.actions![entry.name]);
        context.state.outputs = outer;
        return `${entry.name}: ${callback({ ...statements, awaits: true }, (entry.params ?? []).map((param) => param.name).join(', '))}`;
      });
      // Each child widget gets the content this instance supplies; it is built here, in the page's scope.
      const contents = widget.children.map((child) => context.document.widgets[child]).filter((fill) => fill?.children.length)
        .map((fill) => `${fill.props.slot as string}: ${build(context, fill.children[0])}`);
      // A widget builder becomes a function that builds the chosen component with the values the placeholder passes.
      const builders = (component.builders ?? []).filter((builder) => widget.builders?.[builder.name]).map((builder) => {
        const chosen = context.document.components!.find((entry) => entry.id === widget.builders![builder.name])!;
        context.state.components.add(chosen.id);
        const names = (builder.params ?? []).map((param) => param.name);
        return `${builder.name}: (${names.join(', ')}) => ${context.componentNames.get(chosen.id)!.className}(${names.map((name) => `${name}: ${name}`).join(', ')})`;
      });
      return context.componentNames.get(component.id)!.className + args([key, ...values, ...handlers, ...contents, ...builders]);
    }
    case 'CustomWidget': {
      // Developer-owned code: imported from its own file, given only the values set here, sized by the placement.
      const custom = context.document.customWidgets!.find((entry) => entry.id === v('custom'))!;
      context.state.customFiles.add(custom.file);
      const values = (custom.params ?? []).filter((param) => widget.args?.[param.name]).map((param) => {
        const arg = widget.args![param.name];
        if ('variable' in arg) { const variable = readVar(context, arg.variable, true); return `${param.name}: ${convert(variable.code, variable.type, param.type)}`; }
        return `${param.name}: ${valueOf(context, arg, param.type)}`;
      });
      const built = custom.name + args(values);
      const sized = v('width') !== null || v('height') !== null
        ? 'SizedBox' + args([v('width') !== null && `width: ${number(v('width') as number)}`, v('height') !== null && `height: ${number(v('height') as number)}`, `child: ${built}`])
        : built;
      return 'KeyedSubtree' + args([key, `child: ${sized}`]);
    }
    case 'BuilderSlot': {
      const builder = context.document.components!.find((entry) => entry.id === context.page.id)!.builders!.find((entry) => entry.name === v('builder'))!;
      const values = (builder.params ?? []).map((param) => {
        const arg = widget.args?.[param.name];
        if (!arg) return defaultCode(context, param.type);
        if ('variable' in arg) { const variable = readVar(context, arg.variable, true); return convert(variable.code, variable.type, param.type); }
        return valueOf(context, arg, param.type);
      });
      // An instance that chose no component shows nothing here.
      return `${context.params}${builder.name}?.call(${values.join(', ')}) ?? const SizedBox.shrink()`;
    }
    case 'FloatingActionButton': {
      const label = v('label') as string;
      const color = (name: string) => v(name) !== null && `${name}: ${dartColor(v(name) as string)}`;
      const common = [key, `onPressed: ${callback(actionStatements(context, widget.actions?.onTap ?? []))}`, v('tooltip') !== '' && `tooltip: ${dartString(v('tooltip') as string)}`, color('backgroundColor'), color('foregroundColor')];
      return label
        ? 'FloatingActionButton.extended' + args([...common, `icon: const Icon(Icons.${v('icon')})`, `label: Text(${str('label')})`])
        : 'FloatingActionButton' + args([...common, `child: const Icon(Icons.${v('icon')})`]);
    }
    case 'AppBarAction':
      return 'IconButton' + args([
        key,
        v('tooltip') !== '' && `tooltip: ${dartString(v('tooltip') as string)}`,
        `icon: const Icon(Icons.${v('icon')})`,
        `onPressed: ${callback(actionStatements(context, widget.actions?.onTap ?? []))}`,
      ]);
    case 'Drawer': case 'EndDrawer': {
      const content = widget.children[0];
      return 'Drawer' + args([
        key,
        v('width') !== null && `width: ${number(v('width') as number)}`,
        v('backgroundColor') !== null && `backgroundColor: ${dartColor(v('backgroundColor') as string)}`,
        // The content builds below the Scaffold, so Close drawers finds it.
        content && `child: Builder(builder: (context) => ${build(context, content)})`,
      ]);
    }
    case 'BottomBar': {
      // Material gives the bar its color and ink; the safe area keeps it clear of the home indicator.
      const content = widget.children[0];
      const inner = content ? build(context, content) : 'const SizedBox.shrink()';
      return 'Material' + args([
        key,
        v('backgroundColor') !== null && `color: ${dartColor(v('backgroundColor') as string)}`,
        `child: ${v('safeArea') === true ? `SafeArea(top: false, child: ${inner})` : inner}`,
      ]);
    }
    case 'ChildSlot':
      // An instance that supplies nothing shows nothing here.
      return `${context.params}${v('slot') as string} ?? const SizedBox.shrink()`;
    default:
      throw new Error(`No Dart generator for ${widget.type}.`);
  }
}

/** A page parameter read from route arguments or URL query text, falling back to its default. */
function argumentRead(document: BuilderDocument, param: StateVariable): string {
  const fallback = valueCode(document, param.initial, param.type);
  const read = `args[${dartString(param.name)}]`;
  const type = typeCode(document, param.type);
  if (isEnumType(param.type)) return `switch (${read}) { final ${type} value => value, final Object? value => ${type}.values.asNameMap()[value] ?? ${fallback} }`;
  if (isDataType(param.type)) return `switch (${read}) { final ${type} value => value, final Object? value => ${type}.decode(value) ?? ${fallback} }`;
  switch (param.type) {
    case 'int': return `switch (${read}) { final int value => value, final String value => int.tryParse(value) ?? ${fallback}, _ => ${fallback} }`;
    case 'double': return `switch (${read}) { final num value => value.toDouble(), final String value => double.tryParse(value) ?? ${fallback}, _ => ${fallback} }`;
    case 'bool': return `switch (${read}) { final bool value => value, final String value => value == 'true', _ => ${fallback} }`;
    default: return `switch (${read}) { final ${type} value => value, _ => ${fallback} }`;
  }
}

/** A Container's LinearGradient or RadialGradient, or undefined when it has none. */
/** The painter behind generated Vector widgets: a fixed path filled with a color or gradient, then stroked. */
const vectorsFile = `import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';

class VectorPainter extends CustomPainter {
  VectorPainter({required this.path, this.designSize, this.fill, this.gradient, this.stroke, this.strokeWidth = 1, this.strokeCap = StrokeCap.round, this.dash = const []});

  final Path path;
  /// When set, the path was drawn in this size and is scaled to the painted size; the stroke width is not scaled.
  final Size? designSize;
  final Color? fill;
  final Gradient? gradient;
  final Color? stroke;
  final double strokeWidth;
  final StrokeCap strokeCap;
  /// Dash lengths along the stroke, repeated: drawn, skipped, drawn… Empty is a solid stroke.
  final List<double> dash;

  /// The parts of [source] the dash lengths draw, measured along each contour.
  static Path dashed(Path source, List<double> lengths) {
    final out = Path();
    for (final metric in source.computeMetrics()) {
      var distance = 0.0;
      var index = 0;
      while (distance < metric.length) {
        final length = lengths[index % lengths.length];
        final end = distance + length < metric.length ? distance + length : metric.length;
        if (index.isEven && length > 0) {
          out.addPath(metric.extractPath(distance, end), Offset.zero);
        }
        distance = end;
        index++;
      }
    }
    return out;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final design = designSize;
    final path = design == null || design.width <= 0 || design.height <= 0
        ? this.path
        : this.path.transform(Matrix4.diagonal3Values(size.width / design.width, size.height / design.height, 1).storage);
    if (fill != null || gradient != null) {
      final paint = Paint()..style = PaintingStyle.fill;
      if (gradient != null) {
        paint.shader = gradient!.createShader(Offset.zero & size);
      } else {
        paint.color = fill!;
      }
      canvas.drawPath(path, paint);
    }
    if (stroke != null && strokeWidth > 0) {
      canvas.drawPath(
        dash.isEmpty ? path : dashed(path, dash),
        Paint()
          ..style = PaintingStyle.stroke
          ..color = stroke!
          ..strokeWidth = strokeWidth
          ..strokeCap = strokeCap
          ..strokeJoin = StrokeJoin.round,
      );
    }
  }

  /// Artwork lets taps through to the widgets under it, like a sparkline drawn over a tappable row. A vector
  /// with its own On tap action is wrapped in an opaque GestureDetector, which takes the tap itself.
  @override
  bool? hitTest(Offset position) => false;

  @override
  bool shouldRepaint(VectorPainter oldDelegate) =>
      oldDelegate.path != path || oldDelegate.designSize != designSize || oldDelegate.fill != fill || oldDelegate.gradient != gradient || oldDelegate.stroke != stroke || oldDelegate.strokeWidth != strokeWidth || oldDelegate.strokeCap != strokeCap || !listEquals(oldDelegate.dash, dash);
}

/// A dashed border drawn inside a box, where Border.all would draw a solid one, following its rounded corners.
class DashedBorderPainter extends CustomPainter {
  DashedBorderPainter({required this.color, required this.width, required this.dash, this.borderRadius = BorderRadius.zero});

  /// No border is drawn without a color.
  final Color? color;
  final double width;
  /// Dash lengths around the border, repeated: drawn, skipped, drawn…
  final List<double> dash;
  final BorderRadius borderRadius;

  @override
  void paint(Canvas canvas, Size size) {
    final color = this.color;
    if (color == null || width <= 0 || size.isEmpty) return;
    final outline = borderRadius.toRRect(Offset.zero & size).deflate(width / 2);
    canvas.drawPath(
      VectorPainter.dashed(Path()..addRRect(outline), dash),
      Paint()
        ..style = PaintingStyle.stroke
        ..color = color
        ..strokeWidth = width,
    );
  }

  @override
  bool shouldRepaint(DashedBorderPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.width != width || oldDelegate.borderRadius != borderRadius || !listEquals(oldDelegate.dash, dash);
}
`;

// CountControl predates the richer Count Controller properties. Keep its generated source in one
// readable fixture while applying the additive constructor/style surface here.
function countControlsFileEnhanced() {
  return countControlsFile
  .replace('    this.borderRadius = 8.0,', '    this.borderRadius = const BorderRadius.all(Radius.circular(8.0)),')
  .replace('    this.elevation = 0.0,\n  });', '    this.elevation = 0.0,\n    this.gradient,\n    this.fontFamily,\n    this.lineHeight,\n    this.letterSpacing = 0.0,\n    this.textAlign = TextAlign.center,\n  });')
  .replace('  final double borderRadius;\n  final double borderWidth;', '  final BorderRadius borderRadius;\n  final double borderWidth;')
  .replace('  final double elevation;\n\n  @override', '  final double elevation;\n  final Gradient? gradient;\n  final String? fontFamily;\n  final double? lineHeight;\n  final double letterSpacing;\n  final TextAlign textAlign;\n\n  @override')
  .replace('      color: fillColor,', '      color: gradient == null ? fillColor : Colors.transparent,')
  .replace('RoundedRectangleBorder(borderRadius: BorderRadius.circular(borderRadius), side: side)', 'RoundedRectangleBorder(borderRadius: borderRadius, side: side)')
  .replace('      child: SizedBox(\n        width: width,', '      child: DecoratedBox(\n        decoration: BoxDecoration(gradient: gradient, borderRadius: circle ? null : borderRadius),\n        child: SizedBox(\n          width: width,')
  .replace('                style: TextStyle(color: textColor, fontSize: fontSize, fontWeight: fontWeight),', '                style: TextStyle(color: textColor, fontSize: fontSize, fontWeight: fontWeight, fontFamily: fontFamily, height: lineHeight, letterSpacing: letterSpacing),\n                textAlign: textAlign,')
  .replace('          ],\n        ),\n      ),\n    );\n  }\n}', '          ],\n        ),\n        ),\n      ),\n    );\n  }\n}');

}

function gradientCode(v: (name: string) => PropValue): string | undefined {
  if (v('gradient') === 'none') return undefined;
  const stops = gradientStops(v('gradientStops'));
  const colors = `colors: [${stops.map((entry) => dartColor(entry.color).replace(/^const /, '')).join(', ')}]`;
  const positions = stops.every((entry) => entry.stop !== null) && `stops: [${stops.map((entry) => number(entry.stop!)).join(', ')}]`;
  if (v('gradient') === 'radial') {
    return 'const RadialGradient' + args([v('gradientCenter') !== 'center' && `center: Alignment.${v('gradientCenter')}`, `radius: ${number(v('gradientRadius') as number)}`, colors, positions]);
  }
  // The angle turns a left-to-right gradient clockwise, in degrees like the reference.
  const angle = v('gradientAngle') as number;
  const radians = Math.round((((angle - 90) * Math.PI) / 180) * 1e6) / 1e6;
  return (radians === 0 ? 'const LinearGradient' : 'LinearGradient') + args([
    'begin: Alignment.topCenter', 'end: Alignment.bottomCenter',
    colors, positions,
    radians !== 0 && `transform: GradientRotation(${number(radians)})`,
  ]);
}

function pageFile(context: Context, page: Page, className: string): string {
  const params = page.params ?? [];
  // Parameters are fields of the widget: a stateful page reads them through `widget.`, so it is rendered again if it turns out stateless.
  const render = (prefix: string) => {
    context.page = page;
    context.place = page.name;
    context.state = freshState();
    context.params = prefix;
    nameFields(context.document, page, context.state);
    addBlockMethods(context, page.actionBlocks);
    return renderPage(context, page);
  };
  let rendered = render('widget.');
  const stateful = Boolean(rendered.state.fields.length || page.state?.length || rendered.state.mutates || rendered.onLoad.lines.length);
  if (!stateful) rendered = render('');
  const { scaffold, onLoad } = rendered;
  const { fields, disposals } = rendered.state;
  const buildMethod = [
    '  @override',
    '  Widget build(BuildContext context) {',
    `    return ${indent(scaffold, 2).trimStart()};`,
    '  }',
  ];
  const header = [
    ...imports(context, '../components/'),
    `/// ${page.name.replace(/\s+/g, ' ')} (${page.route})`,
  ];
  const constructor = params.length
    ? [`  const ${className}({`, '    super.key,', ...params.map((param) => `    this.${param.name} = ${valueCode(context.document, param.initial, param.type)},`), '  });']
    : [`  const ${className}({super.key});`];
  const members = [
    ...constructor,
    '',
    `  static const routeName = ${dartString(page.route)};`,
    ...(params.length ? [
      '',
      '  /// Builds the page from route arguments or URL query values; a missing or invalid value uses the default.',
      `  factory ${className}.fromArguments(Map<String, Object?> args) => ${className}(`,
      ...params.map((param) => `    ${param.name}: ${argumentRead(context.document, param)},`),
      '  );',
      '',
      ...params.map((param) => `  final ${typeCode(context.document, param.type)} ${param.name};`),
    ] : []),
  ];
  const variables = stateFields(context.document, page.state);
  if (!stateful) {
    return [
      ...header,
      `class ${className} extends StatelessWidget {`,
      ...members,
      '',
      ...buildMethod,
      '}',
      '',
    ].join('\n');
  }
  // Page state variables and input widget values live in the page's State, as plain Flutter fields.
  return [
    ...header,
    `class ${className} extends StatefulWidget {`,
    ...members,
    '',
    '  @override',
    `  State<${className}> createState() => _${className}State();`,
    '}',
    '',
    `class _${className}State extends State<${className}> {`,
    ...variables.map((line) => `  ${line}`),
    ...fields.map((field) => `  ${field}`),
    '',
    ...(onLoad.lines.length || rendered.state.starts.length ? [
      '  @override',
      '  void initState() {',
      '    super.initState();',
      ...rendered.state.starts.map((line) => indent(line, 2)),
      ...(onLoad.lines.length ? [
        `    WidgetsBinding.instance.addPostFrameCallback((_)${onLoad.awaits ? ' async' : ''} {`,
        '      if (!mounted) return;',
        indent(onLoad.lines.join('\n'), 3),
        '    });',
      ] : []),
      '  }',
      '',
    ] : []),
    ...(disposals.length ? ['  @override', '  void dispose() {', ...disposals.map((line) => `    ${line}`), '    super.dispose();', '  }', ''] : []),
    ...buildMethod,
    '}',
    '',
  ].join('\n');
}

/** Rebuild when the shared state this code reads changes. */
const listening = (document: BuilderDocument, state: PageState, code: string) => {
  const sources = [...(state.listensToApp ? ['AppState.instance'] : []), ...(state.listensToAuth ? ['AuthSession.instance'] : [])];
  if (!sources.length) return code;
  const manager = stateManagementOf(document);
  const auth = state.listensToAuth ? 'ListenableBuilder' + args(['listenable: AuthSession.instance', `builder: (context, _) => ${code}`]) : code;
  if (manager === 'getx' && state.listensToApp) return `GetBuilder<AppState>(init: AppState.instance, builder: (state) => ${auth})`;
  if (manager === 'riverpod' && state.listensToApp) return `Consumer(builder: (context, ref, child) { ref.watch(AppState.appStateProvider); return ${auth}; })`;
  if ((manager === 'bloc' || manager === 'cubit') && state.listensToApp) return `BlocBuilder<AppState, int>(bloc: AppState.instance, builder: (context, state) => ${auth})`;
  if (state.listensToApp && state.listensToAuth) return 'ListenableBuilder' + args([`listenable: Listenable.merge([AppState.instance, AuthSession.instance])`, `builder: (context, _) => ${code}`]);
  return 'ListenableBuilder' + args([`listenable: ${sources.length > 1 ? `Listenable.merge([${sources.join(', ')}])` : sources[0]}`, `builder: (context, _) => ${code}`]);
};

/** The page's Scaffold expression and On page load statements, for the current parameter prefix. */
function renderPage(context: Context, page: Page) {
  const root = context.document.widgets[page.rootId];
  const v = (name: string) => value(root, name);
  const bodyId = bodyOf(context.document, page.rootId);
  const part = (type: string) => root.children.find((id) => context.document.widgets[id]?.type === type);
  const [fab, drawer, endDrawer, bottomBar] = [part('FloatingActionButton'), part('Drawer'), part('EndDrawer'), part('BottomBar')];
  // With a drawer, each part builds in a Builder so drawer actions find this page's Scaffold from their context.
  const scoped = (code: string) => (drawer || endDrawer ? `Builder(builder: (context) => ${code})` : code);
  let body = bodyId ? scoped(build(context, bodyId)) : undefined;
  if (body && v('safeArea')) body = `SafeArea(child: ${body})`;
  const barActions = root.children.filter((id) => context.document.widgets[id]?.type === 'AppBarAction');
  const location = fab ? value(context.document.widgets[fab], 'location') as string : undefined;
  let scaffold = 'Scaffold' + args([
    `key: const ValueKey(${dartString(`vf:${page.rootId}`)})`,
    v('backgroundColor') !== null && `backgroundColor: ${dartColor(v('backgroundColor') as string)}`,
    v('showAppBar') === true && `appBar: AppBar${args([
      `title: Text(${translated(context, root, 'appBarTitle')})`,
      v('appBarDefaultButton') === false && 'automaticallyImplyLeading: false',
      v('appBarCenterTitle') === true && 'centerTitle: true',
      v('appBarColor') !== null && `backgroundColor: ${dartColor(v('appBarColor') as string)}`,
      v('appBarForegroundColor') !== null && `foregroundColor: ${dartColor(v('appBarForegroundColor') as string)}`,
      v('appBarElevation') !== null && `elevation: ${number(v('appBarElevation') as number)}`,
      barActions.length > 0 && `actions: [${barActions.map((id) => scoped(build(context, id))).join(', ')}]`,
    ])}`,
    body && `body: ${body}`,
    fab && `floatingActionButton: ${scoped(build(context, fab))}`,
    bottomBar && `bottomNavigationBar: ${scoped(build(context, bottomBar))}`,
    location && location !== 'endFloat' && `floatingActionButtonLocation: FloatingActionButtonLocation.${location}`,
    drawer && `drawer: ${build(context, drawer)}`,
    endDrawer && `endDrawer: ${build(context, endDrawer)}`,
  ]);
  // On page load runs once after the first frame, like the reference, so it can show dialogs and snack bars.
  const onLoad = actionStatements(context, page.actions?.onLoad ?? []);
  // App lifecycle events run while the page is in the widget tree.
  const events = (['onResume', 'onPause'] as const).filter((event) => page.actions?.[event]?.length);
  if (events.length) {
    const listeners = events.map((event) => `${event}: ${callback(actionStatements(context, page.actions![event]))}`);
    context.state.fields.push(`late final AppLifecycleListener _lifecycle;`);
    context.state.disposals.push('_lifecycle.dispose();');
    context.state.starts.push(`_lifecycle = AppLifecycleListener${args(listeners)};`);
  }
  // Pages that show app state or the signed-in user rebuild when they change.
  scaffold = listening(context.document, context.state, scaffold);
  return { scaffold, onLoad, state: context.state };
}

/** A page behind the sign-in gate, when it requires sign-in. */
function gated(document: BuilderDocument, names: Map<string, { className: string }>, page: Page, code: string): string {
  const signIn = document.pages.find((candidate) => candidate.id === document.backend?.signInPage);
  if (!page.requiresSignIn || !signIn) return code;
  const own = `signIn: ${names.get(signIn.id)!.className}(), child: `;
  return code.startsWith('const ') ? `const AuthGate(${own}${code.slice('const '.length)})` : `AuthGate(${own.replace('signIn: ', 'signIn: const ')}${code})`;
}

/** Imports for a page or component file: Flutter, then the API client, app state and placed components. */
function imports(context: Context, componentDir: string): string[] {
  context.state.supportFiles.forEach((file) => context.supportFiles.add(file));
  const { usesApi, usesApp, usesAuth, usesKeepAlive, usesResponsive, usesBlocks, usesDividers, usesVectors, usesImageFilter, usesBadges, usesCharts, usesTooltips, usesProgress, usesCounts, usesCreditCard, usesMediaDisplay, usesLottie, usesRive, usesRatings, usesMath, usesTimers, usesFlipCards, usesExpandables, usesNavBar, usesTabs, usesHaptics, usesMethodChannels, customFiles, components } = context.state;
  const { page } = context;
  const component = page.component ? context.document.components?.find((entry) => entry.id === page.id) : undefined;
  const manager = stateManagementOf(context.document);
  const usesTypes = context.state.usesTypes || [...(page.state ?? []), ...(page.params ?? []), ...[...(component?.callbacks ?? []), ...(component?.builders ?? [])].flatMap((entry) => entry.params ?? [])].some((variable) => isCustomType(variable.type));
  const own = [
    ...(usesApp && manager === 'getx' ? ["import 'package:get/get.dart';"] : []),
    ...(usesApp && manager === 'riverpod' ? ["import 'package:flutter_riverpod/flutter_riverpod.dart';"] : []),
    ...(usesApp && (manager === 'bloc' || manager === 'cubit') ? ["import 'package:flutter_bloc/flutter_bloc.dart';"] : []),
    ...(usesBlocks ? ["import '../action_blocks.dart';"] : []),
    ...(usesApi ? ["import '../api_calls.dart';"] : []),
    ...(themeColorReads > 0 ? ["import '../app_colors.dart';"] : []),
    ...(usesBadges ? ["import '../badges.dart';"] : []),
    ...(usesCharts ? ["import '../charts.dart';"] : []),
    ...(usesCounts ? ["import '../count_controls.dart';"] : []),
    ...(usesCreditCard ? ["import '../credit_card_form.dart';"] : []),
    ...(usesMediaDisplay ? ["import '../media_display.dart';"] : []),
    ...(usesLottie ? ["import '../lottie_animation.dart';"] : []),
    ...(usesRive ? ["import '../rive_animation.dart';"] : []),
    ...(usesTypes ? [TYPES_IMPORT] : []),
    ...(usesDividers ? ["import '../dividers.dart';"] : []),
    ...(usesVectors ? ["import '../vectors.dart';"] : []),
    ...(usesExpandables ? ["import '../expandables.dart';"] : []),
    ...(usesFlipCards ? ["import '../flip_cards.dart';"] : []),
    ...(usesApp ? ["import '../app_state.dart';"] : []),
    ...(usesAuth ? ["import '../auth_session.dart';"] : []),
    ...(context.state.usesEnvironment ? ["import '../environment.dart';"] : []),
    ...(usesKeepAlive ? ["import '../keep_alive.dart';"] : []),
    ...(usesNavBar ? ["import '../nav_bar.dart';"] : []),
    ...(usesProgress ? ["import '../progress_bars.dart';"] : []),
    ...(usesRatings ? ["import '../rating_bars.dart';"] : []),
    ...(usesResponsive ? ["import '../responsive.dart';"] : []),
    ...(usesTabs ? ["import '../tabs.dart';"] : []),
    ...(usesTimers ? ["import '../timers.dart';"] : []),
    ...(usesTooltips ? ["import '../tooltips.dart';"] : []),
    ...[...context.state.supportFiles].map((file) => `import '../${file}.dart';`).sort(),
    ...[...components].map((id) => `import '${componentDir}${context.componentNames.get(id)!.file}';`).sort(),
    // Pages and components sit two folders below lib/, where custom code files live.
    ...[...customFiles].map((file) => `import '../../${file}';`).sort(),
  ];
  const dart = [...(usesMath ? ["import 'dart:math' as math;"] : []), ...(usesImageFilter ? ["import 'dart:ui' show ImageFilter;"] : [])];
  const services = usesHaptics ? "import 'package:flutter/services.dart';" : usesMethodChannels ? "import 'package:flutter/services.dart' show MethodChannel, MissingPluginException, PlatformException;" : undefined;
  return [...(dart.length ? [...dart, ''] : []), "import 'package:flutter/material.dart';", ...(services ? [services] : []), '', ...(own.length ? [...own, ''] : [])];
}

/**
 * A component as a widget class whose constructor takes its parameters, each with its default.
 * It is a StatelessWidget unless it keeps state (its own variables, inputs or state updates).
 */
function componentFile(context: Context, component: Component, className: string): string {
  const render = (params: string) => {
    context.page = asPage(component);
    context.place = component.name;
    context.state = freshState();
    context.params = params;
    nameFields(context.document, context.page, context.state);
    addBlockMethods(context, component.actionBlocks);
    return build(context, component.rootId);
  };
  let body = render('widget.');
  const stateful = Boolean(context.state.fields.length || component.state?.length || context.state.mutates);
  if (!stateful) body = render('');
  const { fields, disposals } = context.state;
  body = listening(context.document, context.state, body);
  const params = component.params ?? [];
  const callbacks = component.callbacks ?? [];
  const slots = component.slots ?? [];
  const named = [...params.map((param) => `    this.${param.name} = ${valueCode(context.document, param.initial, param.type)},`), ...callbacks.map((entry) => `    this.${entry.name},`), ...slots.map((slot) => `    this.${slot},`), ...(component.builders ?? []).map((builder) => `    this.${builder.name},`)];
  const constructor = named.length ? `  const ${className}({\n    super.key,\n${named.join('\n')}\n  });` : `  const ${className}({super.key});`;
  const declarations = [
    ...params.map((param) => `  final ${typeCode(context.document, param.type)} ${param.name};`),
    // A callback runs the instance's actions; the component waits for them.
    ...callbacks.map((entry) => `  final Future<void> Function(${(entry.params ?? []).map((param) => `${typeCode(context.document, param.type)} ${param.name}`).join(', ')})? ${entry.name};`),
    // A child widget is the widget an instance supplies, built in the instance's page.
    ...slots.map((slot) => `  final Widget? ${slot};`),
    ...(component.builders ?? []).map((builder) => `  final Widget Function(${(builder.params ?? []).map((param) => `${typeCode(context.document, param.type)} ${param.name}`).join(', ')})? ${builder.name};`),
  ];
  const members = [constructor, ...(declarations.length ? ['', ...declarations] : [])];
  const buildMethod = ['  @override', '  Widget build(BuildContext context) {', `    return ${indent(body, 2).trimStart()};`, '  }'];
  const header = [...imports(context, ''), `/// Component ${component.name}`];
  if (!stateful) return [...header, `class ${className} extends StatelessWidget {`, ...members, '', ...buildMethod, '}', ''].join('\n');
  const variables = stateFields(context.document, component.state);
  return [
    ...header,
    `class ${className} extends StatefulWidget {`,
    ...members,
    '',
    '  @override',
    `  State<${className}> createState() => _${className}State();`,
    '}',
    '',
    `class _${className}State extends State<${className}> {`,
    ...variables.map((line) => `  ${line}`),
    ...fields.map((field) => `  ${field}`),
    ...(variables.length || fields.length ? [''] : []),
    ...(disposals.length ? ['  @override', '  void dispose() {', ...disposals.map((line) => `    ${line}`), '    super.dispose();', '  }', ''] : []),
    ...buildMethod,
    '}',
    '',
  ].join('\n');
}

/** The device storage key of a persisted app state variable. */
const persistedKey = (name: string) => dartString(`vibeforge.${name}`);
// A Color is saved as its 32-bit ARGB value.
const preferenceSetters: Record<VarType, string> = { String: 'setString', int: 'setInt', double: 'setDouble', bool: 'setBool', Color: 'setInt' };
/** Secure storage keeps text; each type reads back from it, null when the text does not fit. */
const secureParsers: Record<VarType, (text: string) => string> = {
  String: (text) => text,
  int: (text) => `int.tryParse(${text} ?? '')`,
  double: (text) => `double.tryParse(${text} ?? '')`,
  bool: (text) => `switch (${text}) { 'true' => true, 'false' => false, _ => null }`,
  Color: (text) => `switch (int.tryParse(${text} ?? '')) { final int value => Color(value), _ => null }`,
};

/**
 * App-wide state as a ChangeNotifier singleton; pages that show it listen for changes.
 * Persisted variables are read once, before the first page builds, and saved on every change: in shared_preferences,
 * or with Secure Persisted Fields in flutter_secure_storage, which takes over values an earlier plain build saved.
 */
function appStateFile(document: BuilderDocument): string {
  const manager = stateManagementOf(document);
  const all = document.appState ?? [];
  const constants = all.filter((variable) => variable.constant);
  const variables = all.filter((variable) => !variable.constant);
  const persisted = variables.filter((variable) => variable.persisted);
  const secure = Boolean(document.securePersisted) && persisted.length > 0;
  const changed = manager === 'native' || manager === 'provider' || manager === 'riverpod' ? 'notifyListeners();' : manager === 'getx' ? 'update();' : manager === 'bloc' ? 'add(const AppStateChanged());' : 'emit(state + 1);';
  const stateClass = manager === 'getx' ? 'GetxController' : manager === 'bloc' ? 'Bloc<AppStateEvent, int>' : manager === 'cubit' ? 'Cubit<int>' : 'ChangeNotifier';
  const declared = (variable: StateVariable) => typeCode(document, variable.type);
  const initialCode = (variable: StateVariable) => valueCode(document, variable.initial, variable.type);
  const textual = (variable: StateVariable) => (isEnumType(variable.type) ? '.name' : isDataType(variable.type) ? '.encode()' : undefined);
  const save = (variable: StateVariable) => textual(variable)
    ? `    ${secure ? '_save(' : '_preferences?.setString('}${persistedKey(variable.name)}, value${textual(variable)});`
    : secure
    ? `    _save(${persistedKey(variable.name)}, value${variable.type === 'String' ? '' : variable.type === 'Color' ? '.toARGB32().toString()' : '.toString()'});`
    : `    _preferences?.${preferenceSetters[variable.type]}(${persistedKey(variable.name)}, value${variable.type === 'Color' ? '.toARGB32()' : ''});`;
  const members = variables.flatMap((variable) => {
    const field = `_${variable.name}`;
    return [
      '',
      `  ${declared(variable)} ${field} = ${initialCode(variable)};`,
      `  ${declared(variable)} get ${variable.name} => ${field};`,
      `  set ${variable.name}(${declared(variable)} value) {`,
      `    if (value == ${field}) return;`,
      `    ${field} = value;`,
      ...(variable.persisted ? [save(variable)] : []),
      `    ${changed}`,
      '  }',
    ];
  });
  // A saved custom value that no longer fits its type, such as a removed enum value, keeps the initial value.
  const restored = (variable: StateVariable, text: string) => (isEnumType(variable.type) ? `${declared(variable)}.values.asNameMap()[${text}]` : `${declared(variable)}.decode(${text})`);
  const start = [
    '',
    '  /// Read the persisted values saved on this device. Runs once; the app waits for it before showing a page.',
    '  /// When device storage is unavailable, the initial values are kept and changes are not saved.',
    '  Future<void> initializePersistedState() => _loading ??= _load();',
  ];
  const fail = [
    '    } catch (error) {',
    "      debugPrint('Persisted app state could not be read: $error');",
    '    }',
    `    ${changed}`,
    '  }',
  ];
  const plainLoading = [
    '',
    '  SharedPreferences? _preferences;',
    '  Future<void>? _loading;',
    ...start,
    '',
    '  Future<void> _load() async {',
    '    try {',
    '      final preferences = await SharedPreferences.getInstance();',
    ...persisted.flatMap((variable) => textual(variable) ? [
      `      final ${variable.name} = ${restored(variable, `preferences.get(${persistedKey(variable.name)})`)};`,
      `      if (${variable.name} != null) _${variable.name} = ${variable.name};`,
    ] : [
      `      final ${variable.name} = preferences.get(${persistedKey(variable.name)});`,
      variable.type === 'Color'
        ? `      if (${variable.name} is int) _${variable.name} = Color(${variable.name});`
        : `      if (${variable.name} is ${variable.type}) _${variable.name} = ${variable.name};`,
    ]),
    '      _preferences = preferences;',
    ...fail,
  ];
  const secureLoading = [
    '',
    '  static const _secure = FlutterSecureStorage();',
    '  bool _saving = false;',
    '  Future<void>? _loading;',
    ...start,
    '',
    '  Future<void> _load() async {',
    '    try {',
    '      SharedPreferences? plain;',
    '      try {',
    '        plain = await SharedPreferences.getInstance();',
    '      } catch (_) {',
    '        // Nothing to take over from plain preferences.',
    '      }',
    ...persisted.flatMap((variable) => {
      const read = `await _restore(${persistedKey(variable.name)}, plain)`;
      if (textual(variable)) return [`      final ${variable.name} = ${restored(variable, read)};`, `      if (${variable.name} != null) _${variable.name} = ${variable.name};`];
      return variable.type === 'String'
        ? [`      final ${variable.name} = ${read};`, `      if (${variable.name} != null) _${variable.name} = ${variable.name};`]
        : [`      final ${variable.name} = ${secureParsers[variable.type](read)};`, `      if (${variable.name} != null) _${variable.name} = ${variable.name};`];
    }),
    '      _saving = true;',
    ...fail,
    '',
    '  /// The saved text of a key. A value an earlier build kept in plain preferences moves into secure storage.',
    '  Future<String?> _restore(String key, SharedPreferences? plain) async {',
    '    final saved = await _secure.read(key: key);',
    '    if (saved != null) return saved;',
    '    final earlier = plain?.get(key);',
    '    if (earlier == null) return null;',
    '    await _secure.write(key: key, value: earlier.toString());',
    '    await plain!.remove(key);',
    '    return earlier.toString();',
    '  }',
    '',
    '  void _save(String key, String value) {',
    '    if (_saving) _secure.write(key: key, value: value);',
    '  }',
    '',
    '  void _forget(String key) {',
    '    if (_saving) _secure.delete(key: key);',
    '  }',
  ];
  const forget = (variable: StateVariable) => secure
    ? `    _forget(${persistedKey(variable.name)});`
    : `    _preferences?.remove(${persistedKey(variable.name)});`;
  return [
    // Color lives in dart:ui; foundation does not export it.
    ...(all.some((variable) => namesColor(document, variable.initial, variable.type)) ? ["import 'dart:ui' show Color;", ''] : []),
    ...(manager === 'native' || manager === 'provider' || manager === 'riverpod' ? ["import 'package:flutter/foundation.dart';"] : []),
    ...(manager === 'getx' ? ["import 'package:get/get.dart';"] : []),
    ...(manager === 'bloc' || manager === 'cubit' ? ["import 'package:flutter_bloc/flutter_bloc.dart';"] : []),
    ...(manager === 'riverpod' ? ["import 'package:flutter_riverpod/legacy.dart';"] : []),
    ...(secure ? ["import 'package:flutter_secure_storage/flutter_secure_storage.dart';"] : []),
    ...(persisted.length ? ["import 'package:shared_preferences/shared_preferences.dart';"] : []),
    ...(all.some((variable) => isEnumType(variable.type) || isDataType(variable.type)) ? ['', "import 'data_types.dart' as data_types;"] : []),
    '',
    ...(manager === 'bloc' ? ['sealed class AppStateEvent { const AppStateEvent(); }', 'final class AppStateChanged extends AppStateEvent { const AppStateChanged(); }', ''] : []),
    `/// App state for ${document.appName.replace(/\s+/g, ' ')}, shared by every page.`,
    `class AppState extends ${stateClass} {`,
    ...(manager === 'bloc' ? ['  AppState._() : super(0) {', '    on<AppStateChanged>((event, emit) => emit(state + 1));', '  }'] : manager === 'cubit' ? ['  AppState._() : super(0);'] : ['  AppState._();']),
    '',
    '  static final instance = AppState._();',
    ...(manager === 'riverpod' ? ['', '  static final appStateProvider = ChangeNotifierProvider<AppState>((ref) => AppState.instance);'] : []),
    ...(constants.length ? ['', ...constants.map((variable) => `  static const ${declared(variable)} ${variable.name} = ${constantCode(document, variable.initial, variable.type)};`)] : []),
    ...(persisted.length ? (secure ? secureLoading : plainLoading) : []),
    ...members,
    '',
    `  /// Restore every value to its initial value${persisted.length ? ' and forget the persisted values' : ''}.`,
    '  void reset() {',
    ...variables.map((variable) => `    _${variable.name} = ${initialCode(variable)};`),
    ...persisted.map(forget),
    `    ${changed}`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/** The reference Flippable Card: front and back, horizontal or vertical turn, duration and flip on tap. */
const flipCardsFile = "import 'dart:math' as math;\n\nimport 'package:flutter/material.dart';\n\n/// A card that turns over in 3D between [front] and [back], horizontally or vertically. It keeps the\n/// size of the larger side and the state of both. With [flipOnTap] a tap turns it; [FlipCardState.flip]\n/// turns it from code.\nclass FlipCard extends StatefulWidget {\n  const FlipCard({\n    super.key,\n    required this.front,\n    required this.back,\n    this.vertical = false,\n    this.duration = const Duration(milliseconds: 400),\n    this.flipOnTap = true,\n  });\n\n  final Widget front;\n  final Widget back;\n  final bool vertical;\n  final Duration duration;\n  final bool flipOnTap;\n\n  @override\n  State<FlipCard> createState() => FlipCardState();\n}\n\nclass FlipCardState extends State<FlipCard> with SingleTickerProviderStateMixin {\n  late final AnimationController _controller = AnimationController(vsync: this, duration: widget.duration);\n  bool _back = false;\n\n  /// Whether the card is turning to, or showing, its back.\n  bool get showsBack => _back;\n\n  void flip() {\n    _back = !_back;\n    _back ? _controller.forward() : _controller.reverse();\n  }\n\n  @override\n  void didUpdateWidget(FlipCard oldWidget) {\n    super.didUpdateWidget(oldWidget);\n    _controller.duration = widget.duration;\n  }\n\n  @override\n  void dispose() {\n    _controller.dispose();\n    super.dispose();\n  }\n\n  Matrix4 _turn(double angle) => widget.vertical ? Matrix4.rotationX(angle) : Matrix4.rotationY(angle);\n\n  @override\n  Widget build(BuildContext context) {\n    final card = AnimatedBuilder(\n      animation: _controller,\n      builder: (context, _) {\n        final angle = _controller.value * math.pi;\n        final back = angle > math.pi / 2;\n        final perspective = Matrix4.identity()..setEntry(3, 2, 0.001);\n        return Transform(\n          alignment: Alignment.center,\n          transform: perspective..multiply(_turn(angle)),\n          child: IndexedStack(\n            alignment: Alignment.center,\n            index: back ? 1 : 0,\n            children: [\n              widget.front,\n              Transform(alignment: Alignment.center, transform: _turn(math.pi), child: widget.back),\n            ],\n          ),\n        );\n      },\n    );\n    if (!widget.flipOnTap) return card;\n    return GestureDetector(behavior: HitTestBehavior.opaque, onTap: flip, child: card);\n  }\n}\n";

/** The reference Expandable: header, collapsed and expanded views, toggles, background, header alignment and icon. */
const expandablesFile = "import 'package:flutter/material.dart';\n\n/// A [header] above a [collapsed] or [expanded] view, cross-faded when toggled by the icon, the header\n/// (with [tapHeaderToToggle]) or the body (with [tapBodyToToggle]).\nclass ExpandableSection extends StatefulWidget {\n  const ExpandableSection({\n    super.key,\n    required this.header,\n    required this.collapsed,\n    required this.expanded,\n    this.initiallyExpanded = false,\n    this.tapHeaderToToggle = true,\n    this.tapBodyToToggle = false,\n    this.backgroundColor,\n    this.headerAlignment = Alignment.centerLeft,\n    this.showIcon = true,\n    this.iconSize = 24.0,\n    this.iconColor,\n  });\n\n  final Widget header;\n  final Widget collapsed;\n  final Widget expanded;\n  final bool initiallyExpanded;\n  final bool tapHeaderToToggle;\n  final bool tapBodyToToggle;\n  final Color? backgroundColor;\n  final Alignment headerAlignment;\n  final bool showIcon;\n  final double iconSize;\n  final Color? iconColor;\n\n  @override\n  State<ExpandableSection> createState() => ExpandableSectionState();\n}\n\nclass ExpandableSectionState extends State<ExpandableSection> {\n  static const duration = Duration(milliseconds: 200);\n  late bool _expanded = widget.initiallyExpanded;\n\n  bool get isExpanded => _expanded;\n\n  void toggle() => setState(() => _expanded = !_expanded);\n\n  @override\n  Widget build(BuildContext context) {\n    Widget header = Row(\n      children: [\n        Expanded(child: Align(alignment: widget.headerAlignment, child: widget.header)),\n        if (widget.showIcon)\n          IconButton(\n            onPressed: toggle,\n            tooltip: _expanded ? 'Collapse' : 'Expand',\n            iconSize: widget.iconSize,\n            color: widget.iconColor,\n            icon: AnimatedRotation(turns: _expanded ? 0.5 : 0, duration: duration, child: const Icon(Icons.expand_more)),\n          ),\n      ],\n    );\n    if (widget.tapHeaderToToggle) {\n      header = GestureDetector(behavior: HitTestBehavior.opaque, onTap: toggle, child: header);\n    }\n    Widget body = AnimatedCrossFade(\n      firstChild: widget.collapsed,\n      secondChild: widget.expanded,\n      crossFadeState: _expanded ? CrossFadeState.showSecond : CrossFadeState.showFirst,\n      duration: duration,\n      sizeCurve: Curves.easeInOut,\n    );\n    if (widget.tapBodyToToggle) {\n      body = GestureDetector(behavior: HitTestBehavior.opaque, onTap: toggle, child: body);\n    }\n    return Semantics(\n      expanded: _expanded,\n      child: ColoredBox(\n        color: widget.backgroundColor ?? const Color(0x00000000),\n        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [header, body]),\n      ),\n    );\n  }\n}\n";

/** The reference Timer: countdown or count-up with an end, display formats, and start, stop and reset. */
const timersFile = "import 'dart:async';\n\nimport 'package:flutter/material.dart';\n\n/// The time of one Timer widget in milliseconds. A countdown ends at zero; a count-up ends at [endMs],\n/// or runs on without one. [start] does nothing while running or after the end until [reset];\n/// [stop] keeps the current time.\nclass TimerController extends ChangeNotifier {\n  TimerController({this.initialMs = 0, this.countDown = true, this.endMs, this.tick = const Duration(milliseconds: 100)})\n    : _ms = initialMs;\n\n  final int initialMs;\n  final bool countDown;\n  final int? endMs;\n\n  /// How often the time advances: 10 ms when hundredths are shown, otherwise 100 ms.\n  final Duration tick;\n\n  int _ms;\n  int get ms => _ms;\n  Timer? _ticker;\n  bool get isRunning => _ticker != null;\n\n  /// Set by the [CountTimer] showing this controller.\n  VoidCallback? onEnd;\n\n  int? get _end => countDown ? 0 : endMs;\n  bool get _ended {\n    final end = _end;\n    return end != null && (countDown ? _ms <= end : _ms >= end);\n  }\n\n  void start() {\n    if (_ticker != null || _ended) return;\n    final base = _ms;\n    _ticker = Timer.periodic(tick, (timer) {\n      final step = timer.tick * tick.inMilliseconds;\n      _ms = countDown ? base - step : base + step;\n      final end = _end;\n      final finished = end != null && (countDown ? _ms <= end : _ms >= end);\n      if (finished) {\n        _ms = end;\n        timer.cancel();\n        _ticker = null;\n      }\n      notifyListeners();\n      if (finished) onEnd?.call();\n    });\n    notifyListeners();\n  }\n\n  void stop() {\n    if (_ticker == null) return;\n    _ticker!.cancel();\n    _ticker = null;\n    notifyListeners();\n  }\n\n  void reset() {\n    _ticker?.cancel();\n    _ticker = null;\n    _ms = initialMs;\n    notifyListeners();\n  }\n\n  @override\n  void dispose() {\n    _ticker?.cancel();\n    super.dispose();\n  }\n}\n\n/// [ms] as text in a display format: HH:mm:ss, mm:ss or ss, each optionally with .SS hundredths. The\n/// first unit holds the whole time, so mm:ss shows 75:00 for 75 minutes.\nString formatTimer(int ms, String format) {\n  final total = ms < 0 ? 0 : ms;\n  String two(int value) => value.toString().padLeft(2, '0');\n  final hundredths = format.endsWith('.SS') ? '.${two(total ~/ 10 % 100)}' : '';\n  final base = format.replaceAll('.SS', '');\n  final text = switch (base) {\n    'HH:mm:ss' => '${two(total ~/ 3600000)}:${two(total ~/ 60000 % 60)}:${two(total ~/ 1000 % 60)}',\n    'mm:ss' => '${two(total ~/ 60000)}:${two(total ~/ 1000 % 60)}',\n    _ => two(total ~/ 1000),\n  };\n  return text + hundredths;\n}\n\n/// Shows a [TimerController]'s time and runs [onEnd] when it ends.\nclass CountTimer extends StatefulWidget {\n  const CountTimer({super.key, required this.controller, this.format = 'mm:ss', this.style, this.onEnd});\n\n  final TimerController controller;\n  final String format;\n  final TextStyle? style;\n  final VoidCallback? onEnd;\n\n  @override\n  State<CountTimer> createState() => _CountTimerState();\n}\n\nclass _CountTimerState extends State<CountTimer> {\n  @override\n  void initState() {\n    super.initState();\n    widget.controller.onEnd = _ended;\n  }\n\n  @override\n  void didUpdateWidget(CountTimer old) {\n    super.didUpdateWidget(old);\n    if (old.controller != widget.controller) {\n      if (old.controller.onEnd == _ended) old.controller.onEnd = null;\n      widget.controller.onEnd = _ended;\n    }\n  }\n\n  @override\n  void dispose() {\n    if (widget.controller.onEnd == _ended) widget.controller.onEnd = null;\n    super.dispose();\n  }\n\n  void _ended() => widget.onEnd?.call();\n\n  @override\n  Widget build(BuildContext context) => ListenableBuilder(\n    listenable: widget.controller,\n    builder: (context, _) => Text(formatTimer(widget.controller.ms, widget.format), style: widget.style),\n  );\n}\n";

/** The reference Count Button: limits, step, icons, count text style and container settings. */
const countControlsFile = "import 'dart:math' as math;\n\nimport 'package:flutter/material.dart';\n\n/// A count between decrement and increment buttons. A button is disabled at its limit, and a step past\n/// a limit stops at the limit.\nclass CountControl extends StatelessWidget {\n  const CountControl({\n    super.key,\n    required this.count,\n    required this.onChanged,\n    this.step = 1,\n    this.min,\n    this.max,\n    this.decrementIcon = Icons.remove,\n    this.incrementIcon = Icons.add,\n    this.iconSize = 24.0,\n    this.iconColor = const Color(0xFF1D1B20),\n    this.disabledIconColor = const Color(0x611D1B20),\n    this.textColor = const Color(0xFF1D1B20),\n    this.fontSize = 16.0,\n    this.fontWeight = FontWeight.w400,\n    this.circle = false,\n    this.width = 160.0,\n    this.height = 50.0,\n    this.fillColor = const Color(0xFFFFFFFF),\n    this.borderColor = const Color(0xFF79747E),\n    this.borderRadius = 8.0,\n    this.borderWidth = 1.0,\n    this.elevation = 0.0,\n  });\n\n  final int count;\n  final ValueChanged<int> onChanged;\n  final int step;\n  final int? min;\n  final int? max;\n  final IconData decrementIcon;\n  final IconData incrementIcon;\n  final double iconSize;\n  final Color iconColor;\n  final Color disabledIconColor;\n  final Color textColor;\n  final double fontSize;\n  final FontWeight fontWeight;\n  final bool circle;\n  final double width;\n  final double height;\n  final Color fillColor;\n  final Color borderColor;\n  final double borderRadius;\n  final double borderWidth;\n  final double elevation;\n\n  @override\n  Widget build(BuildContext context) {\n    final lower = min;\n    final upper = max;\n    final canDecrement = lower == null || count > lower;\n    final canIncrement = upper == null || count < upper;\n    final side = borderWidth > 0 ? BorderSide(color: borderColor, width: borderWidth) : BorderSide.none;\n    Widget button(IconData icon, String tooltip, VoidCallback? onPressed) => IconButton(\n      onPressed: onPressed,\n      tooltip: tooltip,\n      icon: Icon(icon),\n      iconSize: iconSize,\n      color: iconColor,\n      disabledColor: disabledIconColor,\n    );\n    return Material(\n      color: fillColor,\n      elevation: elevation,\n      shape: circle ? CircleBorder(side: side) : RoundedRectangleBorder(borderRadius: BorderRadius.circular(borderRadius), side: side),\n      clipBehavior: Clip.antiAlias,\n      child: SizedBox(\n        width: width,\n        height: height,\n        child: Row(\n          mainAxisAlignment: MainAxisAlignment.spaceBetween,\n          children: [\n            button(decrementIcon, 'Decrease', canDecrement ? () => onChanged(lower == null ? count - step : math.max(count - step, lower)) : null),\n            Flexible(\n              child: Text(\n                '$count',\n                maxLines: 1,\n                overflow: TextOverflow.ellipsis,\n                style: TextStyle(color: textColor, fontSize: fontSize, fontWeight: fontWeight),\n              ),\n            ),\n            button(incrementIcon, 'Increase', canIncrement ? () => onChanged(upper == null ? count + step : math.min(count + step, upper)) : null),\n          ],\n        ),\n      ),\n    );\n  }\n}\n";

/** The reference Rating Bar: icon count, icon, colors, padding, axis, fractional display and tap to rate. */
const ratingBarsFile = "import 'package:flutter/material.dart';\n\n/// A row or column of icons filled up to [rating], including part of an icon for a fraction. With\n/// [onChanged] each icon is a button that sets the rating to its position.\nclass IconRatingBar extends StatelessWidget {\n  const IconRatingBar({\n    super.key,\n    required this.rating,\n    this.onChanged,\n    this.count = 5,\n    this.icon = Icons.star_rounded,\n    this.size = 24.0,\n    this.ratedColor = const Color(0xFFFFA000),\n    this.unratedColor = const Color(0xFFE0E0E0),\n    this.padding = 0.0,\n    this.vertical = false,\n  });\n\n  final double rating;\n  final ValueChanged<double>? onChanged;\n  final int count;\n  final IconData icon;\n  final double size;\n  final Color ratedColor;\n  final Color unratedColor;\n  final double padding;\n  final bool vertical;\n\n  @override\n  Widget build(BuildContext context) {\n    final change = onChanged;\n    return Semantics(\n      label: 'Rating',\n      value: '${rating % 1 == 0 ? rating.toInt() : rating} of $count',\n      child: Flex(\n        direction: vertical ? Axis.vertical : Axis.horizontal,\n        mainAxisSize: MainAxisSize.min,\n        children: [\n          for (var index = 0; index < count; index++)\n            Padding(\n              padding: EdgeInsets.all(padding),\n              child: Semantics(\n                button: change != null,\n                selected: rating >= index + 1,\n                label: '${index + 1}',\n                child: GestureDetector(\n                  behavior: HitTestBehavior.opaque,\n                  onTap: change == null ? null : () => change((index + 1).toDouble()),\n                  child: Stack(\n                    children: [\n                      Icon(icon, size: size, color: unratedColor),\n                      ClipRect(\n                        child: Align(\n                          alignment: AlignmentDirectional.centerStart,\n                          widthFactor: (rating - index).clamp(0.0, 1.0),\n                          child: Icon(icon, size: size, color: ratedColor),\n                        ),\n                      ),\n                    ],\n                  ),\n                ),\n              ),\n            ),\n        ],\n      ),\n    );\n  }\n}\n";

/** The reference Progress Bar: circular or linear with start angle, stroke cap, end radius, center text and fill animation. */
/** The reference line Chart: a painted series with an area fill and a touch tooltip, in one generated widget. */
const tabsFile = "import 'package:flutter/material.dart';\n\n/// Tabs over their views: a [TabBar] with one tab per child, and under it the\n/// selected tab's view. Without [viewHeight] the views area takes the height\n/// of the selected view; with it, the views are a swipeable [TabBarView].\nclass TabsView extends StatefulWidget {\n  const TabsView({\n    super.key,\n    required this.labels,\n    required this.children,\n    this.initialIndex = 0,\n    this.isScrollable = false,\n    this.labelStyle,\n    this.labelColor,\n    this.unselectedLabelColor,\n    this.indicatorColor,\n    this.indicatorWeight = 2.0,\n    this.indicatorSize = TabBarIndicatorSize.tab,\n    this.dividerColor,\n    this.viewSpacing = 0.0,\n    this.viewHeight,\n  });\n\n  final List<String> labels;\n  final List<Widget> children;\n  final int initialIndex;\n  final bool isScrollable;\n  final TextStyle? labelStyle;\n  final Color? labelColor;\n  final Color? unselectedLabelColor;\n  final Color? indicatorColor;\n  final double indicatorWeight;\n  final TabBarIndicatorSize indicatorSize;\n  final Color? dividerColor;\n  final double viewSpacing;\n  final double? viewHeight;\n\n  @override\n  State<TabsView> createState() => _TabsViewState();\n}\n\nclass _TabsViewState extends State<TabsView> with TickerProviderStateMixin {\n  late TabController _controller = _create(widget.initialIndex);\n\n  TabController _create(int index) {\n    final length = widget.children.length;\n    return TabController(\n      length: length,\n      initialIndex: length == 0 ? 0 : index.clamp(0, length - 1),\n      vsync: this,\n    )..addListener(_changed);\n  }\n\n  void _changed() {\n    if (mounted) setState(() {});\n  }\n\n  @override\n  void didUpdateWidget(TabsView oldWidget) {\n    super.didUpdateWidget(oldWidget);\n    // A hot reload that adds or removes a tab needs a controller of the new\n    // length; the selected tab is kept where it still exists.\n    if (oldWidget.children.length != widget.children.length) {\n      final index = _controller.index;\n      _controller\n        ..removeListener(_changed)\n        ..dispose();\n      _controller = _create(index);\n    }\n  }\n\n  @override\n  void dispose() {\n    _controller.removeListener(_changed);\n    _controller.dispose();\n    super.dispose();\n  }\n\n  @override\n  Widget build(BuildContext context) {\n    if (widget.children.isEmpty) return const SizedBox.shrink();\n    final tabBar = TabBar(\n      controller: _controller,\n      isScrollable: widget.isScrollable,\n      tabAlignment: widget.isScrollable ? TabAlignment.start : null,\n      labelStyle: widget.labelStyle,\n      unselectedLabelStyle: widget.labelStyle,\n      labelColor: widget.labelColor,\n      unselectedLabelColor: widget.unselectedLabelColor,\n      indicatorColor: widget.indicatorColor,\n      indicatorWeight: widget.indicatorWeight,\n      indicatorSize: widget.indicatorSize,\n      dividerColor: widget.dividerColor,\n      tabs: [\n        for (var index = 0; index < widget.children.length; index++)\n          Tab(\n            text: index < widget.labels.length\n                ? widget.labels[index]\n                : 'Tab ${index + 1}',\n          ),\n      ],\n    );\n    final height = widget.viewHeight;\n    final views = height == null\n        ? KeyedSubtree(\n            key: ValueKey(_controller.index),\n            child: widget.children[_controller.index],\n          )\n        : SizedBox(\n            height: height,\n            child: TabBarView(\n              controller: _controller,\n              children: widget.children,\n            ),\n          );\n    return Column(\n      mainAxisSize: MainAxisSize.min,\n      crossAxisAlignment: CrossAxisAlignment.stretch,\n      children: [\n        tabBar,\n        if (widget.viewSpacing > 0) SizedBox(height: widget.viewSpacing),\n        views,\n      ],\n    );\n  }\n}\n";

/**
 * The theme colors as a ThemeExtension with a light and a dark set, so a widget reading AppColors.of(context) follows
 * the theme mode. Colors are listed in the order the theme defines them.
 */
function appColorsFile(colors: { name: string; light: string; dark: string }[]): string {
  const value = (hex: string) => dartColor(hex).replace(/^const /, '');
  const set = (mode: 'light' | 'dark') => [`  static const ${mode} = AppColors(`, ...colors.map((entry) => `    ${entry.name}: ${value(entry[mode])},`), '  );'];
  return [
    "import 'package:flutter/material.dart';",
    '',
    '/// The app\'s theme colors, with a value for light and one for dark mode.',
    '/// Widgets read them with `AppColors.of(context)`, so they follow the theme mode.',
    '@immutable',
    'class AppColors extends ThemeExtension<AppColors> {',
    '  const AppColors({',
    ...colors.map((entry) => `    required this.${entry.name},`),
    '  });',
    '',
    ...colors.map((entry) => `  final Color ${entry.name};`),
    '',
    ...set('light'),
    '',
    ...set('dark'),
    '',
    '  /// The colors of the current theme, or the light colors when it has none.',
    '  static AppColors of(BuildContext context) =>',
    '      Theme.of(context).extension<AppColors>() ?? light;',
    '',
    '  @override',
    '  AppColors copyWith({',
    ...colors.map((entry) => `    Color? ${entry.name},`),
    '  }) {',
    '    return AppColors(',
    ...colors.map((entry) => `      ${entry.name}: ${entry.name} ?? this.${entry.name},`),
    '    );',
    '  }',
    '',
    '  @override',
    '  AppColors lerp(AppColors? other, double t) {',
    '    if (other == null) return this;',
    '    return AppColors(',
    ...colors.map((entry) => `      ${entry.name}: Color.lerp(${entry.name}, other.${entry.name}, t)!,`),
    '    );',
    '  }',
    '}',
    '',
  ].join('\n');
}

const chartsFile = "import 'package:flutter/foundation.dart' show listEquals;\nimport 'package:flutter/material.dart';\n\n/// A line chart of evenly spaced [values], scaled to their own lowest and highest value. [areaColor] fills the\n/// area under the line, fading to transparent. With [tooltip], a tap or a horizontal drag marks the nearest\n/// point and shows its value above it.\nclass LineChartView extends StatefulWidget {\n  const LineChartView({\n    super.key,\n    required this.values,\n    this.height = 200.0,\n    this.lineColor = const Color(0xFF16A34A),\n    this.lineWidth = 2.0,\n    this.curved = true,\n    this.areaColor,\n    this.showDots = false,\n    this.tooltip = true,\n    this.valuePrefix = '',\n    this.decimals = 2,\n    this.semanticLabel,\n  });\n\n  final List<double> values;\n  final double height;\n  final Color lineColor;\n  final double lineWidth;\n  final bool curved;\n  final Color? areaColor;\n  final bool showDots;\n  final bool tooltip;\n  final String valuePrefix;\n  final int decimals;\n  final String? semanticLabel;\n\n  /// Where each value is drawn in a chart of [size]; [inset] keeps the line and its marker inside the box.\n  static List<Offset> pointsFor(List<double> values, Size size, double inset) {\n    if (values.isEmpty) return const [];\n    var low = values.first;\n    var high = values.first;\n    for (final value in values) {\n      if (value < low) low = value;\n      if (value > high) high = value;\n    }\n    final span = high - low == 0 ? 1.0 : high - low;\n    final top = inset;\n    final bottom = size.height - inset;\n    final last = values.length - 1;\n    return [\n      for (var index = 0; index < values.length; index++)\n        Offset(\n          last == 0 ? size.width / 2 : size.width * index / last,\n          bottom - (values[index] - low) / span * (bottom - top),\n        ),\n    ];\n  }\n\n  @override\n  State<LineChartView> createState() => _LineChartViewState();\n}\n\nclass _LineChartViewState extends State<LineChartView> {\n  int? _touched;\n\n  double get _inset => widget.lineWidth + 6;\n\n  @override\n  void didUpdateWidget(LineChartView oldWidget) {\n    super.didUpdateWidget(oldWidget);\n    // A new series (another period, say) clears the marker of the old one.\n    if (!listEquals(oldWidget.values, widget.values)) _touched = null;\n  }\n\n  void _touch(Offset position, double width) {\n    final count = widget.values.length;\n    if (count < 2 || width <= 0) return;\n    final index = (position.dx / width * (count - 1)).round().clamp(\n      0,\n      count - 1,\n    );\n    if (index != _touched) setState(() => _touched = index);\n  }\n\n  @override\n  Widget build(BuildContext context) {\n    return LayoutBuilder(\n      builder: (context, constraints) {\n        final size = Size(constraints.maxWidth, widget.height);\n        final touched = _touched;\n        final points = LineChartView.pointsFor(widget.values, size, _inset);\n        final chart = CustomPaint(\n          size: size,\n          painter: _LineChartPainter(\n            values: widget.values,\n            lineColor: widget.lineColor,\n            lineWidth: widget.lineWidth,\n            curved: widget.curved,\n            areaColor: widget.areaColor,\n            showDots: widget.showDots,\n            inset: _inset,\n            touched: touched,\n          ),\n        );\n        Widget result = chart;\n        if (widget.tooltip) {\n          final value = touched == null ? null : widget.values[touched];\n          result = GestureDetector(\n            behavior: HitTestBehavior.opaque,\n            onTapDown: (details) => _touch(details.localPosition, size.width),\n            onHorizontalDragStart: (details) =>\n                _touch(details.localPosition, size.width),\n            onHorizontalDragUpdate: (details) =>\n                _touch(details.localPosition, size.width),\n            child: Stack(\n              clipBehavior: Clip.none,\n              children: [\n                chart,\n                if (touched != null && value != null)\n                  Positioned(\n                    left: (points[touched].dx - 48).clamp(\n                      0.0,\n                      size.width < 96 ? 0.0 : size.width - 96,\n                    ),\n                    top: points[touched].dy - 40,\n                    width: 96,\n                    child: Center(\n                      child: DecoratedBox(\n                        decoration: BoxDecoration(\n                          color: const Color(0xFF1F2024),\n                          borderRadius: BorderRadius.circular(6),\n                        ),\n                        child: Padding(\n                          padding: const EdgeInsets.symmetric(\n                            horizontal: 8,\n                            vertical: 4,\n                          ),\n                          child: Text(\n                            '${widget.valuePrefix}${value.toStringAsFixed(widget.decimals)}',\n                            key: const ValueKey('vf-chart-value'),\n                            style: const TextStyle(\n                              color: Color(0xFFFFFFFF),\n                              fontSize: 12,\n                              fontWeight: FontWeight.w600,\n                            ),\n                          ),\n                        ),\n                      ),\n                    ),\n                  ),\n              ],\n            ),\n          );\n        }\n        return Semantics(\n          label: widget.semanticLabel,\n          value: touched == null\n              ? null\n              : '${widget.valuePrefix}${widget.values[touched].toStringAsFixed(widget.decimals)}',\n          child: SizedBox(\n            width: size.width,\n            height: size.height,\n            child: result,\n          ),\n        );\n      },\n    );\n  }\n}\n\nclass _LineChartPainter extends CustomPainter {\n  _LineChartPainter({\n    required this.values,\n    required this.lineColor,\n    required this.lineWidth,\n    required this.curved,\n    required this.areaColor,\n    required this.showDots,\n    required this.inset,\n    required this.touched,\n  });\n\n  final List<double> values;\n  final Color lineColor;\n  final double lineWidth;\n  final bool curved;\n  final Color? areaColor;\n  final bool showDots;\n  final double inset;\n  final int? touched;\n\n  @override\n  void paint(Canvas canvas, Size size) {\n    if (values.length < 2 || size.isEmpty) return;\n    final points = LineChartView.pointsFor(values, size, inset);\n    final line = Path()..moveTo(points.first.dx, points.first.dy);\n    for (var index = 1; index < points.length; index++) {\n      final from = points[index - 1];\n      final to = points[index];\n      if (curved) {\n        // Control points at the horizontal midpoint keep the curve within each pair of values.\n        final middle = (from.dx + to.dx) / 2;\n        line.cubicTo(middle, from.dy, middle, to.dy, to.dx, to.dy);\n      } else {\n        line.lineTo(to.dx, to.dy);\n      }\n    }\n    final area = areaColor;\n    if (area != null) {\n      final fill = Path.from(line)\n        ..lineTo(points.last.dx, size.height)\n        ..lineTo(points.first.dx, size.height)\n        ..close();\n      final bounds = Offset.zero & size;\n      canvas.drawPath(\n        fill,\n        Paint()\n          ..shader = LinearGradient(\n            begin: Alignment.topCenter,\n            end: Alignment.bottomCenter,\n            colors: [area, area.withValues(alpha: 0)],\n          ).createShader(bounds),\n      );\n    }\n    canvas.drawPath(\n      line,\n      Paint()\n        ..color = lineColor\n        ..style = PaintingStyle.stroke\n        ..strokeWidth = lineWidth\n        ..strokeJoin = StrokeJoin.round\n        ..strokeCap = StrokeCap.round,\n    );\n    if (showDots) {\n      for (final point in points) {\n        canvas.drawCircle(point, lineWidth * 1.5, Paint()..color = lineColor);\n      }\n    }\n    final index = touched;\n    if (index != null && index < points.length) {\n      final point = points[index];\n      canvas.drawLine(\n        Offset(point.dx, point.dy),\n        Offset(point.dx, size.height),\n        Paint()\n          ..color = lineColor.withValues(alpha: 0.4)\n          ..strokeWidth = 1,\n      );\n      canvas.drawCircle(point, 6, Paint()..color = const Color(0xFFFFFFFF));\n      canvas.drawCircle(point, 4, Paint()..color = lineColor);\n    }\n  }\n\n  @override\n  bool shouldRepaint(_LineChartPainter oldDelegate) =>\n      !listEquals(oldDelegate.values, values) ||\n      oldDelegate.lineColor != lineColor ||\n      oldDelegate.lineWidth != lineWidth ||\n      oldDelegate.curved != curved ||\n      oldDelegate.areaColor != areaColor ||\n      oldDelegate.showDots != showDots ||\n      oldDelegate.inset != inset ||\n      oldDelegate.touched != touched;\n}\n";
const progressBarsFile = "import 'dart:math' as math;\n\nimport 'package:flutter/material.dart';\n\n/// A progress value from 0 to 1 drawn as a circle or a bar, with optional center text. Values outside\n/// 0 to 1 are clamped. With [animate] it fills from empty when it appears and moves to each new value.\nclass ValueProgressBar extends StatelessWidget {\n  const ValueProgressBar({\n    super.key,\n    required this.progress,\n    this.linear = false,\n    this.animate = false,\n    this.progressColor = const Color(0xFF6750A4),\n    this.backgroundColor = const Color(0xFFE7E0EC),\n    this.text,\n    this.textColor = const Color(0xFF1D1B20),\n    this.fontSize = 14.0,\n    this.diameter = 100.0,\n    this.startAngle = 0.0,\n    this.strokeCap = StrokeCap.butt,\n    this.width,\n    this.endRadius = 0.0,\n    this.thickness = 8.0,\n  });\n\n  final double progress;\n  final bool linear;\n  final bool animate;\n  final Color progressColor;\n  final Color backgroundColor;\n  final String? text;\n  final Color textColor;\n  final double fontSize;\n  final double diameter;\n\n  /// Where a circular bar starts, in degrees clockwise from the top.\n  final double startAngle;\n  final StrokeCap strokeCap;\n\n  /// The length of a linear bar; null fills the available width.\n  final double? width;\n  final double endRadius;\n  final double thickness;\n\n  static const duration = Duration(milliseconds: 800);\n\n  @override\n  Widget build(BuildContext context) {\n    final value = progress.isNaN ? 0.0 : progress.clamp(0.0, 1.0);\n    final label = text;\n    return Semantics(\n      value: '${(value * 100).round()}%',\n      child: TweenAnimationBuilder<double>(\n        tween: Tween(begin: animate ? 0.0 : value, end: value),\n        duration: animate ? duration : Duration.zero,\n        builder: (context, shown, _) {\n          final painter = _ProgressPainter(\n            value: shown,\n            linear: linear,\n            progressColor: progressColor,\n            backgroundColor: backgroundColor,\n            startAngle: startAngle,\n            strokeCap: strokeCap,\n            endRadius: endRadius,\n            thickness: thickness,\n          );\n          final center = label == null ? null : Text(label, style: TextStyle(color: textColor, fontSize: fontSize));\n          if (linear) {\n            final bar = CustomPaint(painter: painter, child: SizedBox(height: thickness, width: width ?? double.infinity));\n            if (center == null) return bar;\n            // The bar sets the size; the text is centered on it and may extend past its thickness.\n            return Stack(\n              clipBehavior: Clip.none,\n              children: [\n                bar,\n                Positioned.fill(child: OverflowBox(maxHeight: double.infinity, child: Center(child: center))),\n              ],\n            );\n          }\n          return SizedBox.square(dimension: diameter, child: CustomPaint(painter: painter, child: Center(child: center)));\n        },\n      ),\n    );\n  }\n}\n\nclass _ProgressPainter extends CustomPainter {\n  _ProgressPainter({\n    required this.value,\n    required this.linear,\n    required this.progressColor,\n    required this.backgroundColor,\n    required this.startAngle,\n    required this.strokeCap,\n    required this.endRadius,\n    required this.thickness,\n  });\n\n  final double value;\n  final bool linear;\n  final Color progressColor;\n  final Color backgroundColor;\n  final double startAngle;\n  final StrokeCap strokeCap;\n  final double endRadius;\n  final double thickness;\n\n  @override\n  void paint(Canvas canvas, Size size) {\n    if (linear) {\n      final radius = Radius.circular(endRadius);\n      final track = RRect.fromRectAndRadius(Offset.zero & size, radius);\n      canvas.drawRRect(track, Paint()..color = backgroundColor);\n      if (value > 0) {\n        canvas.save();\n        canvas.clipRRect(track);\n        canvas.drawRRect(RRect.fromRectAndRadius(Offset.zero & Size(size.width * value, size.height), radius), Paint()..color = progressColor);\n        canvas.restore();\n      }\n      return;\n    }\n    final rect = (Offset.zero & size).deflate(thickness / 2);\n    Paint stroke(Color color) => Paint()\n      ..color = color\n      ..style = PaintingStyle.stroke\n      ..strokeWidth = thickness;\n    canvas.drawArc(rect, 0, 2 * math.pi, false, stroke(backgroundColor));\n    if (value > 0) {\n      final start = (startAngle - 90) * math.pi / 180;\n      canvas.drawArc(rect, start, 2 * math.pi * value, false, stroke(progressColor)..strokeCap = strokeCap);\n    }\n  }\n\n  @override\n  bool shouldRepaint(_ProgressPainter old) =>\n      old.value != value ||\n      old.linear != linear ||\n      old.progressColor != progressColor ||\n      old.backgroundColor != backgroundColor ||\n      old.startAngle != startAngle ||\n      old.strokeCap != strokeCap ||\n      old.endRadius != endRadius ||\n      old.thickness != thickness;\n}\n";

// Progress bars historically accepted only pixel dimensions and a small text style. Keep the
// generated fixture readable while extending it with the reference percent sizing and text fields.
function progressBarsFileEnhanced() {
  return progressBarsFile
    .replace('    this.diameter = 100.0,', '    this.diameter = 100.0,\n    this.diameterPercent,')
    .replace('    this.width,', '    this.width,\n    this.widthPercent,')
    .replace('    this.thickness = 8.0,', '    this.thickness = 8.0,\n    this.fontWeight = FontWeight.w400,\n    this.fontFamily,\n    this.lineHeight,\n    this.letterSpacing = 0.0,\n    this.textAlign = TextAlign.center,')
    .replace('  final double diameter;\n', '  final double diameter;\n  final double? diameterPercent;\n')
    .replace('  final double? width;\n', '  final double? width;\n  final double? widthPercent;\n')
    .replace('  final double thickness;\n', '  final double thickness;\n  final FontWeight fontWeight;\n  final String? fontFamily;\n  final double? lineHeight;\n  final double letterSpacing;\n  final TextAlign textAlign;\n')
    .replace(
      '          final center = label == null ? null : Text(label, style: TextStyle(color: textColor, fontSize: fontSize));',
      '          final center = label == null ? null : Text(label, textAlign: textAlign, style: TextStyle(color: textColor, fontSize: fontSize, fontWeight: fontWeight, fontFamily: fontFamily, height: lineHeight, letterSpacing: letterSpacing));',
    )
    .replace(
      '            final bar = CustomPaint(painter: painter, child: SizedBox(height: thickness, width: width ?? double.infinity));',
      '            return LayoutBuilder(builder: (context, constraints) {\n              final available = constraints.maxWidth.isFinite ? constraints.maxWidth : MediaQuery.sizeOf(context).width;\n              final resolvedWidth = widthPercent == null ? (width ?? double.infinity) : available * widthPercent! / 100;\n              final bar = CustomPaint(painter: painter, child: SizedBox(height: thickness, width: resolvedWidth));',
    )
    .replace(
      '            if (center == null) return bar;\n            // The bar sets the size; the text is centered on it and may extend past its thickness.\n            return Stack(\n              clipBehavior: Clip.none,\n              children: [\n                bar,\n                Positioned.fill(child: OverflowBox(maxHeight: double.infinity, child: Center(child: center))),\n              ],\n            );\n          }\n          return SizedBox.square(dimension: diameter, child: CustomPaint(painter: painter, child: Center(child: center)));',
      '              if (center == null) return bar;\n              // The bar sets the size; the text is centered on it and may extend past its thickness.\n              return Stack(\n                clipBehavior: Clip.none,\n                children: [\n                  bar,\n                  Positioned.fill(child: OverflowBox(maxHeight: double.infinity, child: Center(child: center))),\n                ],\n              );\n            });\n          }\n          return LayoutBuilder(builder: (context, constraints) {\n            final available = constraints.maxWidth.isFinite ? constraints.maxWidth : MediaQuery.sizeOf(context).width;\n            final resolvedDiameter = diameterPercent == null ? diameter : available * diameterPercent! / 100;\n            return SizedBox.square(dimension: resolvedDiameter, child: CustomPaint(painter: painter, child: Center(child: center)));\n          });',
    );
}

/** A local-only card form. It validates shape in memory and deliberately has no payment, network or persistence behavior. */
const creditCardFormFile = String.raw`import 'package:flutter/material.dart';

enum CreditCardBorderType { outline, underline, none }

/// Card number, expiration date and CVV inputs for a local checkout preview.
/// This widget never stores, transmits or charges card data.
class CreditCardForm extends StatefulWidget {
  const CreditCardForm({
    super.key,
    this.obscureCardNumber = true,
    this.obscureCvv = true,
    this.lineSpacing = 16.0,
    this.textColor = const Color(0xFF1D1B20),
    this.fontSize = 16.0,
    this.fontWeight = FontWeight.w400,
    this.fontFamily,
    this.lineHeight = 1.3,
    this.letterSpacing = 0.0,
    this.textAlign = TextAlign.start,
    this.borderType = CreditCardBorderType.outline,
    this.filled = false,
    this.borderColor = const Color(0xFF79747E),
    this.fillColor = const Color(0xFFFFFFFF),
    this.borderWidth = 1.0,
    this.borderRadius = const BorderRadius.all(Radius.circular(4.0)),
    this.padding = const EdgeInsets.symmetric(horizontal: 12.0, vertical: 14.0),
    this.dense = false,
  });

  final bool obscureCardNumber;
  final bool obscureCvv;
  final double lineSpacing;
  final Color textColor;
  final double fontSize;
  final FontWeight fontWeight;
  final String? fontFamily;
  final double lineHeight;
  final double letterSpacing;
  final TextAlign textAlign;
  final CreditCardBorderType borderType;
  final bool filled;
  final Color borderColor;
  final Color fillColor;
  final double borderWidth;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry padding;
  final bool dense;

  @override
  State<CreditCardForm> createState() => _CreditCardFormState();

  /// Luhn validation is only a local format check; it does not authorize a payment.
  static bool isValidCardNumber(String input) {
    final digits = input.replaceAll(RegExp(r'\D'), '');
    if (digits.length < 12 || digits.length > 19) {
      return false;
    }
    var sum = 0;
    var alternate = false;
    for (var index = digits.length - 1; index >= 0; index--) {
      var digit = int.parse(digits[index]);
      if (alternate) {
        digit *= 2;
        if (digit > 9) {
          digit -= 9;
        }
      }
      sum += digit;
      alternate = !alternate;
    }
    return sum % 10 == 0;
  }
}

class _CreditCardFormState extends State<CreditCardForm> {
  final _formKey = GlobalKey<FormState>();
  final _cardNumber = TextEditingController();
  final _expiration = TextEditingController();
  final _cvv = TextEditingController();

  TextStyle get _textStyle => TextStyle(
        color: widget.textColor,
        fontSize: widget.fontSize,
        fontWeight: widget.fontWeight,
        fontFamily: widget.fontFamily,
        height: widget.lineHeight,
        letterSpacing: widget.letterSpacing,
      );

  InputBorder _border() {
    final side = BorderSide(color: widget.borderColor, width: widget.borderWidth);
    return switch (widget.borderType) {
      CreditCardBorderType.none => InputBorder.none,
      CreditCardBorderType.underline => UnderlineInputBorder(borderSide: side),
      CreditCardBorderType.outline => OutlineInputBorder(borderRadius: widget.borderRadius, borderSide: side),
    };
  }

  InputDecoration _decoration(String label) {
    final border = _border();
    return InputDecoration(
      labelText: label,
      labelStyle: _textStyle,
      hintStyle: _textStyle,
      border: border,
      enabledBorder: border,
      focusedBorder: border,
      filled: widget.filled,
      fillColor: widget.fillColor,
      contentPadding: widget.padding,
      isDense: widget.dense,
    );
  }

  String? _cardValidator(String? value) => CreditCardForm.isValidCardNumber(value ?? '') ? null : 'Enter a valid card number';

  String? _expirationValidator(String? value) {
    final match = RegExp(r'^(0[1-9]|1[0-2])/(\d{2})$').firstMatch((value ?? '').trim());
    if (match == null) {
      return 'Use MM/YY';
    }
    final now = DateTime.now();
    final year = 2000 + int.parse(match.group(2)!);
    final month = int.parse(match.group(1)!);
    if (year < now.year || (year == now.year && month < now.month)) {
      return 'Card has expired';
    }
    return null;
  }

  String? _cvvValidator(String? value) => RegExp(r'^\d{3,4}$').hasMatch((value ?? '').trim()) ? null : 'Enter a valid CVV';

  @override
  void dispose() {
    _cardNumber.dispose();
    _expiration.dispose();
    _cvv.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextFormField(
              controller: _cardNumber,
              obscureText: widget.obscureCardNumber,
              keyboardType: TextInputType.number,
              textInputAction: TextInputAction.next,
              style: _textStyle,
              textAlign: widget.textAlign,
              decoration: _decoration('Card number'),
              validator: _cardValidator,
            ),
            SizedBox(height: widget.lineSpacing),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _expiration,
                    keyboardType: TextInputType.datetime,
                    textInputAction: TextInputAction.next,
                    style: _textStyle,
                    textAlign: widget.textAlign,
                    decoration: _decoration('Expiration date'),
                    validator: _expirationValidator,
                  ),
                ),
                SizedBox(width: widget.lineSpacing),
                Expanded(
                  child: TextFormField(
                    controller: _cvv,
                    obscureText: widget.obscureCvv,
                    keyboardType: TextInputType.number,
                    style: _textStyle,
                    textAlign: widget.textAlign,
                    decoration: _decoration('CVV'),
                    validator: _cvvValidator,
                  ),
                ),
              ],
            ),
          ],
        ),
      );
}
`;

/** MediaDisplay's image path is fully supported; video and unknown media are explicit, visible unsupported states. */
const mediaDisplayFile = String.raw`import 'package:flutter/material.dart';

enum MediaDisplayType { auto, image, video, unsupported }

/// Shows a network image, or a visible explanation when a media type needs a player integration.
/// The path remains a normal widget input and is not persisted or uploaded by this widget.
class MediaDisplayView extends StatelessWidget {
  const MediaDisplayView({
    super.key,
    required this.mediaPath,
    this.mediaType = MediaDisplayType.auto,
    this.width,
    this.height,
    this.fit = BoxFit.cover,
    this.alignment = Alignment.center,
    this.borderRadius = 0.0,
    this.semanticLabel = '',
    this.showUnsupportedMessage = true,
  });

  final String mediaPath;
  final MediaDisplayType mediaType;
  final double? width;
  final double? height;
  final BoxFit fit;
  final Alignment alignment;
  final double borderRadius;
  final String semanticLabel;
  final bool showUnsupportedMessage;

  bool get _looksLikeVideo {
    final path = mediaPath.toLowerCase().split('?').first;
    return RegExp(r'\.(?:mp4|mov|webm|m3u8|avi|mkv)$').hasMatch(path);
  }

  Widget _unsupported(String message) => Container(
        width: width,
        height: height,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: const Color(0xFFF1F0F4),
          borderRadius: BorderRadius.circular(borderRadius),
          border: Border.all(color: const Color(0xFF79747E)),
        ),
        padding: const EdgeInsets.all(12),
        child: Text(message, textAlign: TextAlign.center),
      );

  @override
  Widget build(BuildContext context) {
    final kind = mediaType == MediaDisplayType.auto
        ? (_looksLikeVideo ? MediaDisplayType.video : MediaDisplayType.image)
        : mediaType;
    if (mediaPath.trim().isEmpty) {
      return _unsupported('No media path');
    }
    if (kind != MediaDisplayType.image) {
      return _unsupported(showUnsupportedMessage ? 'Unsupported media type: ${'${'}kind.name}' : '');
    }
    Widget image = Image.network(
      mediaPath,
      width: width,
      height: height,
      fit: fit,
      alignment: alignment,
      semanticLabel: semanticLabel.isEmpty ? null : semanticLabel,
      errorBuilder: (context, error, stackTrace) => _unsupported('Unable to load media'),
    );
    if (borderRadius > 0) {
      image = ClipRRect(borderRadius: BorderRadius.circular(borderRadius), child: image);
    }
    return Semantics(label: semanticLabel.isEmpty ? null : semanticLabel, child: image);
  }
}
`;

const lottieAnimationFile = String.raw`import 'package:flutter/material.dart';
import 'package:lottie/lottie.dart';

enum LottieSource { network, asset }
enum LottieAnimationType { once, loop, boomerang }

/// A Lottie JSON animation with an explicit source, play mode and auto-start setting.
/// The generated widget does not upload, persist or log the animation path.
class VibeForgeLottie extends StatelessWidget {
  const VibeForgeLottie({
    super.key,
    required this.path,
    this.source = LottieSource.network,
    this.animationType = LottieAnimationType.loop,
    this.autoAnimate = true,
    this.width,
    this.height,
    this.fit = BoxFit.contain,
    this.semanticLabel = '',
  });

  final String path;
  final LottieSource source;
  final LottieAnimationType animationType;
  final bool autoAnimate;
  final double? width;
  final double? height;
  final BoxFit fit;
  final String semanticLabel;

  @override
  Widget build(BuildContext context) {
    final repeat = animationType != LottieAnimationType.once;
    final reverse = animationType == LottieAnimationType.boomerang;
    final animation = source == LottieSource.asset
        ? Lottie.asset(path, width: width, height: height, fit: fit, animate: autoAnimate, repeat: repeat, reverse: reverse)
        : Lottie.network(path, width: width, height: height, fit: fit, animate: autoAnimate, repeat: repeat, reverse: reverse);
    return Semantics(label: semanticLabel.isEmpty ? null : semanticLabel, image: true, child: animation);
  }
}
`;

const riveAnimationFile = String.raw`import 'package:flutter/material.dart';
import 'package:rive/rive.dart';

enum RiveSource { network, asset }
enum RiveFit { cover, contain, fill, fitWidth, fitHeight, none, scaleDown, layout }

/// A Rive file loader with explicit asset/network source, artboard and state-machine selection.
/// The generated widget does not upload, persist or log the Rive path.
class VibeForgeRive extends StatelessWidget {
  const VibeForgeRive({
    super.key,
    required this.path,
    this.source = RiveSource.network,
    this.artboard = '',
    this.stateMachine = '',
    this.autoAnimate = true,
    this.width,
    this.height,
    this.fit = RiveFit.contain,
    this.semanticLabel = '',
  });

  final String path;
  final RiveSource source;
  final String artboard;
  final String stateMachine;
  final bool autoAnimate;
  final double? width;
  final double? height;
  final RiveFit fit;
  final String semanticLabel;

  Fit _fit() => switch (fit) {
    RiveFit.cover => Fit.cover,
    RiveFit.contain => Fit.contain,
    RiveFit.fill => Fit.fill,
    RiveFit.fitWidth => Fit.fitWidth,
    RiveFit.fitHeight => Fit.fitHeight,
    RiveFit.none => Fit.none,
    RiveFit.scaleDown => Fit.scaleDown,
    RiveFit.layout => Fit.layout,
  };

  @override
  Widget build(BuildContext context) {
    final loader = source == RiveSource.asset
        ? FileLoader.fromAsset(path, riveFactory: Factory.rive)
        : FileLoader.fromUrl(path, riveFactory: Factory.rive);
    final rive = RiveWidgetBuilder(
      fileLoader: loader,
      artboardSelector: artboard.isEmpty ? const ArtboardDefault() : ArtboardSelector.byName(artboard),
      stateMachineSelector: stateMachine.isEmpty ? const StateMachineDefault() : StateMachineSelector.byName(stateMachine),
      controller: (file) {
        final controller = RiveWidgetController(
          file,
          artboardSelector: artboard.isEmpty ? const ArtboardDefault() : ArtboardSelector.byName(artboard),
          stateMachineSelector: stateMachine.isEmpty ? const StateMachineDefault() : StateMachineSelector.byName(stateMachine),
        );
        controller.active = autoAnimate;
        return controller;
      },
      builder: (context, state) => switch (state) {
        RiveLoaded(:final controller) => RiveWidget(controller: controller, fit: _fit()),
        RiveFailed() => const Center(child: Text('Unable to load Rive animation')),
        RiveLoading() => const SizedBox.shrink(),
      },
    );
    final view = SizedBox(width: width, height: height, child: rive);
    return Semantics(label: semanticLabel.isEmpty ? null : semanticLabel, image: true, child: view);
  }
}
`;

/** The reference Tooltip: four directions, a tail, offset, elevation and the trigger and timing settings, which Material Tooltip lacks. */
const tooltipsFile = "import 'dart:async';\n\nimport 'package:flutter/material.dart';\n\n/// The side of the child a [TailTooltip] prefers.\nenum TooltipDirection { above, below, left, right }\n\n/// A message bubble with a tail pointing at its child. A long press shows it until the show duration after\n/// release, a tap for the show duration; hovering for the wait duration or focus shows it until the pointer\n/// leaves or focus moves. A tap elsewhere hides it.\nclass TailTooltip extends StatefulWidget {\n  const TailTooltip({\n    super.key,\n    required this.message,\n    this.textColor = const Color(0xFFFFFFFF),\n    this.fontSize = 14.0,\n    this.tapTrigger = false,\n    this.showOnFocus = false,\n    this.direction = TooltipDirection.above,\n    this.tailWidth = 16.0,\n    this.tailLength = 8.0,\n    this.offset = 4.0,\n    this.color = const Color(0xFF616161),\n    this.borderRadius = 4.0,\n    this.elevation = 0.0,\n    this.paddingX = 8.0,\n    this.paddingY = 4.0,\n    this.waitDuration = const Duration(milliseconds: 100),\n    this.showDuration = const Duration(milliseconds: 1500),\n    this.child,\n  });\n\n  final String message;\n  final Color textColor;\n  final double fontSize;\n\n  /// Show on tap instead of long press.\n  final bool tapTrigger;\n  final bool showOnFocus;\n  final TooltipDirection direction;\n  final double tailWidth;\n  final double tailLength;\n\n  /// The gap between the child and the tip of the tail.\n  final double offset;\n  final Color color;\n  final double borderRadius;\n  final double elevation;\n  final double paddingX;\n  final double paddingY;\n\n  /// How long the pointer hovers before the tooltip shows.\n  final Duration waitDuration;\n\n  /// How long the tooltip stays after a tap, or after a long press is released.\n  final Duration showDuration;\n  final Widget? child;\n\n  @override\n  State<TailTooltip> createState() => _TailTooltipState();\n}\n\nclass _TailTooltipState extends State<TailTooltip> {\n  final _controller = OverlayPortalController();\n  final _link = LayerLink();\n  Timer? _wait;\n  Timer? _hide;\n\n  @override\n  void dispose() {\n    _wait?.cancel();\n    _hide?.cancel();\n    super.dispose();\n  }\n\n  void _hover() {\n    _wait?.cancel();\n    _wait = Timer(widget.waitDuration, _open);\n  }\n\n  /// Shows the tooltip; it stays while hovered, held or focused.\n  void _open() {\n    _wait?.cancel();\n    _hide?.cancel();\n    if (mounted) _controller.show();\n  }\n\n  /// Hides the tooltip once the show duration has passed.\n  void _hideLater() {\n    _hide?.cancel();\n    _hide = Timer(widget.showDuration, _close);\n  }\n\n  void _tap() {\n    _open();\n    _hideLater();\n  }\n\n  void _close() {\n    _wait?.cancel();\n    _hide?.cancel();\n    if (mounted && _controller.isShowing) _controller.hide();\n  }\n\n  @override\n  Widget build(BuildContext context) {\n    final (target, follower, shift) = switch (widget.direction) {\n      TooltipDirection.above => (Alignment.topCenter, Alignment.bottomCenter, Offset(0, -widget.offset)),\n      TooltipDirection.below => (Alignment.bottomCenter, Alignment.topCenter, Offset(0, widget.offset)),\n      TooltipDirection.left => (Alignment.centerLeft, Alignment.centerRight, Offset(-widget.offset, 0)),\n      TooltipDirection.right => (Alignment.centerRight, Alignment.centerLeft, Offset(widget.offset, 0)),\n    };\n    final tail = widget.tailLength;\n    final bubble = Material(\n      color: widget.color,\n      elevation: widget.elevation,\n      shape: TailShape(direction: widget.direction, radius: widget.borderRadius, tailWidth: widget.tailWidth, tailLength: tail),\n      child: Padding(\n        padding: EdgeInsets.fromLTRB(\n          widget.paddingX + (widget.direction == TooltipDirection.right ? tail : 0),\n          widget.paddingY + (widget.direction == TooltipDirection.below ? tail : 0),\n          widget.paddingX + (widget.direction == TooltipDirection.left ? tail : 0),\n          widget.paddingY + (widget.direction == TooltipDirection.above ? tail : 0),\n        ),\n        child: Text(widget.message, style: TextStyle(color: widget.textColor, fontSize: widget.fontSize)),\n      ),\n    );\n    Widget result = OverlayPortal(\n      controller: _controller,\n      overlayChildBuilder: (context) => Align(\n        alignment: Alignment.topLeft,\n        child: CompositedTransformFollower(\n          link: _link,\n          targetAnchor: target,\n          followerAnchor: follower,\n          offset: shift,\n          child: TapRegion(onTapOutside: (_) => _close(), child: bubble),\n        ),\n      ),\n      child: CompositedTransformTarget(link: _link, child: widget.child ?? const SizedBox.shrink()),\n    );\n    result = GestureDetector(\n      behavior: HitTestBehavior.translucent,\n      onTap: widget.tapTrigger ? _tap : null,\n      onLongPress: widget.tapTrigger ? null : _open,\n      onLongPressUp: widget.tapTrigger ? null : _hideLater,\n      child: MouseRegion(onEnter: (_) => _hover(), onExit: (_) => _close(), child: result),\n    );\n    if (widget.showOnFocus) {\n      result = Focus(\n        canRequestFocus: false,\n        skipTraversal: true,\n        onFocusChange: (focused) => focused ? _open() : _close(),\n        child: result,\n      );\n    }\n    return Semantics(tooltip: widget.message, child: result);\n  }\n}\n\n/// A rounded rectangle with a triangular tail on the side facing the child.\nclass TailShape extends ShapeBorder {\n  const TailShape({required this.direction, this.radius = 4.0, this.tailWidth = 16.0, this.tailLength = 8.0});\n\n  final TooltipDirection direction;\n  final double radius;\n  final double tailWidth;\n  final double tailLength;\n\n  @override\n  EdgeInsetsGeometry get dimensions => EdgeInsets.zero;\n\n  @override\n  ShapeBorder scale(double t) =>\n      TailShape(direction: direction, radius: radius * t, tailWidth: tailWidth * t, tailLength: tailLength * t);\n\n  @override\n  Path getInnerPath(Rect rect, {TextDirection? textDirection}) => getOuterPath(rect, textDirection: textDirection);\n\n  @override\n  Path getOuterPath(Rect rect, {TextDirection? textDirection}) {\n    final body = switch (direction) {\n      TooltipDirection.above => Rect.fromLTRB(rect.left, rect.top, rect.right, rect.bottom - tailLength),\n      TooltipDirection.below => Rect.fromLTRB(rect.left, rect.top + tailLength, rect.right, rect.bottom),\n      TooltipDirection.left => Rect.fromLTRB(rect.left, rect.top, rect.right - tailLength, rect.bottom),\n      TooltipDirection.right => Rect.fromLTRB(rect.left + tailLength, rect.top, rect.right, rect.bottom),\n    };\n    final half = tailWidth / 2;\n    final center = body.center;\n    final tail = switch (direction) {\n      TooltipDirection.above => [Offset(center.dx - half, body.bottom), Offset(center.dx, rect.bottom), Offset(center.dx + half, body.bottom)],\n      TooltipDirection.below => [Offset(center.dx - half, body.top), Offset(center.dx, rect.top), Offset(center.dx + half, body.top)],\n      TooltipDirection.left => [Offset(body.right, center.dy - half), Offset(rect.right, center.dy), Offset(body.right, center.dy + half)],\n      TooltipDirection.right => [Offset(body.left, center.dy - half), Offset(rect.left, center.dy), Offset(body.left, center.dy + half)],\n    };\n    final path = Path()..addRRect(RRect.fromRectAndRadius(body, Radius.circular(radius)));\n    if (tailLength > 0 && tailWidth > 0) path.addPolygon(tail, true);\n    return path;\n  }\n\n  @override\n  void paint(Canvas canvas, Rect rect, {TextDirection? textDirection}) {}\n}\n";

// Tooltip's optional component body and extra shadows are added by small source replacements so the
// original helper remains the readable baseline for text-only generated apps.
const richTooltipsFile = tooltipsFile
  .replace(
    '    this.showDuration = const Duration(milliseconds: 1500),\n    this.child,',
    '    this.showDuration = const Duration(milliseconds: 1500),\n    this.shadows = const [],\n    this.content,\n    this.child,',
  )
  .replace(
    '  final Duration showDuration;\n  final Widget? child;',
    '  final Duration showDuration;\n  final List<BoxShadow> shadows;\n  final Widget? content;\n  final Widget? child;',
  )
  .replace(
    '    final bubble = Material(',
    '    final bubble = DecoratedBox(\n      decoration: BoxDecoration(boxShadow: widget.shadows),\n      child: Material(',
  )
  .replace(
    '        child: Text(widget.message, style: TextStyle(color: widget.textColor, fontSize: widget.fontSize)),\n      ),\n    );\n    Widget result = OverlayPortal(',
    '        child: widget.content ?? Text(widget.message, style: TextStyle(color: widget.textColor, fontSize: widget.fontSize)),\n      ),\n      ),\n    );\n    Widget result = OverlayPortal(',
  );

/** The reference Badge: elevation, a start or end corner with padding, and animated show and change, which Material Badge lacks. */
const badgesFile = [
  "import 'package:flutter/material.dart';",
  '',
  '/// A small count or label whose center sits on the top start or top end corner of its child, moved by the padding.',
  'class ValueBadge extends StatelessWidget {',
  '  const ValueBadge({',
  '    super.key,',
  '    required this.text,',
  '    this.show = true,',
  '    this.color = const Color(0xFFB3261E),',
  '    this.textColor = const Color(0xFFFFFFFF),',
  '    this.fontSize = 11.0,',
  '    this.elevation = 0.0,',
  '    this.atStart = false,',
  '    this.paddingX = 0.0,',
  '    this.paddingY = 0.0,',
  '    this.animate = true,',
  '    this.child,',
  '  });',
  '',
  '  final String text;',
  '  final bool show;',
  '  final Color color;',
  '  final Color textColor;',
  '  final double fontSize;',
  '  final double elevation;',
  '  final bool atStart;',
  '  final double paddingX;',
  '  final double paddingY;',
  '',
  '  /// Scale the badge in and out, and swap its text with a scale transition.',
  '  final bool animate;',
  '  final Widget? child;',
  '',
  '  @override',
  '  Widget build(BuildContext context) {',
  '    final duration = animate ? const Duration(milliseconds: 200) : Duration.zero;',
  '    final pill = Material(',
  '      color: color,',
  '      elevation: elevation,',
  '      shape: const StadiumBorder(),',
  '      child: ConstrainedBox(',
  '        constraints: const BoxConstraints(minWidth: 16, minHeight: 16),',
  '        child: Padding(',
  '          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),',
  '          child: Center(',
  '            widthFactor: 1,',
  '            heightFactor: 1,',
  '            child: AnimatedSwitcher(',
  '              duration: duration,',
  '              transitionBuilder: (child, animation) => ScaleTransition(scale: animation, child: child),',
  '              child: Text(text, key: ValueKey(text), style: TextStyle(color: textColor, fontSize: fontSize)),',
  '            ),',
  '          ),',
  '        ),',
  '      ),',
  '    );',
  '    return Stack(',
  '      clipBehavior: Clip.none,',
  '      children: [',
  '        child ?? const SizedBox.shrink(),',
  '        PositionedDirectional(',
  '          top: paddingY,',
  '          start: atStart ? paddingX : null,',
  '          end: atStart ? null : paddingX,',
  '          child: FractionalTranslation(',
  '            translation: Offset(atStart == (Directionality.of(context) == TextDirection.ltr) ? -0.5 : 0.5, -0.5),',
  '            child: AnimatedScale(',
  '              scale: show ? 1 : 0,',
  '              duration: duration,',
  '              child: ExcludeSemantics(excluding: !show, child: Semantics(label: text, child: pill)),',
  '            ),',
  '          ),',
  '        ),',
  '      ],',
  '    );',
  '  }',
  '}',
  '',
].join('\n');

/** Dotted, dashed and dash-dotted divider lines, which Flutter's Divider does not draw. */
const dividersFile = [
  "import 'package:flutter/material.dart';",
  '',
  '/// The line styles of a styled divider.',
  'enum LineStyle { dotted, dashed, dashDotted }',
  '',
  '/// A divider whose line is dotted, dashed or dash-dotted, with the same spacing rules as Divider and VerticalDivider.',
  'class StyledDivider extends StatelessWidget {',
  '  const StyledDivider({',
  '    super.key,',
  '    required this.style,',
  '    this.vertical = false,',
  '    this.extent = 16.0,',
  '    this.thickness = 1.0,',
  '    this.color,',
  '    this.indent = 0.0,',
  '    this.endIndent = 0.0,',
  '  });',
  '',
  '  final LineStyle style;',
  '  final bool vertical;',
  '',
  '  /// The space across the line: the height of a horizontal divider, the width of a vertical one.',
  '  final double extent;',
  '  final double thickness;',
  '  final Color? color;',
  '  final double indent;',
  '  final double endIndent;',
  '',
  '  @override',
  '  Widget build(BuildContext context) {',
  '    final paint = _DashPainter(style: style, vertical: vertical, thickness: thickness, color: color ?? DividerTheme.of(context).color ?? Theme.of(context).dividerColor);',
  '    // Like Divider: the line fills the parent along its axis, or has no length where the parent is unbounded.',
  '    final line = LimitedBox(',
  '      maxWidth: 0,',
  '      maxHeight: 0,',
  '      child: CustomPaint(size: Size.infinite, painter: paint),',
  '    );',
  '    return SizedBox(',
  '      width: vertical ? extent : null,',
  '      height: vertical ? null : extent,',
  '      child: Padding(',
  '        padding: vertical ? EdgeInsetsDirectional.only(top: indent, bottom: endIndent) : EdgeInsetsDirectional.only(start: indent, end: endIndent),',
  '        child: line,',
  '      ),',
  '    );',
  '  }',
  '}',
  '',
  'class _DashPainter extends CustomPainter {',
  '  _DashPainter({required this.style, required this.vertical, required this.thickness, required this.color});',
  '',
  '  final LineStyle style;',
  '  final bool vertical;',
  '  final double thickness;',
  '  final Color color;',
  '',
  '  /// Alternating painted and empty lengths, in multiples of the thickness; a zero length is a dot.',
  '  List<double> get _pattern => switch (style) {',
  '        LineStyle.dotted => const [0, 2],',
  '        LineStyle.dashed => const [4, 2],',
  '        LineStyle.dashDotted => const [4, 2, 0, 2],',
  '      };',
  '',
  '  @override',
  '  void paint(Canvas canvas, Size size) {',
  '    if (thickness <= 0) return;',
  '    final paint = Paint()',
  '      ..color = color',
  '      ..strokeWidth = thickness',
  '      ..strokeCap = StrokeCap.round;',
  '    final length = vertical ? size.height : size.width;',
  '    final across = (vertical ? size.width : size.height) / 2;',
  '    var at = 0.0;',
  '    var index = 0;',
  '    final pattern = _pattern;',
  '    while (at < length) {',
  '      final dash = pattern[index % pattern.length] * thickness;',
  '      final end = (at + dash).clamp(0.0, length);',
  '      final from = vertical ? Offset(across, at) : Offset(at, across);',
  '      final to = vertical ? Offset(across, end) : Offset(end, across);',
  '      canvas.drawLine(from, to, paint);',
  '      at = end + pattern[(index + 1) % pattern.length] * thickness;',
  '      index += 2;',
  '    }',
  '  }',
  '',
  '  @override',
  '  bool shouldRepaint(_DashPainter old) => old.style != style || old.vertical != vertical || old.thickness != thickness || old.color != color;',
  '}',
  '',
].join('\n');

const keepAliveFile = [
  "import 'package:flutter/widgets.dart';",
  '',
  '/// Keeps a page of a Page view built, with its state, while it is scrolled out of view.',
  'class KeepAlivePage extends StatefulWidget {',
  '  const KeepAlivePage({super.key, required this.child});',
  '',
  '  final Widget child;',
  '',
  '  @override',
  '  State<KeepAlivePage> createState() => _KeepAlivePageState();',
  '}',
  '',
  'class _KeepAlivePageState extends State<KeepAlivePage> with AutomaticKeepAliveClientMixin {',
  '  @override',
  '  bool get wantKeepAlive => true;',
  '',
  '  @override',
  '  Widget build(BuildContext context) {',
  '    super.build(context);',
  '    return widget.child;',
  '  }',
  '}',
  '',
].join('\n');

/** Does the app talk to a server: API calls, a backend or images from the web? Android and macOS need permission for it. */
export const needsNetwork = (document: BuilderDocument): boolean => Boolean(document.api?.calls.length) || Boolean(authProvider(document))
  || Object.values(document.widgets).some((widget) => widget.type === 'Image' && (widget.props.source ?? 'network') !== 'asset');

/** Wraps MaterialApp with the selected state-management provider without changing the generated route contract. */
function appWrapper(document: BuilderDocument, localized: boolean): { open: string[]; close: string[] } {
  const manager = stateManagementOf(document);
  const prefix = localized ? '      builder: (context, locale, _) => ' : '    return ';
  const close = localized ? ['      ),', '    );'] : ['    );'];
  if (manager === 'native' || manager === 'getx') return {
    open: [`${prefix}${manager === 'getx' ? 'GetMaterialApp(' : 'MaterialApp('}`],
    close,
  };
  if (manager === 'provider') return {
    open: localized
      ? [`${prefix}ChangeNotifierProvider.value(`, '        value: AppState.instance,', '        child: MaterialApp(']
      : ['    return ChangeNotifierProvider.value(', '      value: AppState.instance,', '      child: MaterialApp('],
    close: localized ? ['        ),', '      ),', '    );'] : ['      ),', '    );'],
  };
  if (manager === 'riverpod') return {
    open: localized
      ? [`${prefix}ProviderScope(`, '        child: MaterialApp(']
      : ['    return ProviderScope(', '      child: MaterialApp('],
    close: localized ? ['        ),', '      ),', '    );'] : ['      ),', '    );'],
  };
  return {
    open: localized
      ? [`${prefix}BlocProvider<AppState>.value(`, '        value: AppState.instance,', '        child: MaterialApp(']
      : ['    return BlocProvider<AppState>.value(', '      value: AppState.instance,', '      child: MaterialApp('],
    close: localized ? ['        ),', '      ),', '    );'] : ['      ),', '    );'],
  };
}

export function generate(document: BuilderDocument): GeneratedFile[] {
  const names = pageIdentifiers(document.pages);
  const routes = new Map(document.pages.map((page) => [page.id, page.route]));
  const componentNames = componentIdentifiers(document.components);
  const context: Context = { document, routes, page: document.pages[0], state: freshState(), params: '', componentNames, supportFiles: new Set(), place: '' };
  const files: GeneratedFile[] = document.pages.map((page) => ({
    path: `${GENERATED_ROOT}/pages/${names.get(page.id)!.file}`,
    content: pageFile(context, page, names.get(page.id)!.className),
  }));
  for (const component of document.components ?? []) {
    const { className, file } = componentNames.get(component.id)!;
    files.push({ path: `${GENERATED_ROOT}/components/${file}`, content: componentFile(context, component, className) });
  }
  files.push({ path: `${GENERATED_ROOT}/app_state.dart`, content: appStateFile(document) });
  if (usesEnvironmentFile(document)) files.push({ path: `${GENERATED_ROOT}/environment.dart`, content: environmentFile(document, dartString) });
  if (document.enums?.length || document.dataTypes?.length) files.push({ path: `${GENERATED_ROOT}/data_types.dart`, content: dataTypesFile(document) });
  if (document.actionBlocks?.length) files.push({ path: `${GENERATED_ROOT}/action_blocks.dart`, content: actionBlocksFile(context) });
  if (document.api?.calls.length) files.push({ path: `${GENERATED_ROOT}/api_calls.dart`, content: apiFile(document) });
  if (usesBackendFile(document)) files.push({ path: `${GENERATED_ROOT}/backend.dart`, content: backendFile(document) });
  if (authProvider(document)) files.push({ path: `${GENERATED_ROOT}/auth_session.dart`, content: authFile(document) });
  if (usesDatabase(document)) files.push({ path: `${GENERATED_ROOT}/local_database.dart`, content: databaseFile(document) });
  if (document.api?.calls.some((call) => call.private)) files.push({ path: SERVER_FILE, content: serverFile(document, serverTemplate, literal) });
  if (Object.values(document.widgets).some((widget) => widget.hiddenOn?.length || widget.responsive)) {
    files.push({ path: `${GENERATED_ROOT}/responsive.dart`, content: responsiveFile(document) });
  }
  if (Object.values(document.widgets).some((widget) => widget.type === 'FlippableCard')) files.push({ path: `${GENERATED_ROOT}/flip_cards.dart`, content: flipCardsFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'Expandable')) files.push({ path: `${GENERATED_ROOT}/expandables.dart`, content: expandablesFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'Timer')) files.push({ path: `${GENERATED_ROOT}/timers.dart`, content: timersFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'CountController')) files.push({ path: `${GENERATED_ROOT}/count_controls.dart`, content: countControlsFileEnhanced() });
  if (Object.values(document.widgets).some((widget) => widget.type === 'RatingBar')) files.push({ path: `${GENERATED_ROOT}/rating_bars.dart`, content: ratingBarsFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'ProgressBar')) files.push({ path: `${GENERATED_ROOT}/progress_bars.dart`, content: progressBarsFileEnhanced() });
  if (Object.values(document.widgets).some((widget) => widget.type === 'CreditCardForm')) files.push({ path: `${GENERATED_ROOT}/credit_card_form.dart`, content: creditCardFormFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'MediaDisplay')) files.push({ path: `${GENERATED_ROOT}/media_display.dart`, content: mediaDisplayFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'LottieAnimation')) files.push({ path: `${GENERATED_ROOT}/lottie_animation.dart`, content: lottieAnimationFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'RiveAnimation')) files.push({ path: `${GENERATED_ROOT}/rive_animation.dart`, content: riveAnimationFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'Tooltip')) files.push({ path: `${GENERATED_ROOT}/tooltips.dart`, content: richTooltipsFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'Badge')) files.push({ path: `${GENERATED_ROOT}/badges.dart`, content: badgesFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'LineChart')) files.push({ path: `${GENERATED_ROOT}/charts.dart`, content: chartsFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'TabBar')) files.push({ path: `${GENERATED_ROOT}/tabs.dart`, content: tabsFile });
  if (document.theme?.colors?.length) files.push({ path: `${GENERATED_ROOT}/app_colors.dart`, content: appColorsFile(document.theme.colors) });
  if (Object.values(document.widgets).some((widget) => (widget.type === 'Divider' || widget.type === 'VerticalDivider') && (widget.props.lineStyle ?? 'solid') !== 'solid')) {
    files.push({ path: `${GENERATED_ROOT}/dividers.dart`, content: dividersFile });
  }
  // A Container with a dashed border uses DashedBorderPainter from the same file.
  const dashedBorder = (widget: Widget) => widget.type === 'Container' && (widget.props.borderColor != null || Boolean(widget.conditional?.borderColor?.length))
    && Boolean(dashLengths(widget.props.borderDash ?? '')?.length);
  if (Object.values(document.widgets).some((widget) => widget.type === 'VectorPath' || dashedBorder(widget))) files.push({ path: `${GENERATED_ROOT}/vectors.dart`, content: vectorsFile });
  if (Object.values(document.widgets).some((widget) => widget.type === 'PageView' && widget.props.keepAlive === true)) {
    files.push({ path: `${GENERATED_ROOT}/keep_alive.dart`, content: keepAliveFile });
  }
  if (document.languages) context.supportFiles.add('localization');
  for (const file of [...context.supportFiles].sort()) files.push({ path: `${GENERATED_ROOT}/${file}.dart`, content: file === 'localization' ? localizationFile(document.languages!) : extraFiles[file] });
  const start = document.pages.find((page) => page.id === document.startPageId)!;
  const imports = document.pages.map((page) => `import 'pages/${names.get(page.id)!.file}';`).sort();
  const shell = hasNavBarShell(document);
  if (shell) files.push({ path: `${GENERATED_ROOT}/nav_bar.dart`, content: navBarFile(document, names) });
  const guards = document.pages.some((page) => page.requiresSignIn);
  const cases = document.pages.map((page) => {
    const className = names.get(page.id)!.className;
    if (page.requiresSignIn && !(shell && page.navBar)) return `      ${className}.routeName => ${gated(document, names, page, page.params?.length ? `${className}.fromArguments(args)` : `const ${className}()`)},`;
    if (shell && page.navBar) return `      ${className}.routeName => const NavBarShell(initialRoute: ${className}.routeName),`;
    return `      ${className}.routeName => ${page.params?.length ? `${className}.fromArguments(args)` : `const ${className}()`},`;
  }).join('\n');
  const takesArguments = document.pages.some((page) => page.params?.length);
  const persists = Boolean(document.appState?.some((variable) => variable.persisted));
  const manager = stateManagementOf(document);
  const wrapper = appWrapper(document, Boolean(document.languages));
  // What the app reads from the device before the first page.
  const waits = [...(document.languages ? ['AppLocale.ready'] : []), ...(persists ? ['AppState.instance.initializePersistedState()'] : []), ...(authProvider(document) ? ['AuthSession.instance.restore()'] : [])];
  files.push({
    path: `${GENERATED_ROOT}/app.dart`,
    content: [
      "import 'package:flutter/material.dart';",
      ...(manager === 'getx' ? ["import 'package:get/get.dart';"] : []),
      ...(manager === 'provider' ? ["import 'package:provider/provider.dart';"] : []),
      ...(manager === 'riverpod' ? ["import 'package:flutter_riverpod/flutter_riverpod.dart';"] : []),
      ...(manager === 'bloc' || manager === 'cubit' ? ["import 'package:flutter_bloc/flutter_bloc.dart';"] : []),
      ...(document.languages ? ["import 'package:flutter_localizations/flutter_localizations.dart';"] : []),
      '',
      ...(document.theme?.colors?.length ? ["import 'app_colors.dart';"] : []),
      ...(persists || manager === 'provider' || manager === 'bloc' || manager === 'cubit' ? ["import 'app_state.dart';"] : []),
      ...(authProvider(document) || guards ? ["import 'auth_session.dart';"] : []),
      ...(document.languages ? ["import 'localization.dart';"] : []),
      ...(shell ? ["import 'nav_bar.dart';"] : []),
      ...imports,
      '',
      `/// ${document.appName.replace(/\s+/g, ' ')}`,
      'class VibeForgeApp extends StatelessWidget {',
      '  const VibeForgeApp({super.key});',
      '',
      `  static const startRoute = ${dartString(start.route)};`,
      '',
      '  /// The page for a named route, or null when the route is unknown.',
      '  /// Page parameters come from navigation arguments, or from the query of a URL such as /detail?id=3.',
      '  static Widget? pageFor(String? name, [Object? arguments]) {',
      "    final uri = Uri.tryParse(name ?? '');",
      '    if (uri == null) return null;',
      ...(takesArguments ? ['    final Map<String, Object?> args = arguments is Map<String, Object?> ? arguments : uri.queryParameters;'] : []),
      '    return switch (uri.path) {',
      cases,
      '      _ => null,',
      '    };',
      '  }',
      '',
      ...(waits.length ? [
        `  static final Future<void> _ready = ${waits.length > 1 ? `Future.wait([${waits.join(', ')}])` : waits[0]}.then((_) => _loaded = true);`,
        '', '  /// Once loaded, pages show at once, also in a later test of the same file.', '  static bool _loaded = false;', '',
      ] : []),
      '  static Route<void>? _route(RouteSettings settings) {',
      '    final page = pageFor(settings.name, settings.arguments);',
      '    if (page == null) return null;',
      '    return MaterialPageRoute<void>(settings: settings, builder: (_) => page);',
      '  }',
      '',
      '  @override',
      '  Widget build(BuildContext context) {',
      ...(document.languages ? ['    return ValueListenableBuilder<Locale?>(', '      valueListenable: AppLocale.current,', ...wrapper.open,
        '      locale: locale,', '      supportedLocales: AppLocale.supported,', '      localizationsDelegates: GlobalMaterialLocalizations.delegates,'] : wrapper.open),
      `      title: ${dartString(document.appName)},`,
      ...themeLines(document),
      '      initialRoute: startRoute,',
      '      onGenerateRoute: _route,',
      '      onGenerateInitialRoutes: (initial) => [',
      '        _route(RouteSettings(name: initial)) ?? _route(const RouteSettings(name: startRoute))!,',
      '      ],',
      ...(waits.length ? [
        `      // Pages ${persists ? 'show persisted app state' : document.languages ? 'use the saved language' : 'depend on the saved session'}, so they wait until it has been read from the device.`,
        '      builder: (context, child) => FutureBuilder<void>(',
        '        future: _ready,',
        '        builder: (context, snapshot) => _loaded || snapshot.connectionState == ConnectionState.done ? child! : const SizedBox.shrink(),',
        '      ),',
      ] : []),
      ...wrapper.close,
      '  }',
      '}',
      '',
    ].join('\n'),
  });
  files.push(...testDart(document, files, dartString));
  return files;
}

/**
 * MaterialApp theme arguments. Without a theme the app keeps the Builder's default indigo scheme; a theme sets the seed
 * color and app font for a light and a dark ThemeData, and the mode picks between them.
 */
function themeLines(document: BuilderDocument): string[] {
  const theme = document.theme;
  if (!theme) return ['      theme: ThemeData(colorSchemeSeed: Colors.indigo),'];
  const seed = theme.seedColor ? dartColor(theme.seedColor) : 'Colors.indigo';
  const data = (brightness: 'light' | 'dark') => `ThemeData${args([
    `colorSchemeSeed: ${seed}`,
    `brightness: Brightness.${brightness}`,
    theme.fontFamily && `fontFamily: ${dartString(theme.fontFamily)}`,
    Boolean(theme.colors?.length) && `extensions: const [AppColors.${brightness}]`,
  ])}`;
  return [
    ...indent(`theme: ${data('light')},`, 3).split('\n'),
    ...indent(`darkTheme: ${data('dark')},`, 3).split('\n'),
    `      themeMode: ThemeMode.${theme.mode ?? 'system'},`,
  ];
}

/** One template segment: literal text, or a placeholder and whether it sits inside a JSON string. */
type Segment = { text: string } | { name: string; inString: boolean };

function segments(text: string, pattern: RegExp, names: Set<string>, json: boolean): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
    // Only the private API server's pattern has a second group, a secret's name; the app's has a named one for environment values.
    const name = match[1] ?? (match.groups?.env ? `env:${match.groups.env}` : `secret:${match[2]}`);
    if (!names.has(name) && !/^(?:secret|env):/.test(name)) continue;
    if (match.index > last) out.push({ text: text.slice(last, match.index) });
    out.push({ name, inString: json && insideJsonString(text, match.index) });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Is a position inside a JSON string literal? */
function insideJsonString(text: string, position: number): boolean {
  let inside = false;
  for (let index = 0; index < position; index++) {
    if (inside && text[index] === '\\') index++;
    else if (text[index] === '"') inside = !inside;
  }
  return inside;
}

/** A Dart string expression for a template; a template that is a single String placeholder is the variable itself. */
function templateCode(parts: Segment[], types: Map<string, VarType>, expression: (name: string, inString: boolean) => string | undefined): string {
  if (parts.length === 1 && 'name' in parts[0]) {
    const own = expression(parts[0].name, parts[0].inString);
    if (own !== undefined) return own;
    return types.get(parts[0].name) === 'String' ? parts[0].name : `${parts[0].name}.toString()`;
  }
  let out = '';
  parts.forEach((part, index) => {
    if ('text' in part) { out += dartString(part.text).slice(1, -1); return; }
    const code = expression(part.name, part.inString);
    const next = parts[index + 1];
    if (code !== undefined) out += `\${${code}}`;
    else out += next && 'text' in next && /^[A-Za-z0-9_]/.test(next.text) ? `\${${part.name}}` : `$${part.name}`;
  });
  return `'${out}'`;
}

/** Template code for the private API server: variables as in the app, and secrets read from its environment. */
const serverTemplate = (call: ApiCall) => (text: string, pattern: RegExp, json: boolean, secret: (name: string) => string, variable: (name: string, inString: boolean) => string | undefined) => templateCode(
  segments(text, new RegExp(`${pattern.source}|${secretPattern.source}`), new Set(call.variables.map((entry) => entry.name)), json),
  new Map(call.variables.map((entry) => [entry.name, entry.type])),
  (name, inString) => (name.startsWith('secret:') ? secret(name.slice('secret:'.length)) : variable(name, inString)),
);

/** The request a call sends, as a Dart expression. */
function requestCode(api: ApiDefinitions, call: ApiCall): string {
  if (call.operation) return operationCode(call);
  if (call.private) return `sendPrivateRequest(${dartString(call.name)}, ${dartString(privatePath(call.name))}, {${call.variables.map((variable) => `${dartString(variable.name)}: ${variable.name}`).join(', ')}})`;
  return requestTemplate(api, call);
}
function requestTemplate(api: ApiDefinitions, call: ApiCall): string {
  const names = new Set(call.variables.map((variable) => variable.name));
  const types = new Map(call.variables.map((variable) => [variable.name, variable.type]));
  const withEnv = (pattern: RegExp) => new RegExp(`${pattern.source}|${envPattern.source.replace('(', '(?<env>')}`);
  // In JSON a record is an object; anywhere else it is its JSON text. An enum value is its name.
  const asText = (name: string) => { const type = types.get(name)!; return type === 'String' ? name : isEnumType(type) ? `${name}.name` : isDataType(type) ? `${name}.encode()` : `${name}.toString()`; };
  const custom = (name: string) => (types.has(name) && isCustomType(types.get(name)!) ? asText(name) : undefined);
  const env = (name: string) => (name.startsWith('env:') ? `Environment.${name.slice('env:'.length)}` : undefined);
  const url = templateCode(segments(callUrl(api, call), withEnv(urlPlaceholder), names, false), types,
    (name) => env(name) ?? `Uri.encodeComponent(${asText(name)})`);
  const pairs = (list: { name: string; value: string }[]) => list.map((entry) => `${dartString(entry.name)}: ${templateCode(segments(entry.value, withEnv(urlPlaceholder), names, false), types, (name) => env(name) ?? custom(name))}`);
  const headers = pairs(callHeaders(api, call));
  const params = pairs(call.params);
  const body = call.body.trim()
    ? templateCode(segments(call.body, withEnv(bodyPlaceholder), names, true), types, (name, inString) => (inString ? `jsonInner(${env(name) ?? custom(name) ?? name})` : `jsonEncode(${env(name) ?? (isDataType(types.get(name)!) ? name : custom(name) ?? name)})`))
    : 'null';
  const uri = params.length ? `withQuery(Uri.parse(${url}), {${params.join(', ')}})` : `Uri.parse(${url})`;
  return `sendApiRequest(${dartString(call.method)}, ${uri}, {${headers.join(', ')}}, ${body}${call.signedIn ? ', signedIn: true' : ''})`;
}

function apiCallClass(document: BuilderDocument, call: ApiCall): string {
  const api = document.api!;
  const className = apiClassName(call.name);
  const parameters = [...call.variables.map((variable) => `${typeCode(document, variable.type)} ${variable.name} = ${valueCode(document, variable.initial, variable.type)}`), ...(call.operation?.sql !== undefined ? ["String calledFrom = ''"] : [])];
  const getters = call.paths.map((path) => {
    const steps = parseJsonPath(path.path)!.map((step) => (typeof step === 'number' ? String(step) : dartString(step)));
    return [
      '',
      `  /// ${path.path}`,
      `  static ${path.type === 'List' ? 'List<Object?>' : typeCode(document, path.type)}? ${path.name}(Object? json) => ${jsonRead(document, `jsonAt(json, const <Object>[${steps.join(', ')}])`, path.type)};`,
    ];
  });
  return [
    call.operation ? `/// ${call.name}: ${operationDef(call.operation.kind).label}${call.operation.target ? `, ${call.operation.target}` : ''}`
      : call.private ? `/// ${call.name}: sent by your server, which adds its secrets` : `/// ${call.name}: ${call.method} ${callUrl(api, call).replace(/\s+/g, ' ')}`,
    `class ${className} {`,
    `  static Future<ApiCallResponse> call(${parameters.length ? `{${parameters.join(', ')}}` : ''}) {`,
    `    return ${requestCode(api, call)};`,
    '  }',
    ...getters.flat(),
    '}',
  ].join('\n');
}

/** The API client: plain package:http, one class per call with typed JSON path getters. */
function apiFile(document: BuilderDocument): string {
  const api = document.api!;
  const signedIn = api.calls.some((call) => call.signedIn);
  const files = [...(authProvider(document) && (signedIn || api.calls.some((call) => operationDef(call.operation?.kind ?? 'sqlRun').group === 'Sign-in')) ? ['auth_session'] : []), ...(api.calls.some((call) => call.private || ['Supabase', 'Firebase'].includes(operationDef(call.operation?.kind ?? 'sqlRun').group)) ? ['backend'] : []), ...(usesDatabase(document) ? ['local_database'] : [])];
  const colors = api.calls.some((call) => call.variables.some((variable) => namesColor(document, variable.initial, variable.type)));
  return dartFile([
    "import 'dart:convert';",
    ...(colors ? ["import 'dart:ui' show Color;"] : []),
    '',
    "import 'package:http/http.dart' as http;",
    '',
    ...(files.length ? [...files.map((file) => `import '${file}.dart';`), ''] : []),
    ...(api.calls.some((call) => callTexts(api, call).some((text) => text.includes('[env:'))) ? ["import 'environment.dart';", ''] : []),
    ...(api.calls.some((call) => [...call.variables, ...call.paths].some((entry) => entry.type !== 'List' && isCustomType(entry.type))) ? ["import 'data_types.dart' as data_types;", ''] : []),
    '/// The HTTP client every API call uses. Tests may replace it.',
    'http.Client apiClient = http.Client();',
    '',
    '/// The result of an API call. A request that fails before a response has status code -1.',
    'class ApiCallResponse {',
    "  const ApiCallResponse(this.jsonBody, this.statusCode, this.bodyText, [this._reason = '']);",
    '',
    '  final Object? jsonBody;',
    '  final int statusCode;',
    '  final String bodyText;',
    '  final String _reason;',
    '',
    '  bool get succeeded => statusCode >= 200 && statusCode < 300;',
    '',
    '  /// Why the call failed, in words that are safe to show; empty when it succeeded.',
    '  String get errorMessage {',
    "    if (succeeded || _reason.isNotEmpty) return succeeded ? '' : _reason;",
    "    return statusCode < 0 ? 'Could not reach the server. Check your connection and try again.' : 'The request failed (status $statusCode).';",
    '  }',
    '}',
    '',
    'Future<http.Response> sendHttp(String method, Uri uri, Map<String, String> headers, String? body) async {',
    '  final request = http.Request(method, uri)..headers.addAll(headers);',
    '  if (body != null) {',
    "    if (!request.headers.keys.any((name) => name.toLowerCase() == 'content-type')) {",
    "      request.headers['content-type'] = 'application/json; charset=utf-8';",
    '    }',
    '    request.body = body;',
    '  }',
    '  return http.Response.fromStream(await apiClient.send(request).timeout(const Duration(seconds: 30)));',
    '}',
    '',
    'String bodyText(http.Response response) => utf8.decode(response.bodyBytes, allowMalformed: true);',
    '',
    '/// The JSON of a response, or null when it has none.',
    'Object? decodeJson(http.Response response) {',
    '  try {',
    '    return jsonDecode(bodyText(response));',
    '  } on FormatException {',
    '    return null;',
    '  }',
    '}',
    '',
    `Future<ApiCallResponse> sendApiRequest(String method, Uri uri, Map<String, String> headers, String? body${signedIn ? ', {bool signedIn = false}' : ''}) async {`,
    '  try {',
    ...(signedIn ? [
      "    if (signedIn && !AuthSession.instance.signedIn) return const ApiCallResponse(null, 401, '', 'Sign in to continue.');",
      '    final response = signedIn',
      "        ? await AuthSession.instance.authorized((token) async => token.isEmpty ? http.Response('', 401) : await sendHttp(method, uri, {...headers, 'authorization': 'Bearer $token'}, body))",
      '        : await sendHttp(method, uri, headers, body);',
      "    if (signedIn && !AuthSession.instance.signedIn) return const ApiCallResponse(null, 401, '', 'Sign in to continue.');",
    ] : ['    final response = await sendHttp(method, uri, headers, body);']),
    '    return ApiCallResponse(decodeJson(response), response.statusCode, bodyText(response));',
    '  } on Exception catch (error) {',
    '    return ApiCallResponse(null, -1, error.toString());',
    '  }',
    '}',
    '',
    'Uri withQuery(Uri uri, Map<String, String> params) => uri.replace(queryParameters: {...uri.queryParameters, ...params});',
    '',
    '/// The value at a JSON path of keys and indexes, or null when it is absent.',
    'Object? jsonAt(Object? json, List<Object> path) {',
    '  var current = json;',
    '  for (final step in path) {',
    '    if (step is int && current is List && step < current.length) {',
    '      current = current[step];',
    '    } else if (step is String && current is Map && current.containsKey(step)) {',
    '      current = current[step];',
    '    } else {',
    '      return null;',
    '    }',
    '  }',
    '  return current;',
    '}',
    '',
    "String? jsonString(Object? value) => value is String ? value : value is num || value is bool ? '$value' : null;",
    '',
    'int? jsonInt(Object? value) => value is int ? value : value is double && value.isFinite && value == value.roundToDouble() ? value.toInt() : null;',
    '',
    'double? jsonDouble(Object? value) => value is num ? value.toDouble() : null;',
    '',
    usesDatabase(document) ? '/// SQLite keeps a bool as 1 or 0.\nbool? jsonBool(Object? value) => value is bool ? value : value == 1 ? true : value == 0 ? false : null;' : 'bool? jsonBool(Object? value) => value is bool ? value : null;',
    '',
    'List<Object?>? jsonList(Object? value) => value is List ? value : null;',
    '',
    '/// A value as the inside of a JSON string, for a variable placed in quotes in a request body.',
    'String jsonInner(Object value) {',
    '  final text = jsonEncode(value.toString());',
    '  return text.substring(1, text.length - 1);',
    '}',
    '',
    ...api.calls.flatMap((call) => [apiCallClass(document, call), '']),
  ]);
}

/** Entry point for a project whose app is owned by the Builder. Written only on explicit request. */
export function entryPoint(): string {
  return [
    "import 'package:flutter/material.dart';",
    '',
    "import 'vibeforge/app.dart';",
    '',
    'void main() => runApp(const VibeForgeApp());',
    '',
  ].join('\n');
}

/** Starter code for a custom widget: a StatelessWidget with the defined parameters. The developer owns it from then on. */
export function customWidgetStarter(custom: CustomWidgetDef): string {
  const params = custom.params ?? [];
  const fields = params.map((param) => `  final ${param.type} ${param.name};`);
  return [
    "import 'package:flutter/material.dart';",
    '',
    `/// ${custom.name}: your own widget code. The Flutter Builder places it and passes its values, and never changes this file.`,
    `class ${custom.name} extends StatelessWidget {`,
    `  const ${custom.name}({${['super.key', ...params.map((param) => `this.${param.name} = ${literal(param.initial, param.type)}`)].join(', ')}});`,
    ...(fields.length ? ['', ...fields] : []),
    '',
    '  @override',
    '  Widget build(BuildContext context) {',
    `    return Text(${dartString(custom.name)});`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/** Starter code for a custom action: an async top-level function with the defined parameters, owned by the developer from then on. */
/** A new custom function file: a plain function that returns the type's default until the developer edits it. */
export function customFunctionStarter(custom: CustomFunctionDef): string {
  const params = (custom.params ?? []).map((param) => `${param.type} ${param.name} = ${literal(param.initial, param.type)}`);
  const needsUi = custom.returns === 'Color' || (custom.params ?? []).some((param) => param.type === 'Color');
  return [
    ...(needsUi ? ["import 'package:flutter/material.dart';", ''] : []),
    `/// ${custom.name}: your own function. The Flutter Builder uses its result as a value and never changes this file.`,
    '/// Keep it quick and free of side effects: it can run each time a page builds.',
    `${custom.returns} ${custom.name}(${params.length ? `{${params.join(', ')}}` : ''}) {`,
    `  return ${literal(defaultValue(custom.returns), custom.returns)};`,
    '}',
    '',
  ].join('\n');
}

export function customActionStarter(custom: CustomActionDef): string {
  const params = (custom.params ?? []).map((param) => `${param.type} ${param.name} = ${literal(param.initial, param.type)}`);
  const returns = custom.returns ? `Future<${custom.returns}>` : 'Future<void>';
  return [
    "import 'package:flutter/material.dart';",
    '',
    `/// ${custom.name}: your own action code. The Flutter Builder runs it from actions and never changes this file.`,
    `${returns} ${custom.name}(BuildContext context${params.length ? `, {${params.join(', ')}}` : ''}) async {`,
    ...(custom.returns ? [`  return ${literal(defaultValue(custom.returns), custom.returns)};`] : ['  // Your code here.']),
    '}',
    '',
  ].join('\n');
}
