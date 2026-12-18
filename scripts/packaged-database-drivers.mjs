// DB-0002 packaged check: load the PostgreSQL and MySQL drivers ONLY from a packaged app's server tree (never the
// repository's node_modules) and run real queries against the protocol fixtures (scripts/postgres-fixture.mjs,
// scripts/mysql-fixture.mjs — not real servers). Proves the shipped dependency graph (mysql2 + sql-escaper, pg) loads.
// Usage: node scripts/packaged-database-drivers.mjs release/<build>/mac/VibeForge.app
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startMysqlFixture } from './mysql-fixture.mjs';
import { startPostgresFixture } from './postgres-fixture.mjs';

const app = path.resolve(process.argv[2] ?? '');
const server = [path.join(app, 'Contents', 'Resources', 'server'), path.join(app, 'resources', 'server')].find((folder) => existsSync(path.join(folder, 'server.js')));
if (!server) { console.error('Pass the packaged VibeForge.app (or the unpacked Windows/Linux folder).'); process.exit(2); }
const require = createRequire(path.join(server, 'server.js'));
const inside = (name, options) => { const file = require.resolve(name, options); assert.ok(file.startsWith(server), `${name} resolved outside the package: ${file}`); return file; };

inside('mysql2/promise');
inside('sql-escaper', { paths: [path.dirname(inside('mysql2'))] });
inside('pg');

const my = await startMysqlFixture({ rowCount: 5 });
const pg = await startPostgresFixture({ rowCount: 5 });
try {
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({ host: my.host, port: my.port, user: my.user, password: my.password, database: my.database });
  assert.equal((await connection.execute('SELECT * FROM items WHERE id = ?', [2]))[0][0].id, 2);
  assert.equal((await connection.query(`SELECT * FROM items WHERE name = ${connection.escape('item-00003')}`))[0][0].id, 3);
  connection.destroy();
  const { Client } = require('pg');
  const client = new Client({ host: '127.0.0.1', port: pg.port, user: pg.user, password: pg.password, database: pg.database });
  await client.connect();
  assert.equal((await client.query('SELECT * FROM items WHERE id = $1', [4])).rows[0].id, 4);
  await client.end();
  console.log(`PASS packaged drivers load from ${path.relative(process.cwd(), server)} and query the MySQL and PostgreSQL protocol fixtures`);
} finally {
  await my.stop();
  await pg.stop();
}
