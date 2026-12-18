#!/usr/bin/env node
// Development-side continuation guard for coding-agent sessions (Revision 4, Section 36.1).
//
// A scheduled agent session must not start writing while another session is still working in the same
// checkout. Sessions take a lease before working, renew it with heartbeats, and release it with a stop
// reason and the next action. A lease whose heartbeat is older than its TTL is stale and can be taken over.
// Every transition is appended to a journal so unattended runs leave a history.
//
//   node scripts/dev-autopilot.mjs acquire <owner> [ttlMinutes]   exit 0 = lease held, 3 = another session is active
//   node scripts/dev-autopilot.mjs heartbeat <owner> [note]        exit 0, or 4 if <owner> does not hold the lease
//   node scripts/dev-autopilot.mjs release <owner> <reason> [next]
//   node scripts/dev-autopilot.mjs status
//   node scripts/dev-autopilot.mjs pause [reason] | resume       owner controls; while paused, acquire exits 5
//   node scripts/dev-autopilot.mjs next                           the next eligible completion track, or exit 7 when none is
//   node scripts/dev-autopilot.mjs record <owner> <track> progress|no-progress|blocked <note>
//
// Work comes from the completion tracks in docs/overview/FEATURE_PARITY_LEDGER.json, in contract priority order.
// Limits that keep unattended runs bounded:
// - a track with 3 sessions in a row without progress, or reported blocked, is parked for 24 hours and the next
//   track is taken;
// - at most 36 sessions start in 24 hours (acquire exits 6 past that);
// - 3 failed or interrupted sessions in a row pause the autopilot until the owner resumes it.
// A release whose reason starts with "failed" counts as failed; a stale lease taken over counts as interrupted.
//
// State lives in .vibeforge/dev-autopilot/ (git-ignored). Override with VF_AUTOPILOT_DIR for tests, and the
// ledger with VF_AUTOPILOT_LEDGER.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function paths(dir = process.env.VF_AUTOPILOT_DIR || path.join(root, '.vibeforge', 'dev-autopilot')) {
  return { dir, lease: path.join(dir, 'lease.json'), lock: path.join(dir, 'lease.lock'), journal: path.join(dir, 'journal.jsonl'), paused: path.join(dir, 'PAUSED'), tracks: path.join(dir, 'tracks.json') };
}

export const limits = { maxRunsPerDay: 36, maxNoProgress: 3, parkHours: 24, maxFailedInRow: 3 };
const ledgerPath = () => process.env.VF_AUTOPILOT_LEDGER || path.join(root, 'docs', 'overview', 'FEATURE_PARITY_LEDGER.json');

