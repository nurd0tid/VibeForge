// Dart for a real SQLite database in host widget tests. The sqlite3 package supplies its
// bundled native asset on Windows, so this does not depend on a Mac-only system dylib.
export const sqliteChannel = String.raw`
import 'package:sqlite3/sqlite3.dart' as sqlite;

abstract final class SqliteChannel {
  static sqlite.Database? _db;

  static void install(String folder) {
    databaseFactory = databaseFactorySqflitePlugin;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('com.tekartik.sqflite'), (call) async {
      final args = call.arguments is Map ? call.arguments as Map : const {};
      final sql = '@{args['sql']}';
      final values = (args['arguments'] as List?)?.cast<Object?>() ?? const <Object?>[];
      switch (call.method) {
        case 'getDatabasesPath': return folder;
        case 'openDatabase': _db = sqlite.sqlite3.open('@{args['path']}'); return {'id': 1};
        case 'closeDatabase': _db?.close(); _db = null; return null;
        case 'execute': _db!.execute(sql, values); return null;
        case 'insert': _db!.execute(sql, values); return _db!.lastInsertRowId;
        case 'update': _db!.execute(sql, values); return _db!.updatedRows;
        case 'query':
          final result = _db!.select(sql, values);
          return {'columns': result.columnNames, 'rows': result.map((row) => row.values.toList()).toList()};
      }
      return null;
    });
  }
}
`.replaceAll('@{', '${');
