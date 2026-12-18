// The part of Node's built-in SQLite module (node:sqlite, Node 22.13+ and Electron 45's Node 24) that the local
// management store uses. @types/node 20 predates the module, so its shape is declared here.
declare module 'node:sqlite' {
  type SqlValue = null | number | bigint | string | Uint8Array;
  interface StatementResultingChanges { changes: number | bigint; lastInsertRowid: number | bigint }
  class StatementSync {
    run(...params: SqlValue[]): StatementResultingChanges;
    get(...params: SqlValue[]): Record<string, SqlValue> | undefined;
    all(...params: SqlValue[]): Record<string, SqlValue>[];
    iterate(...params: SqlValue[]): IterableIterator<Record<string, SqlValue>>;
  }
  interface DatabaseSyncOptions { open?: boolean; readOnly?: boolean; enableForeignKeyConstraints?: boolean; timeout?: number }
  class DatabaseSync {
    constructor(location: string, options?: DatabaseSyncOptions);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
    readonly isOpen: boolean;
  }
}
