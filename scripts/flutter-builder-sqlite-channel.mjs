// A real SQLite database for generated apps in host tests, where the sqflite plugin has no platform side.
/** Dart for a host test (needs dart:convert, dart:ffi, services.dart and sqflite.dart): the sqflite plugin's channel answered by the system's SQLite library, so a host test uses a real database file. */
export const sqliteChannel = String.raw`
typedef _Open = int Function(Pointer<Uint8>, Pointer<Pointer<Void>>);
typedef _Prepare = int Function(Pointer<Void>, Pointer<Uint8>, int, Pointer<Pointer<Void>>, Pointer<Void>);

abstract final class SqliteChannel {
  static final _lib = DynamicLibrary.open('/usr/lib/libsqlite3.dylib');
  static final _malloc = DynamicLibrary.process().lookupFunction<Pointer<Uint8> Function(IntPtr), Pointer<Uint8> Function(int)>('malloc');
  static final _free = DynamicLibrary.process().lookupFunction<Void Function(Pointer<Uint8>), void Function(Pointer<Uint8>)>('free');
  static final _open = _lib.lookupFunction<Int32 Function(Pointer<Uint8>, Pointer<Pointer<Void>>), _Open>('sqlite3_open');
  static final _close = _lib.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_close');
  static final _prepare = _lib.lookupFunction<Int32 Function(Pointer<Void>, Pointer<Uint8>, Int32, Pointer<Pointer<Void>>, Pointer<Void>), _Prepare>('sqlite3_prepare_v2');
  static final _step = _lib.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_step');
  static final _finalize = _lib.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_finalize');
  static final _message = _lib.lookupFunction<Pointer<Uint8> Function(Pointer<Void>), Pointer<Uint8> Function(Pointer<Void>)>('sqlite3_errmsg');
  static final _changes = _lib.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_changes');
  static final _rowId = _lib.lookupFunction<Int64 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_last_insert_rowid');
  static final _bindInt = _lib.lookupFunction<Int32 Function(Pointer<Void>, Int32, Int64), int Function(Pointer<Void>, int, int)>('sqlite3_bind_int64');
  static final _bindText = _lib.lookupFunction<Int32 Function(Pointer<Void>, Int32, Pointer<Uint8>, Int32, IntPtr), int Function(Pointer<Void>, int, Pointer<Uint8>, int, int)>('sqlite3_bind_text');
  static final _columns = _lib.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('sqlite3_column_count');
  static final _name = _lib.lookupFunction<Pointer<Uint8> Function(Pointer<Void>, Int32), Pointer<Uint8> Function(Pointer<Void>, int)>('sqlite3_column_name');
  static final _type = _lib.lookupFunction<Int32 Function(Pointer<Void>, Int32), int Function(Pointer<Void>, int)>('sqlite3_column_type');
  static final _int = _lib.lookupFunction<Int64 Function(Pointer<Void>, Int32), int Function(Pointer<Void>, int)>('sqlite3_column_int64');
  static final _text = _lib.lookupFunction<Pointer<Uint8> Function(Pointer<Void>, Int32), Pointer<Uint8> Function(Pointer<Void>, int)>('sqlite3_column_text');

  static Pointer<Void> _db = nullptr;
  static late String _folder;

  static Pointer<Uint8> _c(String value) {
    final bytes = utf8.encode(value);
    final out = _malloc(bytes.length + 1);
    out.asTypedList(bytes.length + 1)
      ..setAll(0, bytes)
      ..[bytes.length] = 0;
    return out;
  }

  static String _dart(Pointer<Uint8> value) {
    var length = 0;
    while (value[length] != 0) {
      length++;
    }
    return utf8.decode(value.asTypedList(length));
  }

  static ({List<String> columns, List<List<Object?>> rows}) _run(String sql, [List<Object?> values = const []]) {
    final out = _malloc(8).cast<Pointer<Void>>();
    Never fail() => throw PlatformException(code: 'sqlite_error', message: '@{_dart(_message(_db))} (code 1)', details: {'sql': sql, 'arguments': values});
    if (_prepare(_db, _c(sql), -1, out, nullptr) != 0) fail();
    final statement = out.value;
    for (final (index, value) in values.indexed) {
      value is int ? _bindInt(statement, index + 1, value) : _bindText(statement, index + 1, _c('$value'), -1, -1);
    }
    final columns = [for (var i = 0; i < _columns(statement); i++) _dart(_name(statement, i))];
    final rows = <List<Object?>>[];
    var code = _step(statement);
    while (code == 100) {
      rows.add([for (var i = 0; i < columns.length; i++) switch (_type(statement, i)) { 1 => _int(statement, i), 5 => null, _ => _dart(_text(statement, i)) }]);
      code = _step(statement);
    }
    if (code != 101) {
      final problem = PlatformException(code: 'sqlite_error', message: '@{_dart(_message(_db))} (code $code)', details: {'sql': sql, 'arguments': values});
      _finalize(statement);
      throw problem;
    }
    _finalize(statement);
    _free(out.cast());
    return (columns: columns, rows: rows);
  }

  /// Reads the file without the app's code.
  static List<List<Object?>> direct(String sql, [String file = 'notes.db']) {
    final before = _db;
    _connect('$_folder/$file');
    final rows = _run(sql).rows;
    _close(_db);
    _db = before;
    return rows;
  }

  static void _connect(String path) {
    final out = _malloc(8).cast<Pointer<Void>>();
    expect(_open(_c(path), out), 0);
    _db = out.value;
  }

  static void install(String folder) {
    _folder = folder;
    // Plugins register themselves on a device; a host test does it here.
    databaseFactory = databaseFactorySqflitePlugin;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('com.tekartik.sqflite'), (call) async {
      final args = call.arguments is Map ? call.arguments as Map : const {};
      final sql = '@{args['sql']}';
      final values = (args['arguments'] as List?)?.cast<Object?>() ?? const <Object?>[];
      switch (call.method) {
        case 'getDatabasesPath': return _folder;
        case 'openDatabase': _connect('@{args['path']}'); return {'id': 1};
        case 'closeDatabase': _close(_db); return null;
        case 'execute': _run(sql, values); return null;
        case 'insert': _run(sql, values); return _changes(_db) == 0 ? 0 : _rowId(_db);
        case 'update': _run(sql, values); return _changes(_db);
        case 'query': final result = _run(sql, values); return {'columns': result.columns, 'rows': result.rows};
      }
      return null;
    });
  }
}
`.replaceAll('@{', '${');
