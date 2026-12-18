import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquire, heartbeat, release, status, paths, pause, resume, next, record, limits } from './dev-autopilot.mjs';

const fresh = () => paths(fs.mkdtempSync(path.join(os.tmpdir(), 'vf-autopilot-')));
const t0 = Date.parse('2026-12-14T10:00:00Z');
const min = 60_000;

test('a second session is refused while the first heartbeats, and takes over once the lease is stale', () => {
  const p = fresh();
  assert.equal(acquire('session-a', 45, p, t0).ok, true);
  const refused = acquire('session-b', 45, p, t0 + 10 * min);
  assert.equal(refused.ok, false);
  assert.equal(refused.holder.owner, 'session-a');
  assert.equal(heartbeat('session-a', 'running tests', p, t0 + 40 * min).ok, true);
  assert.equal(acquire('session-b', 45, p, t0 + 80 * min).ok, false, 'the heartbeat at 40 min keeps the lease until 85 min');
  assert.equal(acquire('session-b', 45, p, t0 + 90 * min).ok, true, 'stale after the TTL');
  assert.equal(heartbeat('session-a', null, p, t0 + 91 * min).ok, false, 'the old holder lost the lease');
  const events = fs.readFileSync(p.journal, 'utf8').trim().split('\n').map((line) => JSON.parse(line).event);
  assert.deepEqual(events, ['acquired', 'refused', 'heartbeat', 'refused', 'took-over-stale']);
});

test('release records the stop reason and next action and frees the lease at once', () => {
  const p = fresh();
  acquire('session-a', 45, p, t0);
  assert.equal(release('session-b', 'not mine', null, p, t0).ok, false);
  const released = release('session-a', 'context limit', 'ACC-0002B status bar mapping', p, t0 + min);
  assert.equal(released.ok, true);
  assert.equal(status(p, t0 + 2 * min).active, false);
  assert.equal(status(p, t0 + 2 * min).lease.next, 'ACC-0002B status bar mapping');
  assert.equal(acquire('session-b', 45, p, t0 + 2 * min).ok, true);
});

test('the same owner can re-acquire its own lease', () => {
  const p = fresh();
  acquire('session-a', 45, p, t0);
  const again = acquire('session-a', 45, p, t0 + 5 * min);
  assert.equal(again.ok, true);
  assert.equal(again.lease.acquiredAt, new Date(t0).toISOString());
});

test('while paused no session acquires the lease; resume allows it again', () => {
  const p = fresh();
  pause('owner review', p);
  const refused = acquire('session-a', 45, p, t0);
  assert.equal(refused.ok, false);
  assert.equal(refused.paused, 'owner review');
  assert.equal(status(p, t0).paused, 'owner review', 'status shows the pause reason');
  resume(p);
  assert.equal(acquire('session-a', 45, p, t0).ok, true);
});

const ledger = {
  completionTracks: {
    tracks: [
      { id: 'T1', status: 'done', dependsOn: [] },
      { id: 'T2', status: 'blocked', blocker: 'needs Windows', dependsOn: [] },
      { id: 'T3', status: 'open', dependsOn: ['T4'] },
      { id: 'T4', status: 'open', dependsOn: ['T1'] },
      { id: 'T5', status: 'open', dependsOn: [] },
    ],
  },
};

test('next picks the first open track whose dependencies are done, and says why the others were skipped', () => {
  const p = fresh();
  const picked = next(p, t0, ledger);
  assert.equal(picked.track.id, 'T4');
  assert.deepEqual(picked.skipped.map((entry) => entry.id), ['T2', 'T3']);
  assert.match(picked.skipped[0].why, /blocked: needs Windows/);
  assert.match(picked.skipped[1].why, /waits for T4/);
  assert.equal(picked.remaining, 4);
});

test('sessions without progress park a track for a day, progress resets the count, and blocked parks at once', () => {
  const p = fresh();
  for (let i = 1; i < limits.maxNoProgress; i++) assert.equal(record('s', 'T4', 'no-progress', 'flaky E2E', p, t0).parkedUntil, null);
  assert.equal(record('s', 'T4', 'progress', 'tabs done', p, t0).noProgress, 0);
  for (let i = 0; i < limits.maxNoProgress; i++) record('s', 'T4', 'no-progress', null, p, t0);
  assert.equal(next(p, t0 + 60 * min, ledger).track.id, 'T5', 'T4 is parked');
  assert.equal(next(p, t0 + 25 * 60 * min, ledger).track.id, 'T4', 'and eligible again after 24 hours');
  record('s', 'T5', 'blocked', 'needs owner approval', p, t0);
  record('s', 'T4', 'no-progress', null, p, t0);
  const none = next(p, t0 + 60 * min, ledger);
  assert.equal(none.ok, false);
  assert.throws(() => record('s', 'T5', 'done', null, p, t0), /outcome is/);
});

test('three failed or interrupted sessions in a row pause the autopilot until the owner resumes it', () => {
  const p = fresh();
  const now = Date.now();
  acquire('run-1', 45, p, now);
  release('run-1', 'failed: flutter test', null, p, now);
  acquire('run-2', 45, p, now);
  // run-2 is interrupted: its lease goes stale and run-3 takes it over (the second bad session).
  assert.equal(acquire('run-3', 45, p, now + 50 * min).ok, true);
  release('run-3', 'failed: build', null, p, now + 51 * min);
  assert.match(String(status(p).paused), /auto-paused: 3 failed or interrupted/);
  assert.equal(acquire('run-4', 45, p, now + 52 * min).paused !== undefined, true);
  resume(p);
  assert.equal(acquire('run-4', 45, p, now + 53 * min).ok, true, 'resuming resets the count');
});

test('a successful release ends a failure streak', () => {
  const p = fresh();
  const now = Date.now();
  acquire('run-1', 45, p, now);
  release('run-1', 'failed: lint', null, p, now);
  acquire('run-2', 45, p, now);
  release('run-2', 'slice verified', 'next', p, now);
  acquire('run-3', 45, p, now);
  release('run-3', 'failed: e2e', null, p, now);
  assert.equal(status(p).paused, false);
  assert.equal(status(p).failedInRow, 1);
});

test('no more than the daily budget of sessions start in 24 hours', () => {
  const p = fresh();
  const now = Date.now();
  for (let i = 0; i < limits.maxRunsPerDay; i++) {
    assert.equal(acquire(`run-${i}`, 45, p, now).ok, true);
    release(`run-${i}`, 'slice verified', null, p, now);
  }
  const refused = acquire('one-more', 45, p, now);
  assert.equal(refused.ok, false);
  assert.match(refused.budget, /36 sessions started/);
});
