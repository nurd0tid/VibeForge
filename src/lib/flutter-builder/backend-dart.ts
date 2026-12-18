// Dart for backend operations: Supabase and Firebase over their REST interfaces, the session, the local database and the
// developer-run server for private API calls. Keys of signed-in users and refusals from a server never reach the UI as raw text.
import { bodyPlaceholder, callHeaders, callUrl, urlPlaceholder, type ApiCall, type ApiDefinitions } from './api.ts';
import { authProvider, boundSql, fieldVariable, fixedValue, operationDef, operationsIn, secretsOf, sqlStatements, type BackendField, type BackendFilter, type BackendOperation } from './backend.ts';
import { dartString } from './dart.ts';
import type { ApiType, VarType } from './logic.ts';
import type { BuilderDocument } from './model.ts';

/** The lines as one file, with a block around the statement of each one-line `if`, which the formatter may have to break. */
export const dartFile = (lines: string[]) => lines.join('\n').split('\n').map((line) => {
  const start = /^(\s*)if \(/.exec(line);
  if (!start || !line.endsWith(';')) return line;
  let depth = 0;
  for (let index = start[0].length - 1; index < line.length; index++) {
    if (line[index] === '(') depth += 1;
    else if (line[index] === ')' && --depth === 0) return line[index + 2] === '{' ? line : `${line.slice(0, index + 1)} {\n${start[1]}  ${line.slice(index + 2)}\n${start[1]}}`;
  }
  return line;
}).join('\n');

/** The private API server: next to lib/, so no part of it is compiled into the app. */
export const SERVER_FILE = 'vibeforge_server/server.dart';
export const usesBackendFile = (document: BuilderDocument) => operationsIn(document).some(({ operation }) => ['Supabase', 'Firebase'].includes(operationDef(operation.kind).group) || operationDef(operation.kind).auth === 'supabase') || Boolean(document.api?.calls.some((call) => call.private));
export const usesDatabase = (document: BuilderDocument) => operationsIn(document).some(({ operation }) => operationDef(operation.kind).needs === 'database');
/** The path a private call has on the server, such as `get-rate` for "Get rate". */
export const privatePath = (name: string) => name.trim().toLowerCase().split(/\s+/).join('-');

const fixedCode = (field: BackendField) => {
  const value = fixedValue(field.type, field.value)!;
  return typeof value === 'string' ? dartString(value) : field.type === 'double' && Number.isInteger(value) ? `${value}.0` : String(value);
};
const valueCode = (field: BackendField) => fieldVariable(field.value) ?? fixedCode(field);
const asText = (field: BackendField) => (['String', 'timestamp'].includes(field.type) ? valueCode(field) : fieldVariable(field.value) ? `${valueCode(field)}.toString()` : dartString(field.value));
/** A Firestore value names its type, so an int and a double stay apart on the web too. */
const firestoreValue = (field: BackendField) => {
  const code = valueCode(field);
  if (field.type === 'int') return `{'integerValue': ${asText(field)}}`;
  return `{'${{ String: 'stringValue', double: 'doubleValue', bool: 'booleanValue', timestamp: 'timestampValue' }[field.type]}': ${code}}`;
};
const map = (entries: string[]) => `{${entries.join(', ')}}`;
const fieldMap = (fields: BackendField[]) => map(fields.map((field) => `${dartString(field.name)}: ${valueCode(field)}`));
const firestoreMap = (fields: BackendField[]) => map(fields.map((field) => `${dartString(field.name)}: ${firestoreValue(field)}`));
const pathList = (parts: string[]) => `[${parts.map((part) => fieldVariable(part) ?? dartString(part)).join(', ')}]`;

const supabaseOps = { '==': 'eq', '!=': 'neq', '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte', contains: 'ilike' } as const;
const firestoreOps = { '==': 'EQUAL', '!=': 'NOT_EQUAL', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL', '>': 'GREATER_THAN', '>=': 'GREATER_THAN_OR_EQUAL', contains: 'ARRAY_CONTAINS' } as const;
function supabaseQuery(operation: BackendOperation): string {
  const filters = new Map<string, string[]>();
  for (const filter of operation.filters ?? []) {
    const code = filter.op === 'contains' ? `'ilike.\${containing(${valueCode(filter)})}'`
      : fieldVariable(filter.value) ? `'${supabaseOps[filter.op]}.$${fieldVariable(filter.value)}'` : dartString(`${supabaseOps[filter.op]}.${filter.value}`);
    filters.set(filter.name, [...(filters.get(filter.name) ?? []), code]);
  }
  return map([
    ...[...filters].map(([name, codes]) => `${dartString(name)}: [${codes.join(', ')}]`),
    ...(operation.order ? [`'order': ['${operation.order.name}.${operation.order.descending ? 'desc' : 'asc'}']`] : []),
    ...(operation.limit ? [`'limit': ['${operation.limit}']`] : []),
    ...(operation.conflict ? [`'on_conflict': [${dartString(operation.conflict.join(','))}]`] : []),
  ]);
}
function firestoreQuery(operation: BackendOperation, collection: string): string {
  const path = (name: string) => `{'fieldPath': ${dartString(name)}}`;
  const filters = (operation.filters ?? []).map((filter: BackendFilter) => `{'fieldFilter': {'field': ${path(filter.name)}, 'op': '${firestoreOps[filter.op]}', 'value': ${firestoreValue(filter)}}}`);
  return map([
    `'from': [{'collectionId': ${dartString(collection)}}]`,
    ...(filters.length === 1 ? [`'where': ${filters[0]}`] : filters.length ? [`'where': {'compositeFilter': {'op': 'AND', 'filters': [${filters.join(', ')}]}}`] : []),
    ...(operation.order ? [`'orderBy': [{'field': ${path(operation.order.name)}, 'direction': '${operation.order.descending ? 'DESCENDING' : 'ASCENDING'}'}]`] : []),
    ...(operation.limit ? [`'limit': ${operation.limit}`] : []),
  ]);
}

/** The expression a generated operation class returns. */
export function operationCode(call: ApiCall): string {
  const operation = call.operation!;
  const name = dartString(call.name);
  const fields = operation.fields ?? [];
  const value = (field: string) => valueCode(fields.find((entry) => entry.name === field)!);
  const parts = operation.target?.split('/') ?? [];
  const table = dartString(operation.target ?? '');
  const query = `query: ${supabaseQuery(operation)}`;
  switch (operation.kind) {
    case 'supabaseQuery': return `supabaseRequest(${name}, 'GET', ${table}, ${query})`;
    case 'supabaseInsert': return `supabaseRequest(${name}, 'POST', ${table}, body: ${fieldMap(fields)}, one: true)`;
    case 'supabaseUpsert': return `supabaseRequest(${name}, 'POST', ${table}, ${query}, body: ${fieldMap(fields)}, one: true, merge: true)`;
    case 'supabaseUpdate': return `supabaseRequest(${name}, 'PATCH', ${table}, ${query}, body: ${fieldMap(fields)}, mustMatch: true)`;
    case 'supabaseDelete': return `supabaseRequest(${name}, 'DELETE', ${table}, ${query}, mustMatch: true)`;
    case 'supabaseRpc': return `supabaseRequest(${name}, 'POST', ${dartString(`rpc/${operation.target}`)}, body: ${fieldMap(fields)})`;
    case 'firestoreQuery': return `firestoreQuery(${name}, ${pathList(parts.slice(0, -1))}, ${firestoreQuery(operation, parts.at(-1)!)})`;
    case 'firestoreGet': return `firestoreDocument(${name}, 'GET', ${pathList(parts)})`;
    case 'firestoreCreate': return parts.length % 2
      ? `firestoreCreate(${name}, ${pathList(parts)}, ${firestoreMap(fields)})`
      : `firestoreCreate(${name}, ${pathList(parts.slice(0, -1))}, ${firestoreMap(fields)}, id: ${fieldVariable(parts.at(-1)!) ?? dartString(parts.at(-1)!)})`;
    case 'firestoreUpdate': return `firestoreDocument(${name}, 'PATCH', ${pathList(parts)}, fields: ${firestoreMap(fields)})`;
    case 'firestoreDelete': return `firestoreDocument(${name}, 'DELETE', ${pathList(parts)})`;
    case 'supabaseSignIn': case 'firebaseSignIn': return `AuthSession.instance.signIn(${value('email')}, ${value('password')})`;
    case 'supabaseSignUp': case 'firebaseSignUp': return `AuthSession.instance.signIn(${value('email')}, ${value('password')}, create: true)`;
    case 'customSignIn': return `AuthSession.instance.signInWithToken(${value('token')}, userId: ${value('userId')}, userEmail: ${value('userEmail')}, expiresInSeconds: ${value('expiresInSeconds')})`;
    case 'signOut': return 'AuthSession.instance.signOut()';
    case 'sqlQuery': case 'sqlRun': {
      const { sql, variables } = boundSql(sqlStatements(operation.sql!)[0]);
      const bound = variables.map((variable) => (call.variables.find((entry) => entry.name === variable)?.type === 'bool' ? `${variable} ? 1 : 0` : variable));
      return `LocalDatabase.${operation.kind === 'sqlQuery' ? 'read' : 'change'}(${name}, calledFrom, ${dartString(sql)}, [${bound.join(', ')}])`;
    }
  }
}

const supabasePart = (url: string, key: string, auth: boolean) => [
  `const supabaseUrl = ${dartString(url.replace(/\/+$/, ''))};`,
  '/// The publishable (anon) key. It is public: row policies in the database decide what it may do.',
  `const supabaseKey = ${dartString(key)};`,
  '',
  'Map<String, String> supabaseHeaders([String token = \'\']) => {',
  "      'apikey': supabaseKey,",
  "      // Only a token is a bearer credential; the newer publishable keys are not.",
  "      if (token.isNotEmpty) 'authorization': 'Bearer $token' else if (supabaseKey.startsWith('eyJ')) 'authorization': 'Bearer $supabaseKey',",
  "      'content-type': 'application/json',",
  '    };',
  '',
  '/// Text that contains [text], with its own wildcards taken literally.',
  "String containing(String text) => '*${text.replaceAllMapped(RegExp(r'[\\\\%_*]'), (match) => match[0] == '*' ? '_' : '\\\\${match[0]}')}*';",
  '',
  '/// A request to a table or function of the Supabase project, as the signed-in user when there is one.',
  'Future<ApiCallResponse> supabaseRequest(',
  '  String operation,',
  '  String method,',
  '  String target, {',
  '  Map<String, List<String>> query = const {},',
  '  Map<String, Object?>? body,',
  '  bool one = false,',
  '  bool merge = false,',
  '  bool mustMatch = false,',
  '}) async {',
  "  final uri = Uri.parse('$supabaseUrl/rest/v1/$target').replace(queryParameters: query.isEmpty ? null : query);",
  '  final result = await sendBackend(',
  '    operation,',
  '    (token) => sendHttp(method, uri, {',
  '      ...supabaseHeaders(token),',
  "      'accept': one ? 'application/vnd.pgrst.object+json' : 'application/json',",
  "      if (method != 'GET' && !target.startsWith('rpc/')) 'prefer': '${merge ? 'resolution=merge-duplicates,' : ''}return=representation',",
  '    }, body == null ? null : jsonEncode(body)),',
  '    explain: explainSupabase,',
  ...(auth ? ['    session: true,'] : []),
  '  );',
  '  final rows = result.jsonBody;',
  "  // A row policy hides rows instead of refusing, so 'nothing changed' must not look like success.",
  '  if (mustMatch && result.succeeded && rows is List && rows.isEmpty) {',
  "    return const ApiCallResponse(null, 404, '', 'No matching row was found, or you may not change it.');",
  '  }',
  '  return result;',
  '}',
  '',
  'String explainSupabase(int status, Object? json) {',
  "  final code = json is Map ? '${json['code'] ?? ''}' : '';",
  '  return switch (code) {',
  "    '42501' => 'You do not have permission to do this.',",
  "    '23505' => 'This already exists.',",
  "    '23502' => 'A required value is missing.',",
  "    '23503' => 'This refers to something that does not exist.',",
  "    '23514' || '22P02' || '22003' || '22007' || '22008' => 'A value is not allowed here.',",
  "    '42P01' || '42703' || '42883' || 'PGRST202' || 'PGRST204' || 'PGRST205' => 'The app and the database do not match. Check the table, column or function name.',",
  auth ? "    _ => status == 401 ? 'Sign in to continue.' : status == 403 ? 'You do not have permission to do this.' : ''," : "    _ => status == 401 || status == 403 ? 'You do not have permission to do this.' : '',",
  '  };',
  '}',
  '',
];

const firestorePart = (projectId: string, url: string, auth: boolean) => [
  `const firestoreRoot = ${dartString(`${url.replace(/\/+$/, '')}/v1/projects/${projectId}/databases/(default)/documents`)};`,
  '',
  "/// The address of a collection or document, or null when a part is empty or would point somewhere else.",
  'Uri? firestoreUri(List<String> path, {String suffix = \'\', Map<String, Object>? query}) {',
  "  if (path.any((part) => part.isEmpty || part == '.' || part == '..' || part.contains('/'))) return null;",
  "  return Uri.parse('$firestoreRoot${path.map((part) => '/${Uri.encodeComponent(part)}').join()}$suffix').replace(queryParameters: query);",
  '}',
  '',
  "const _noDocument = ApiCallResponse(null, 400, '', 'Choose a document first.');",
  "Map<String, String> _firestoreHeaders(String token) => {if (token.isNotEmpty) 'authorization': 'Bearer $token', 'content-type': 'application/json'};",
  '',
  '/// Reads, changes or deletes one document. Changing and deleting fail when it does not exist.',
  'Future<ApiCallResponse> firestoreDocument(String operation, String method, List<String> path, {Map<String, Object?>? fields}) async {',
  '  final uri = firestoreUri(path, query: method == \'GET\' ? null : {',
  "    'currentDocument.exists': 'true',",
  "    if (fields != null) 'updateMask.fieldPaths': fields.keys.toList(),",
  '  });',
  '  if (uri == null) return _noDocument;',
  '  return sendBackend(',
  '    operation,',
  '    (token) => sendHttp(method, uri, _firestoreHeaders(token), fields == null ? null : jsonEncode({\'fields\': fields})),',
  '    explain: explainFirestore,',
  ...(auth ? ['    session: true,'] : []),
  '    read: documentJson,',
  '  );',
  '}',
  '',
  '/// Adds one document. With an [id], a document that already has it is kept and the request fails.',
  'Future<ApiCallResponse> firestoreCreate(String operation, List<String> collection, Map<String, Object?> fields, {String? id}) async {',
  "  final uri = id == '' ? null : firestoreUri(collection, query: id == null ? null : {'documentId': id});",
  '  if (uri == null) return _noDocument;',
  '  return sendBackend(',
  '    operation,',
  "    (token) => sendHttp('POST', uri, _firestoreHeaders(token), jsonEncode({'fields': fields})),",
  '    explain: explainFirestore,',
  ...(auth ? ['    session: true,'] : []),
  '    read: documentJson,',
  '  );',
  '}',
  '',
  'Future<ApiCallResponse> firestoreQuery(String operation, List<String> parent, Map<String, Object?> query) async {',
  "  final uri = firestoreUri(parent, suffix: ':runQuery');",
  '  if (uri == null) return _noDocument;',
  '  return sendBackend(',
  '    operation,',
  "    (token) => sendHttp('POST', uri, _firestoreHeaders(token), jsonEncode({'structuredQuery': query})),",
  '    explain: explainFirestore,',
  ...(auth ? ['    session: true,'] : []),
  '    read: (json) => [',
  '      if (json is List)',
  '        for (final entry in json)',
  "          if (entry is Map && entry['document'] != null) documentJson(entry['document']),",
  '    ],',
  '  );',
  '}',
  '',
  "/// A document as plain JSON: its fields, with its ID as `id`.",
  'Object? documentJson(Object? document) {',
  "  if (document is! Map || document['name'] is! String) return <String, Object?>{};",
  "  final fields = document['fields'];",
  '  return <String, Object?>{',
  "    if (fields is Map) for (final entry in fields.entries) '${entry.key}': _plain(entry.value),",
  "    'id': (document['name'] as String).split('/').last,",
  '  };',
  '}',
  '',
  'Object? _plain(Object? value) {',
  '  if (value is! Map || value.isEmpty) return null;',
  '  final content = value.values.first;',
  '  return switch (value.keys.first) {',
  "    'integerValue' => int.tryParse('$content'),",
  "    'doubleValue' => content is num ? content.toDouble() : null,",
  "    'arrayValue' => [if (content is Map && content['values'] is List) for (final item in content['values'] as List) _plain(item)],",
  "    'mapValue' => {if (content is Map && content['fields'] is Map) for (final entry in (content['fields'] as Map).entries) '${entry.key}': _plain(entry.value)},",
  "    'nullValue' => null,",
  '    _ => content,',
  '  };',
  '}',
  '',
  'String explainFirestore(int status, Object? json) {',
  '  final body = json is List && json.isNotEmpty ? json.first : json;',
  "  final error = body is Map ? body['error'] : null;",
  "  final code = error is Map ? '${error['status'] ?? ''}' : '';",
  "  final detail = error is Map ? '${error['message'] ?? ''}' : '';",
  '  return switch (code) {',
  "    'PERMISSION_DENIED' => 'You do not have permission to do this.',",
  "    'UNAUTHENTICATED' => 'Sign in to continue.',",
  "    'NOT_FOUND' => 'This no longer exists.',",
  "    'ALREADY_EXISTS' => 'This already exists.',",
  "    // Firestore's own message holds the link that creates the index; it is in the debug console.",
  "    'FAILED_PRECONDITION' when detail.contains('index') => 'This list needs a database index that has not been created yet.',",
  "    'FAILED_PRECONDITION' => 'This no longer exists.',",
  "    'INVALID_ARGUMENT' => 'A value is not allowed here.',",
  "    'RESOURCE_EXHAUSTED' => 'Too many requests. Wait a moment and try again.',",
  "    _ => status == 401 || status == 403 ? 'You do not have permission to do this.' : '',",
  '  };',
  '}',
  '',
];

/** Requests to Supabase, Firestore and the private API server. Null when the app uses none of them. */
export function backendFile(document: BuilderDocument): string {
  const { supabase, firebase, server } = document.backend ?? {};
  const operations = operationsIn(document).map(({ operation }) => operationDef(operation.kind));
  const provider = authProvider(document);
  const usesSupabase = Boolean(supabase) && (operations.some((def) => def.group === 'Supabase') || provider === 'supabase');
  const usesFirestore = Boolean(firebase) && operations.some((def) => def.group === 'Firebase');
  const isPrivate = Boolean(server) && Boolean(document.api?.calls.some((call) => call.private));
  // A session token goes only to the service that issued it, or to the developer's own server when that checks sign-ins.
  const session = (usesSupabase && provider === 'supabase') || (usesFirestore && provider === 'firebase') || (isPrivate && Boolean(server!.requireSignIn));
  return dartFile([
    "import 'dart:convert';",
    '',
    "import 'package:flutter/foundation.dart';",
    "import 'package:http/http.dart' as http;",
    '',
    "import 'api_calls.dart';",
    ...(session ? ["import 'auth_session.dart';"] : []),
    '',
    '/// Sends a request and reads its JSON. A refusal becomes a message that is safe to show; the details go only to the',
    '/// debug console, without tokens or the request itself.',
    'Future<ApiCallResponse> sendBackend(',
    '  String operation,',
    '  Future<http.Response> Function(String token) send, {',
    '  required String Function(int status, Object? json) explain,',
    '  Object? Function(Object? json)? read,',
    ...(session ? ['  bool session = false,'] : []),
    '}) async {',
    '  try {',
    `    final response = await (${session ? "session ? AuthSession.instance.authorized(send) : send('')" : "send('')"});`,
    '    final json = decodeJson(response);',
    '    final status = response.statusCode;',
    "    if (status >= 200 && status < 300) return ApiCallResponse(read == null ? json : read(json), status, bodyText(response));",
    "    if (kDebugMode) debugPrint('$operation was refused with status $status. ${_detail(json)}');",
    "    return ApiCallResponse(null, status, '', explain(status, json));",
    '  } on Exception catch (error) {',
    "    if (kDebugMode) debugPrint('$operation could not reach the server (${error.runtimeType}).');",
    "    return const ApiCallResponse(null, -1, '');",
    '  }',
    '}',
    '',
    "/// A server's own error code and message, for the developer.",
    'String _detail(Object? json) {',
    '  final body = json is List && json.isNotEmpty ? json.first : json;',
    "  final error = body is Map && body['error'] is Map ? body['error'] : body;",
    "  return error is Map ? [error['code'], error['status'], error['message'], error['hint']].where((part) => part != null).join(' · ') : '';",
    '}',
    '',
    ...(usesSupabase ? supabasePart(supabase!.url, supabase!.key, provider === 'supabase') : []),
    ...(usesFirestore ? firestorePart(firebase!.projectId, firebase!.firestoreUrl ?? 'https://firestore.googleapis.com', provider === 'firebase') : []),
    ...(isPrivate ? [
      '/// Your server for private API calls. It adds the secrets; the app sends only the values.',
      `const privateApiUrl = ${dartString(server!.url.replace(/\/+$/, ''))};`,
      '',
      'Future<ApiCallResponse> sendPrivateRequest(String operation, String path, Map<String, Object?> values) => ' + 'sendBackend(',
      '      operation,',
      `      (token) => sendHttp('POST', Uri.parse('$privateApiUrl/$path'), {${server!.requireSignIn ? "if (token.isNotEmpty) 'authorization': 'Bearer $token', " : ''}'content-type': 'application/json'}, jsonEncode(values)),`,
      '      explain: (status, json) => switch (json is Map ? json[\'vibeforgeError\'] : null) {',
      "        'sign_in' => 'Sign in to continue.',",
      "        'not_configured' || 'unknown_request' || 'credential_refused' => 'This request is not set up on the server yet.',",
      "        'unreachable' => 'The service could not be reached. Try again later.',",
      "        _ => '',",
      '      },',
      ...(server!.requireSignIn ? ['      session: true,'] : []),
      '    );',
      '',
    ] : []),
  ]);
}

/** The signed-in session, kept in the device's secure storage, and the gate for pages that require sign-in. */
export function authFile(document: BuilderDocument): string {
  const provider = authProvider(document)!;
  const { firebase, signInPage } = document.backend ?? {};
  const google = (path: string, host: string) => dartString(`${(firebase?.authUrl ?? '').replace(/\/+$/, '')}${firebase?.authUrl ? '/' : 'https://'}${host}/${path}?key=${firebase?.apiKey ?? ''}`);
  const custom = provider === 'custom';
  const supabase = provider === 'supabase';
  const guards = signInPage && document.pages.some((page) => page.requiresSignIn);
  return dartFile([
    ...(custom ? ["import 'dart:async';"] : []),
    "import 'dart:convert';",
    '',
    guards ? "import 'package:flutter/material.dart';" : "import 'package:flutter/foundation.dart';",
    "import 'package:flutter_secure_storage/flutter_secure_storage.dart';",
    "import 'package:http/http.dart' as http;",
    '',
    "import 'api_calls.dart';",
    ...(supabase ? ["import 'backend.dart';"] : []),
    '',
    "/// The signed-in user. The token stays here and in the device's secure storage; pages read only [signedIn], [userId] and [userEmail].",
    'class AuthSession extends ChangeNotifier {',
    '  AuthSession._();',
    '',
    '  static final AuthSession instance = AuthSession._();',
    "  static const _key = 'vibeforge.session';",
    '  static const _storage = FlutterSecureStorage();',
    '',
    "  String _userId = '';",
    "  String _userEmail = '';",
    "  String _token = '';",
    ...(custom ? [] : ["  String _refreshToken = '';"]),
    '  DateTime? _expires;',
    ...(custom ? ['  Timer? _ending;'] : ['  Future<void>? _renewing;']),
    '',
    '  bool get signedIn => _token.isNotEmpty;',
    '  String get userId => _userId;',
    '  String get userEmail => _userEmail;',
    '',
    '  /// Reads the session saved on this device. The app waits for it before showing a page.',
    '  Future<void> restore() async {',
    '    try {',
    '      final saved = await _storage.read(key: _key);',
    "      final json = saved == null ? null : jsonDecode(saved);",
    "      if (json is! Map || json['token'] is! String) return;",
    "      _token = json['token'] as String;",
    ...(custom ? [] : ["      _refreshToken = '${json['refreshToken'] ?? ''}';"]),
    "      _userId = '${json['userId'] ?? ''}';",
    "      _userEmail = '${json['userEmail'] ?? ''}';",
    "      _expires = DateTime.tryParse('${json['expires'] ?? ''}');",
    ...(custom ? ['      if (_expired) {\n        await clear();\n        return;\n      }', '      _endOnTime();'] : []),
    '      notifyListeners();',
    '    } on Exception {',
    "      // Secure storage is unavailable or damaged: the user signs in again.",
    '    }',
    '  }',
    '',
    `  Future<void> _start({required String token, ${custom ? '' : 'required String refreshToken, '}required String userId, required String userEmail, required int expiresIn}) async {`,
    '    _token = token;',
    ...(custom ? [] : ['    _refreshToken = refreshToken;']),
    '    _userId = userId;',
    '    _userEmail = userEmail;',
    '    _expires = expiresIn > 0 ? DateTime.now().add(Duration(seconds: expiresIn)) : null;',
    ...(custom ? ['    _endOnTime();'] : []),
    '    notifyListeners();',
    '    try {',
    '      await _storage.write(',
    '        key: _key,',
    `        value: jsonEncode({'token': token, ${custom ? '' : "'refreshToken': refreshToken, "}'userId': userId, 'userEmail': userEmail, 'expires': _expires?.toIso8601String()}),`,
    '      );',
    '    } on Exception {',
    "      // The session still works until the app closes.",
    '    }',
    '  }',
    '',
    '  /// Forgets the session on this device.',
    '  Future<void> clear() async {',
    ...(custom ? ['    _ending?.cancel();'] : ["    _refreshToken = '';"]),
    "    _token = '';",
    "    _userId = '';",
    "    _userEmail = '';",
    '    _expires = null;',
    '    notifyListeners();',
    '    try {',
    '      await _storage.delete(key: _key);',
    '    } on Exception {',
    "      // Nothing was saved, or secure storage is unavailable.",
    '    }',
    '  }',
    '',
    ...(custom ? [
      '  bool get _expired => _expires != null && !DateTime.now().isBefore(_expires!);',
      '',
      '  /// Signs out when the token expires, so a protected page does not stay open.',
      '  void _endOnTime() {',
      '    _ending?.cancel();',
      '    final left = _expires?.difference(DateTime.now());',
      '    if (left != null && left < const Duration(days: 20)) _ending = Timer(left.isNegative ? Duration.zero : left, clear);',
      '  }',
      '',
      "  /// Keeps a token your own backend issued. [expiresInSeconds] 0 means the token does not say when it ends.",
      "  Future<ApiCallResponse> signInWithToken(String token, {required String userId, String userEmail = '', int expiresInSeconds = 0}) async {",
      "    if (token.trim().isEmpty || token.contains(RegExp(r'\\s'))) return const ApiCallResponse(null, 400, '', 'Could not sign in. Try again.');",
      '    await _start(token: token, userId: userId, userEmail: userEmail, expiresIn: expiresInSeconds);',
      "    return ApiCallResponse({'userId': userId, 'userEmail': userEmail}, 200, '');",
      '  }',
      '',
      '  Future<ApiCallResponse> signOut() async {',
      '    await clear();',
      "    return const ApiCallResponse(null, 200, '');",
      '  }',
      '',
      '  /// Sends a request with the token. A token the server no longer accepts ends the session.',
      '  Future<http.Response> authorized(Future<http.Response> Function(String token) send) async {',
      '    if (_expired) await clear();',
      '    final token = _token;',
      '    final response = await send(token);',
      '    if (response.statusCode == 401 && token.isNotEmpty && token == _token) await clear();',
      '    return response;',
      '  }',
    ] : [
      '  /// Signs in with an email address and password, or creates the account first. The answer never holds a token.',
      '  Future<ApiCallResponse> signIn(String email, String password, {bool create = false}) async {',
      '    try {',
      ...(supabase ? [
        "      final uri = Uri.parse('$supabaseUrl/auth/v1/${create ? 'signup' : 'token?grant_type=password'}');",
        "      final response = await sendHttp('POST', uri, supabaseHeaders(), jsonEncode({'email': email.trim(), 'password': password}));",
      ] : [
        `      final uri = Uri.parse(create ? ${google('v1/accounts:signUp', 'identitytoolkit.googleapis.com')} : ${google('v1/accounts:signInWithPassword', 'identitytoolkit.googleapis.com')});`,
        "      final response = await sendHttp('POST', uri, {'content-type': 'application/json'}, jsonEncode({'email': email.trim(), 'password': password, 'returnSecureToken': true}));",
      ]),
      '      final json = decodeJson(response);',
      "      if (json is! Map || response.statusCode >= 300) return ApiCallResponse(null, response.statusCode, '', _explain(json));",
      ...(supabase ? [
        "      final user = json['user'] is Map ? json['user'] as Map : json;",
        "      final token = json['access_token'];",
        "      if (token is! String) return const ApiCallResponse(null, 202, '', 'Confirm your email address, then sign in.');",
        "      final userId = '${user['id'] ?? ''}';",
        "      final userEmail = '${user['email'] ?? ''}';",
        "      await _start(token: token, refreshToken: '${json['refresh_token'] ?? ''}', userId: userId, userEmail: userEmail, expiresIn: int.tryParse('${json['expires_in']}') ?? 3600);",
      ] : [
        "      final token = json['idToken'];",
        "      if (token is! String) return const ApiCallResponse(null, 502, '', 'Could not sign in. Try again.');",
        "      final userId = '${json['localId'] ?? ''}';",
        "      final userEmail = '${json['email'] ?? ''}';",
        "      await _start(token: token, refreshToken: '${json['refreshToken'] ?? ''}', userId: userId, userEmail: userEmail, expiresIn: int.tryParse('${json['expiresIn']}') ?? 3600);",
      ]),
      "      return ApiCallResponse({'userId': userId, 'userEmail': userEmail}, 200, '');",
      '    } on Exception {',
      "      return const ApiCallResponse(null, -1, '');",
      '    }',
      '  }',
      '',
      '  static String _explain(Object? json) {',
      ...(supabase ? ["    final code = json is Map ? '${json['error_code'] ?? json['error'] ?? ''}' : '';"] : [
        "    final error = json is Map ? json['error'] : null;",
        "    final code = error is Map ? '${error['message'] ?? ''}'.split(' ').first : '';",
      ]),
      '    return switch (code) {',
      ...(supabase ? [
        "      'invalid_credentials' || 'invalid_grant' => 'The email or password is not correct.',",
        "      'email_not_confirmed' => 'Confirm your email address, then sign in.',",
        "      'user_already_exists' || 'email_exists' => 'An account with this email already exists.',",
        "      'weak_password' => 'Choose a stronger password.',",
        "      'over_request_rate_limit' || 'over_email_send_rate_limit' => 'Too many attempts. Wait a moment and try again.',",
      ] : [
        "      'INVALID_LOGIN_CREDENTIALS' || 'EMAIL_NOT_FOUND' || 'INVALID_PASSWORD' || 'INVALID_EMAIL' || 'MISSING_PASSWORD' => 'The email or password is not correct.',",
        "      'USER_DISABLED' => 'This account is turned off.',",
        "      'EMAIL_EXISTS' => 'An account with this email already exists.',",
        "      'WEAK_PASSWORD' => 'Choose a stronger password.',",
        "      'TOO_MANY_ATTEMPTS_TRY_LATER' => 'Too many attempts. Wait a moment and try again.',",
      ]),
      "      _ => 'Could not sign in. Try again.',",
      '    };',
      '  }',
      '',
      '  /// Signs out on this device at once' + (supabase ? ', then ends the session on the server.' : '.'),
      '  Future<ApiCallResponse> signOut() async {',
      ...(supabase ? [
        '    final token = _token;',
        '    await clear();',
        '    if (token.isNotEmpty) {',
        '      try {',
        "        await sendHttp('POST', Uri.parse('$supabaseUrl/auth/v1/logout?scope=local'), supabaseHeaders(token), null);",
        '      } on Exception {',
        "        // Offline: the session is already gone from this device, and its token expires by itself.",
        '      }',
        '    }',
      ] : ['    await clear();']),
      "    return const ApiCallResponse(null, 200, '');",
      '  }',
      '',
      '  /// Sends a request as the signed-in user, with a renewed token when it is about to expire or is refused.',
      '  Future<http.Response> authorized(Future<http.Response> Function(String token) send) async {',
      '    final expires = _expires;',
      '    if (_token.isNotEmpty && expires != null && DateTime.now().isAfter(expires.subtract(const Duration(seconds: 60)))) await _renew(_token);',
      '    final token = _token;',
      '    final response = await send(token);',
      '    if (response.statusCode != 401 || token.isEmpty) return response;',
      '    await _renew(token);',
      '    return _token.isEmpty || _token == token ? response : send(_token);',
      '  }',
      '',
      '  /// Replaces the token [used] once, however many requests ask for it. A refused refresh token ends the session.',
      '  Future<void> _renew(String used) async {',
      '    if (used != _token) return;',
      '    try {',
      '      await (_renewing ??= _refresh());',
      '    } finally {',
      '      _renewing = null;',
      '    }',
      '  }',
      '',
      '  Future<void> _refresh() async {',
      '    final refreshToken = _refreshToken;',
      '    try {',
      ...(supabase ? [
        "      final response = await sendHttp('POST', Uri.parse('$supabaseUrl/auth/v1/token?grant_type=refresh_token'), supabaseHeaders(), jsonEncode({'refresh_token': refreshToken}));",
      ] : [
        `      final response = await sendHttp('POST', Uri.parse(${google('v1/token', 'securetoken.googleapis.com')}), {'content-type': 'application/x-www-form-urlencoded'},`,
        "          'grant_type=refresh_token&refresh_token=${Uri.encodeQueryComponent(refreshToken)}');",
      ]),
      '      // Signed out or signed in again meanwhile: this answer is for the old session.',
      '      if (refreshToken != _refreshToken) return;',
      '      final json = decodeJson(response);',
      `      final token = json is Map ? json['${supabase ? 'access_token' : 'id_token'}'] : null;`,
      '      if (response.statusCode < 300 && json is Map && token is String) {',
      "        await _start(token: token, refreshToken: '${json['refresh_token'] ?? refreshToken}', userId: _userId, userEmail: _userEmail, expiresIn: int.tryParse('${json['expires_in']}') ?? 3600);",
      '      } else if (response.statusCode >= 400 && response.statusCode < 404) {',
      '        await clear();',
      '      }',
      '    } on Exception {',
      "      // Offline: keep the session and try again with the next request.",
      '    }',
      '  }',
    ]),
    '}',
    '',
    ...(guards ? [
      '/// Shows [child] while a user is signed in, and [signIn] otherwise, also when the session ends while the page is open.',
      'class AuthGate extends StatelessWidget {',
      '  const AuthGate({super.key, required this.signIn, required this.child});',
      '',
      '  final Widget signIn;',
      '  final Widget child;',
      '',
      '  @override',
      '  Widget build(BuildContext context) => ListenableBuilder(',
      '        listenable: AuthSession.instance,',
      '        builder: (context, _) => AuthSession.instance.signedIn ? child : signIn,',
      '      );',
      '}',
      '',
    ] : []),
  ]);
}

/** The local SQLite database: its schema versions run once each, in a transaction, and errors name the operation and widget. */
export function databaseFile(document: BuilderDocument): string {
  const { file, versions } = document.backend!.database!;
  return dartFile([
    "import 'package:flutter/foundation.dart';",
    "import 'package:flutter/services.dart';",
    "import 'package:sqflite/sqflite.dart';",
    '',
    "import 'api_calls.dart';",
    '',
    "/// The app's own SQLite database on this device (Android, iOS and macOS).",
    'abstract final class LocalDatabase {',
    `  static const file = ${dartString(file)};`,
    '',
    '  /// The statements of each schema version, in order.',
    '  static const _versions = <List<String>>[',
    ...versions.map((text) => `    [${sqlStatements(text).map(dartString).join(', ')}],`),
    '  ];',
    '',
    '  static Future<Database>? _database;',
    '',
    '  /// Opens the database once. A new schema version runs in one transaction: if a statement fails, nothing changes.',
    '  static Future<Database> _open() async {',
    '    final opening = _database ??= openDatabase(',
    '      file,',
    '      version: _versions.length,',
    '      onCreate: (database, version) => _upgrade(database, 0, version),',
    '      onUpgrade: _upgrade,',
    '    );',
    '    try {',
    '      return await opening;',
    '    } on Object {',
    '      // The next operation tries again.',
    '      if (identical(_database, opening)) _database = null;',
    '      rethrow;',
    '    }',
    '  }',
    '',
    '  static Future<void> _upgrade(Database database, int from, int to) async {',
    '    for (final statements in _versions.sublist(from, to)) {',
    '      for (final statement in statements) {',
    '        await database.execute(statement);',
    '      }',
    '    }',
    '  }',
    '',
    '  static Future<void> close() async {',
    '    final open = _database;',
    '    _database = null;',
    '    if (open != null) await (await open).close();',
    '  }',
    '',
    '  /// The rows a query returns. Values are bound, never part of the SQL text.',
    '  static Future<ApiCallResponse> read(String operation, String calledFrom, String sql, List<Object?> values) =>',
    '      _run(operation, calledFrom, (database) => database.rawQuery(sql, values));',
    '',
    '  /// How many rows a statement changed, and the ID of a row it inserted.',
    '  static Future<ApiCallResponse> change(String operation, String calledFrom, String sql, List<Object?> values) =>',
    '      _run(operation, calledFrom, (database) async {',
    "        if (!RegExp(r'^(INSERT|REPLACE)', caseSensitive: false).hasMatch(sql)) return {'changed': await database.rawUpdate(sql, values), 'insertedId': 0};",
    '        return database.transaction((step) async {',
    '          final id = await step.rawInsert(sql, values);',
    "          final changed = Sqflite.firstIntValue(await step.rawQuery('SELECT changes()')) ?? 0;",
    "          return {'changed': changed, 'insertedId': changed > 0 ? id : 0};",
    '        });',
    '      });',
    '',
    '  static Future<ApiCallResponse> _run(String operation, String calledFrom, Future<Object?> Function(Database database) work) async {',
    '    try {',
    "      return ApiCallResponse(await work(await _open()), 200, '');",
    '    } on Object catch (error) {',
    "      final where = calledFrom.isEmpty ? operation : '$operation ($calledFrom)';",
    "      if (kDebugMode) debugPrint('$where failed: ${_reason(error)}');",
    "      return ApiCallResponse(null, 500, '', '$where failed: ${_reason(error)}');",
    '    }',
    '  }',
    '',
    "  /// SQLite's own message without the statement's values, which the plugin's text would repeat.",
    '  static String _reason(Object error) {',
    '    if (error is StateError || error is MissingPluginException || error is UnsupportedError) {',
    "      return 'the local database works on Android, iOS and macOS only';",
    '    }',
    "    if (error is! DatabaseException) return 'the database could not be used (${error.runtimeType})';",
    '    final text = error.toString();',
    "    final native = RegExp(r'Code=\\d+ \"([^\"]+)\"').firstMatch(text)?.group(1) ?? RegExp(r'^DatabaseException\\((.+?)(?: \\(code \\d+|\\) sql |, while compiling|\\)$)', dotAll: true).firstMatch(text)?.group(1);",
    "    return native ?? 'the database refused it';",
    '  }',
    '}',
    '',
  ]);
}

type Template = (text: string, pattern: RegExp, json: boolean, secret: (name: string) => string, variable: (name: string, inString: boolean) => string | undefined) => string;
/**
 * A dart:io server for private API calls. It accepts only the calls listed in it, reads their secrets from its environment and
 * never returns or logs one. `template` is the template code generator that the app's own API calls use.
 */
export function serverFile(document: BuilderDocument, template: (call: ApiCall) => Template, literal: (value: string | number | boolean, type: VarType) => string): string {
  const api = document.api as ApiDefinitions;
  const { server, supabase, firebase } = document.backend!;
  const calls = api.calls.filter((call) => call.private);
  const provider = authProvider(document);
  const secrets = [...new Set(calls.flatMap((call) => secretsOf(api, call)))].sort();
  const render = (call: ApiCall) => {
    const write = template(call);
    const secret = (name: string) => `_secret('${name}')`;
    const types = new Map(call.variables.map((variable) => [variable.name, variable.type]));
    const raw = (text: string) => write(text, urlPlaceholder, false, secret, () => undefined);
    const url = write(callUrl(api, call), urlPlaceholder, false, secret, (name) => `_part(${name})`);
    const pairs = (list: { name: string; value: string }[]) => list.map((entry) => `${dartString(entry.name)}: ${raw(entry.value)}`).join(', ');
    const body = call.body.trim() ? write(call.body, bodyPlaceholder, true, (name) => `_inner(_secret('${name}'))`, (name, inString) => (inString ? `_inner(${name})` : `jsonEncode(${name})`)) : undefined;
    const uri = call.params.length ? `_withQuery(Uri.parse(${url}), {${pairs(call.params)}})` : `Uri.parse(${url})`;
    return [
      `  // ${call.name}`,
      `  ${dartString(privatePath(call.name))}: (values) {`,
      ...call.variables.map((variable) => `    final ${variable.name} = ${{ String: '_string', int: '_int', double: '_double', bool: '_bool', Color: '_string' }[types.get(variable.name)! as ApiType]}(values[${dartString(variable.name)}], ${literal(variable.initial, variable.type)});`),
      `    return (method: ${dartString(call.method)}, uri: ${uri}, headers: {${pairs(callHeaders(api, call))}}, body: ${body ?? 'null'});`,
      '  },',
    ].join('\n');
  };
  const rendered = calls.map(render).join('\n');
  return dartFile([
    "import 'dart:async';",
    "import 'dart:convert';",
    "import 'dart:io';",
    '',
    '// Your server for private API calls. It is not part of the app: run it on a computer you control.',
    '//',
    `// Start it with the secrets in its environment${secrets.length ? `: ${secrets.map((name) => `${name}=…`).join(' ')}` : ''} dart ${SERVER_FILE}`,
    '// PORT (8787) and HOST (127.0.0.1, this computer only) choose where it listens. Put it behind HTTPS before others use it.',
    '// ALLOW_ORIGIN=https://your-app.example lets a web app on that address call it.',
    server!.requireSignIn ? '// Only signed-in users of the app are answered.' : '// Anyone who can reach it can run these calls. Turn on "Only for signed-in users" in Backend settings to check who asks.',
    '',
    'typedef _Request = ({String method, Uri uri, Map<String, String> headers, String? body});',
    '',
    '/// The only requests this server sends.',
    'final Map<String, _Request Function(Map<String, Object?> values)> _calls = {',
    rendered,
    '};',
    '',
    'class _MissingSecret implements Exception {',
    '  const _MissingSecret(this.name);',
    '  final String name;',
    '}',
    '',
    // Only the helpers these calls use.
    ...([
      ['_secret(', 'String _secret(String name) {', '  final value = Platform.environment[name];', '  if (value == null || value.isEmpty) throw _MissingSecret(name);', '  return value;', '}'],
      ['_string(', 'String _string(Object? value, String fallback) => value is String ? value : fallback;'],
      ['_int(', 'int _int(Object? value, int fallback) => value is int ? value : fallback;'],
      ['_double(', 'double _double(Object? value, double fallback) => value is num ? value.toDouble() : fallback;'],
      ['_bool(', 'bool _bool(Object? value, bool fallback) => value is bool ? value : fallback;'],
      ['_inner(', 'String _inner(Object value) {', '  final text = jsonEncode(value.toString());', '  return text.substring(1, text.length - 1);', '}'],
      ['_part(', '/// A value inside the address, which must stay inside its own path segment.', 'String _part(Object value) {', "  if (value == '' || value == '.' || value == '..') throw const FormatException();", "  return Uri.encodeComponent('$value');", '}'],
      ['_withQuery(', 'Uri _withQuery(Uri uri, Map<String, String> params) => uri.replace(queryParameters: {...uri.queryParameters, ...params});'],
    ].flatMap(([use, ...code]) => (rendered.includes(use) ? [...code, ''] : []))),
    'final _client = HttpClient()..connectionTimeout = const Duration(seconds: 15);',
    '',
    'Future<({int status, String body})> _send(_Request request) async {',
    '  final outgoing = await _client.openUrl(request.method, request.uri);',
    '  request.headers.forEach(outgoing.headers.set);',
    '  final body = request.body;',
    '  if (body != null) {',
    "    if (outgoing.headers.contentType == null) outgoing.headers.set('content-type', 'application/json; charset=utf-8');",
    '    outgoing.add(utf8.encode(body));',
    '  }',
    '  final response = await outgoing.close();',
    '  return (status: response.statusCode, body: await response.transform(const Utf8Decoder(allowMalformed: true)).join());',
    '}',
    '',
    ...(server!.requireSignIn ? [
      "/// Asks the sign-in provider whether the app's user is who the token says.",
      'Future<bool> _signedIn(HttpRequest request) async {',
      "  final token = RegExp(r'^Bearer (\\S+)$').firstMatch(request.headers.value('authorization') ?? '')?.group(1);",
      '  if (token == null) return false;',
      provider === 'supabase'
        ? `  final answer = await _send((method: 'GET', uri: Uri.parse(${dartString(`${supabase!.url.replace(/\/+$/, '')}/auth/v1/user`)}), headers: {'apikey': ${dartString(supabase!.key)}, 'authorization': 'Bearer $token'}, body: null));`
        : `  final answer = await _send((method: 'POST', uri: Uri.parse(${dartString(`${firebase?.authUrl ? `${firebase.authUrl.replace(/\/+$/, '')}/` : 'https://'}identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebase?.apiKey}`)}), headers: const {}, body: jsonEncode({'idToken': token})));`,
      '  return answer.status == 200;',
      '}',
      '',
    ] : []),
    'Future<({int status, String body})> _answer(HttpRequest request) async {',
    "  ({int status, String body}) refuse(int status, String code) => (status: status, body: jsonEncode({'vibeforgeError': code}));",
    "  final name = request.uri.pathSegments.length == 1 ? request.uri.pathSegments.single : '';",
    '  final call = _calls[name];',
    "  if (request.method != 'POST' || call == null) return refuse(404, 'unknown_request');",
    ...(server!.requireSignIn ? ["  if (!await _signedIn(request)) return refuse(401, 'sign_in');"] : []),
    '  final bytes = <int>[];',
    '  await for (final chunk in request) {',
    '    bytes.addAll(chunk);',
    "    if (bytes.length > 65536) return refuse(413, 'too_large');",
    '  }',
    '  final Object? values;',
    '  try {',
    "    values = bytes.isEmpty ? const <String, Object?>{} : jsonDecode(utf8.decode(bytes));",
    '  } on FormatException {',
    "    return refuse(400, 'bad_values');",
    '  }',
    "  if (values is! Map<String, Object?>) return refuse(400, 'bad_values');",
    '  final _Request outgoing;',
    '  try {',
    '    outgoing = call(values);',
    '  } on _MissingSecret catch (missing) {',
    '    // Only this log names the secret.',
    "    stderr.writeln('$name: set ${missing.name} in the environment of this server.');",
    "    return refuse(503, 'not_configured');",
    '  } on FormatException {',
    "    return refuse(400, 'bad_values');",
    '  }',
    '  final ({int status, String body}) result;',
    '  try {',
    '    result = await _send(outgoing).timeout(const Duration(seconds: 25));',
    '  } on Exception {',
    "    return refuse(502, 'unreachable');",
    '  }',
    "  stdout.writeln('$name: ${result.status}');",
    "  if (result.status == 401 || result.status == 403) return refuse(502, 'credential_refused');",
    '  // A service that repeats its credential in an answer must not give it to the app.',
    '  var body = result.body;',
    `  for (final secret in const [${secrets.map((name) => `'${name}'`).join(', ')}]) {`,
    "    final value = Platform.environment[secret] ?? '';",
    "    if (value.isNotEmpty) body = body.replaceAll(value, '[removed]');",
    '  }',
    '  return (status: result.status, body: body);',
    '}',
    '',
    'Future<void> _handle(HttpRequest request) async {',
    "  final origin = Platform.environment['ALLOW_ORIGIN'];",
    "  if (origin != null) request.response.headers..set('access-control-allow-origin', origin)..set('access-control-allow-headers', 'authorization, content-type');",
    '  try {',
    "    final answer = request.method == 'OPTIONS' && origin != null ? (status: 204, body: '') : await _answer(request);",
    '    request.response.statusCode = answer.status;',
    "    request.response.headers.set('content-type', 'application/json; charset=utf-8');",
    '    request.response.add(utf8.encode(answer.body));',
    '  } on Exception catch (error) {',
    "    stderr.writeln('A request failed (${error.runtimeType}).');",
    '    request.response.statusCode = 500;',
    '  }',
    '  await request.response.close();',
    '}',
    '',
    'Future<void> main() async {',
    "  final server = await HttpServer.bind(Platform.environment['HOST'] ?? '127.0.0.1', int.tryParse(Platform.environment['PORT'] ?? '') ?? 8787);",
    "  stdout.writeln('Private API calls on http://${server.address.host}:${server.port}');",
    '  await for (final request in server) {',
    '    unawaited(_handle(request));',
    '  }',
    '}',
    '',
  ]);
}
