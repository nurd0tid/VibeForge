import assert from 'node:assert/strict';
import test from 'node:test';
import { assertReadOnlyQuery } from './database-read-only.ts';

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
