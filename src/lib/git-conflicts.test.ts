import assert from 'node:assert/strict';
import test from 'node:test';
import { hasConflictMarkers, hunkText, parseConflicts, resolveConflicts } from './git-conflicts.ts';
import { parseBlamePorcelain, relativeTime } from './git-blame.ts';
import { parseFileLog } from './git-parse.ts';

test('parses merge-style conflicts and keeps text between hunks', () => {
  const text = 'top\n<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs\n>>>>>>> feature\nmiddle\n<<<<<<< HEAD\nA\n=======\nB\n>>>>>>> feature\nend';
  const parsed = parseConflicts(text);
  assert.equal(parsed.malformed, null);
  assert.equal(parsed.hunks.length, 2);
  assert.deepEqual(parsed.hunks.map((h) => [h.index, h.line, h.oursLabel, h.theirsLabel, h.base]), [[0, 2, 'HEAD', 'feature', null], [1, 9, 'HEAD', 'feature', null]]);
  assert.equal(parsed.hunks[0].ours, 'ours 1\nours 2\n');
  assert.equal(resolveConflicts(parsed, ['theirs', 'ours']), 'top\ntheirs\nmiddle\nA\nend');
  assert.equal(resolveConflicts(parsed, ['both', 'both']), 'top\nours 1\nours 2\ntheirs\nmiddle\nA\nB\nend');
  // Unchosen hunks keep their markers, so the file round-trips.
  assert.equal(resolveConflicts(parsed, []), text);
  assert.equal(hasConflictMarkers(resolveConflicts(parsed, ['ours'])), true);
  assert.equal(hasConflictMarkers(resolveConflicts(parsed, ['ours', 'theirs'])), false);
});

test('parses diff3 conflicts with a base section and CRLF line endings', () => {
  const text = 'a\r\n<<<<<<< ours\r\nX\r\n||||||| base\r\nO\r\n=======\r\nY\r\n>>>>>>> theirs\r\nb\r\n';
  const parsed = parseConflicts(text);
  const [hunk] = parsed.hunks;
  assert.equal(hunk.base, 'O\r\n');
  assert.equal(hunk.baseLabel, 'base');
  assert.equal(hunk.ours, 'X\r\n');
  assert.equal(hunk.theirs, 'Y\r\n');
  assert.equal(resolveConflicts(parsed, ['both']), 'a\r\nX\r\nY\r\nb\r\n');
  assert.equal(resolveConflicts(parsed, [null], text), text);
});

test('both joins a last line without a newline, and malformed markers are reported', () => {
  assert.equal(hunkText({ type: 'conflict', index: 0, line: 1, oursLabel: '', theirsLabel: '', baseLabel: null, ours: 'x', theirs: 'y\n', base: null }, 'both'), 'x\ny\n');
  assert.match(parseConflicts('<<<<<<< a\nx\n=======\ny\n').malformed ?? '', /no closing/);
  assert.match(parseConflicts('<<<<<<< a\n<<<<<<< b\n').malformed ?? '', /opens again/);
  assert.equal(parseConflicts('no conflict\n=======\nhere').hunks.length, 0);
  assert.equal(hasConflictMarkers('a <<<<<<< inline is fine'), false);
});

test('blame porcelain: commit details are given once and reused for later lines', () => {
  const hash = 'a'.repeat(40);
  const out = [
    `${hash} 1 1 2`, 'author Ada', 'author-mail <ada@example.invalid>', 'author-time 1577934245', 'author-tz +0000', 'summary first', 'filename f.txt', '\tone',
    `${hash} 2 2`, '\ttwo',
    `${'0'.repeat(40)} 3 3 1`, 'author Not Committed Yet', 'author-mail <not.committed.yet>', 'author-time 1700000000', 'summary Version of f.txt from f.txt', 'filename f.txt', '\tthree', '',
  ].join('\n');
  const lines = parseBlamePorcelain(out);
  assert.deepEqual(lines.map((l) => [l.line, l.author, l.summary, l.uncommitted]), [[1, 'Ada', 'first', false], [2, 'Ada', 'first', false], [3, 'You', 'Not committed yet', true]]);
  assert.equal(lines[0].authorMail, 'ada@example.invalid');
  assert.equal(relativeTime(1000, 1000 * 1000 + 3 * 86400 * 1000), '3 days ago');
  assert.equal(relativeTime(1000, 1000 * 1000), 'just now');
});

test('file log records with rename status', () => {
  const out = `\x1e${'b'.repeat(40)}\x1fbbbbbbb\x1f${'a'.repeat(40)}\x1fAda\x1fada@x\x1f100\x1frename\n\nR100\tsrc/old.ts\tsrc/new.ts\n\x1e${'a'.repeat(40)}\x1faaaaaaa\x1f\x1fAda\x1fada@x\x1f50\x1fadd\n\nA\tsrc/old.ts\n`;
  const entries = parseFileLog(out);
  assert.deepEqual(entries.map((e) => [e.shortHash, e.change, e.path, e.previousPath, e.parents.length]), [['bbbbbbb', 'R', 'src/new.ts', 'src/old.ts', 1], ['aaaaaaa', 'A', 'src/old.ts', undefined, 0]]);
});
