import assert from 'node:assert/strict';
import test from 'node:test';
import { assertReadOnlyQuery, destructiveStatement } from './database-read-only.ts';

test('read-only SQL allows comments, CTEs, routine inspection, and literal keywords', () => {
  assert.doesNotThrow(() => assertReadOnlyQuery('/* report */ WITH t AS (SELECT 1) SELECT * FROM t', true));
  assert.doesNotThrow(() => assertReadOnlyQuery('SHOW transaction_read_only', false));
  assert.doesNotThrow(() => assertReadOnlyQuery(`SELECT 'INTO OUTFILE' AS note`, true));
});

test('read-only SQL rejects implicit commits and server file exports', () => {
  assert.throws(() => assertReadOnlyQuery('ALTER TABLE items ADD COLUMN blocked INT', true), /read-only/);
  assert.throws(() => assertReadOnlyQuery(`SELECT 1 INTO /* hint */ OUTFILE '/tmp/result'`, true), /Writing files/);
  assert.throws(() => assertReadOnlyQuery('SELECT 1 /*! INTO OUTFILE "/tmp/result" */', true), /Executable SQL comments/);
  assert.throws(() => assertReadOnlyQuery('COPY items TO PROGRAM $cmd$echo test$cmd$', false), /read-only/);
});

test('statements that remove data without naming rows are found', () => {
  for (const [sql, found] of [
    ['DROP TABLE items', 'DROP TABLE'], ['drop /* x */ database "a"', 'DROP DATABASE'], ['TRUNCATE items', 'TRUNCATE'], ['ALTER TABLE a DROP COLUMN b', 'ALTER … DROP'],
    ['DELETE FROM items', 'DELETE without WHERE'], ["UPDATE items SET note = 'WHERE'", 'UPDATE without WHERE'], ['SELECT 1; DELETE FROM items;', 'DELETE without WHERE'],
    ['DELETE FROM a USING (SELECT id FROM b WHERE x) c', 'DELETE without WHERE'], ['WITH old AS (SELECT 1 WHERE true) DELETE FROM a', 'DELETE without WHERE'],
  ]) assert.equal(destructiveStatement(sql, false), found, sql);
  for (const sql of ['SELECT * FROM items', 'DELETE FROM items WHERE id = 1', 'UPDATE a SET b = 1 WHERE id = 2', 'SELECT 1 FOR UPDATE', "INSERT INTO a VALUES ('DROP TABLE a')", '-- DROP TABLE a\nSELECT 1',
    'INSERT INTO a VALUES (1) ON CONFLICT DO UPDATE SET b = 1', 'ALTER TABLE a ADD b int', 'CREATE TABLE a (id int)', '']) assert.equal(destructiveStatement(sql, false), undefined, sql);
});