function journalEntries(p) {
  try { return fs.readFileSync(p.journal, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

// Sessions that ended badly, most recent first, until one ended well.
function failedInRow(p) {
  let count = 0;
  for (const entry of journalEntries(p).reverse()) {
    if (entry.event === 'released') { if (/^failed/i.test(entry.reason ?? '')) count++; else break; }
    else if (entry.event === 'took-over-stale') count++;
    else if (entry.event === 'resumed') break;
  }
  return count;
}

function readLease(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function writeAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

function journal(p, entry) {
  fs.appendFileSync(p.journal, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

// A short exclusive lock around read-modify-write so two sessions starting together cannot both win.
function withLock(p, fn) {
  fs.mkdirSync(p.dir, { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(p.lock, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A lock left by a crashed process is cleared after 30 s.
      const age = Date.now() - fs.statSync(p.lock).mtimeMs;
      if (age > 30_000) { fs.rmSync(p.lock, { force: true }); continue; }
      if (attempt > 50) throw new Error('The autopilot lease lock stayed busy.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  try { return fn(); } finally { fs.rmSync(p.lock, { force: true }); }
}

export function isStale(lease, now = Date.now()) {
  return !lease || lease.released || now - Date.parse(lease.heartbeatAt) > lease.ttlMinutes * 60_000;
}

export function acquire(owner, ttlMinutes = 45, p = paths(), now = Date.now()) {
  if (!owner) throw new Error('acquire needs an owner name.');
  return withLock(p, () => {
    if (fs.existsSync(p.paused)) {
      journal(p, { event: 'refused-paused', owner });
      return { ok: false, paused: fs.readFileSync(p.paused, 'utf8').trim() || 'paused' };
    }
    const current = readLease(p.lease);
    if (current && !isStale(current, now) && current.owner !== owner) {
      journal(p, { event: 'refused', owner, holder: current.owner });
      return { ok: false, holder: current };
    }
    const started = journalEntries(p).filter((entry) => (entry.event === 'acquired' || entry.event === 'took-over-stale') && now - Date.parse(entry.at) < 24 * 3_600_000);
    if (started.length >= limits.maxRunsPerDay && current?.owner !== owner) {
      journal(p, { event: 'refused-budget', owner, sessions: started.length });
      return { ok: false, budget: `${started.length} sessions started in the last 24 hours (limit ${limits.maxRunsPerDay})` };
    }
    if (current && !current.released && current.owner !== owner && failedInRow(p) + 1 >= limits.maxFailedInRow) {
      // This takeover would be another interrupted session in a row: stop and wait for the owner.
      const reason = `auto-paused: ${limits.maxFailedInRow} failed or interrupted sessions in a row (last holder ${current.owner})`;
      fs.writeFileSync(p.paused, `${reason}\n`);
      journal(p, { event: 'took-over-stale', owner, previous: current.owner });
      journal(p, { event: 'paused', reason });
      return { ok: false, paused: reason };
    }
    const at = new Date(now).toISOString();
    const lease = { owner, acquiredAt: current?.owner === owner && !current.released ? current.acquiredAt : at, heartbeatAt: at, ttlMinutes, note: null, released: false };
    writeAtomic(p.lease, lease);
    journal(p, { event: current && !current.released && current.owner !== owner ? 'took-over-stale' : 'acquired', owner, previous: current?.owner ?? null });
    return { ok: true, lease };
  });
}

export function heartbeat(owner, note = null, p = paths(), now = Date.now()) {
  return withLock(p, () => {
    const current = readLease(p.lease);
    if (!current || current.owner !== owner || current.released) return { ok: false, holder: current };
    const lease = { ...current, heartbeatAt: new Date(now).toISOString(), note };
    writeAtomic(p.lease, lease);
    journal(p, { event: 'heartbeat', owner, note });
    return { ok: true, lease };
  });
}

export function release(owner, reason, next = null, p = paths(), now = Date.now()) {
  if (!reason) throw new Error('release needs a stop reason.');
  return withLock(p, () => {
    const current = readLease(p.lease);
    if (!current || current.owner !== owner) return { ok: false, holder: current };
    const lease = { ...current, released: true, releasedAt: new Date(now).toISOString(), stopReason: reason, next };
    writeAtomic(p.lease, lease);
    journal(p, { event: 'released', owner, reason, next });
    if (/^failed/i.test(reason) && failedInRow(p) >= limits.maxFailedInRow) {
      const why = `auto-paused: ${limits.maxFailedInRow} failed or interrupted sessions in a row`;
      fs.writeFileSync(p.paused, `${why}\n`);
      journal(p, { event: 'paused', reason: why });
    }
    return { ok: true, lease };
  });
}

function readTracks(p) {
  try { return JSON.parse(fs.readFileSync(p.tracks, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

/** The first open track whose dependencies are done and which is not parked, in ledger order. */
export function next(p = paths(), now = Date.now(), ledger = JSON.parse(fs.readFileSync(ledgerPath(), 'utf8'))) {
  const tracks = ledger.completionTracks?.tracks ?? [];
  const state = readTracks(p);
  const done = new Set(tracks.filter((track) => track.status === 'done').map((track) => track.id));
  const skipped = [];
  for (const track of tracks) {
    if (track.status === 'done') continue;
    const waiting = track.dependsOn.filter((id) => !done.has(id));
    const parked = state[track.id]?.parkedUntil && Date.parse(state[track.id].parkedUntil) > now ? state[track.id].parkedUntil : null;
    if (track.status === 'blocked' || waiting.length || parked) { skipped.push({ id: track.id, why: track.status === 'blocked' ? `blocked: ${track.blocker}` : waiting.length ? `waits for ${waiting.join(', ')}` : `parked until ${parked}` }); continue; }
    return { ok: true, track, attempts: state[track.id] ?? null, skipped, remaining: tracks.filter((entry) => entry.status !== 'done').length, previous: readLease(p.lease) };
  }
  return { ok: false, skipped, remaining: tracks.filter((entry) => entry.status !== 'done').length };
}

/** Records how a session went on a track; repeated sessions without progress park the track. */
export function record(owner, trackId, outcome, note = null, p = paths(), now = Date.now()) {
  if (!['progress', 'no-progress', 'blocked'].includes(outcome)) throw new Error('outcome is progress, no-progress or blocked.');
  return withLock(p, () => {
    const state = readTracks(p);
    const entry = { sessions: 0, noProgress: 0, parkedUntil: null, ...state[trackId] };
    entry.sessions++;
    entry.lastOutcome = outcome;
    entry.lastNote = note;
    entry.lastAt = new Date(now).toISOString();
    entry.noProgress = outcome === 'progress' ? 0 : entry.noProgress + 1;
    entry.parkedUntil = outcome === 'blocked' || entry.noProgress >= limits.maxNoProgress ? new Date(now + limits.parkHours * 3_600_000).toISOString() : null;
    state[trackId] = entry;
    writeAtomic(p.tracks, state);
    journal(p, { event: 'recorded', owner, track: trackId, outcome, note, parkedUntil: entry.parkedUntil });
    return { ok: true, track: trackId, ...entry };
  });
}

export function status(p = paths(), now = Date.now()) {
  const lease = readLease(p.lease);
  const paused = fs.existsSync(p.paused) ? fs.readFileSync(p.paused, 'utf8').trim() : false;
  return { lease, active: !!lease && !isStale(lease, now), paused, tracks: readTracks(p), failedInRow: failedInRow(p) };
}

export function pause(reason = 'paused by the owner', p = paths()) {
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.paused, `${reason}\n`);
  journal(p, { event: 'paused', reason });
}

export function resume(p = paths()) {
  fs.rmSync(p.paused, { force: true });
  journal(p, { event: 'resumed' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, owner, ...rest] = process.argv.slice(2);
  const print = (value) => console.log(JSON.stringify(value, null, 2));
  if (command === 'acquire') {
    const result = acquire(owner, rest[0] ? Number(rest[0]) : 45);
    print(result);
    process.exit(result.ok ? 0 : result.paused ? 5 : result.budget ? 6 : 3);
  } else if (command === 'heartbeat') {
    const result = heartbeat(owner, rest.join(' ') || null);
    print(result);
    process.exit(result.ok ? 0 : 4);
  } else if (command === 'release') {
    const result = release(owner, rest[0], rest.slice(1).join(' ') || null);
    print(result);
    process.exit(result.ok ? 0 : 4);
  } else if (command === 'pause') {
    pause([owner, ...rest].filter(Boolean).join(' ') || undefined);
    print(status());
  } else if (command === 'resume') {
    resume();
    print(status());
  } else if (command === 'next') {
    const result = next();
    print(result);
    process.exit(result.ok ? 0 : 7);
  } else if (command === 'record') {
    print(record(owner, rest[0], rest[1], rest.slice(2).join(' ') || null));
  } else if (command === 'status') {
    print(status());
  } else {
    console.error('Usage: dev-autopilot.mjs acquire|heartbeat|release|record|next|status|pause|resume ...');
    process.exit(2);
  }
}
