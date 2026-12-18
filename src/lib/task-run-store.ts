// Durable state of unattended task runs (AUTO-0001), in the local database. Every change is one transaction, so a crash
// leaves either the state before it or the state after it. A window works on a task only while it holds that task's
// token; a late or duplicate report with another token is refused.
import { randomUUID } from 'node:crypto';
import type { LocalStore } from './local-store.ts';
import { StorageError } from './storage-tables.ts';
import {
  attemptFingerprint, backoffMs, exceededLimit, isActiveRun, isEnded, isLeased, nextTask, runOrder, runSummary,
  type ApprovalRequest, type AttemptEntry, type ItemStatus, type RunAction, type RunEvidence, type RunItem, type RunRecord, type RunStatus, type RunUsage,
} from './task-runner.ts';

const MAX_EVENTS_SHOWN = 300;
/** How often a run may continue by itself after a restart, so a task that crashes the app cannot loop. */
export const MAX_AUTO_RESUMES = 3;
/** Longest gap between reports counted as working time; a sleeping computer is not work. */
const MAX_TICK_GAP_MS = 60_000;

type RunData = Pick<RunRecord, 'spec' | 'projectName' | 'projectPath' | 'providerName' | 'storage'> & { lastTick?: number };
type ItemData = Omit<RunItem, 'taskId' | 'position' | 'status'>;
export type NewRun = Omit<RunData, 'lastTick'> & { items: (Pick<RunItem, 'taskId' | 'workbench' | 'dependsOn' | 'checks' | 'review' | 'design' | 'title'> & { previousStatus?: string })[] };
export type TickReport = { taskId: number; token: string; steps: number; tokens: number; tokensEstimated?: boolean; lastAction?: string; approval?: ApprovalRequest | null };
export type TickResult = { owner: boolean; run: RunRecord; /** Tasks this window must abandon now. */ cancel: number[]; /** Tasks put back because nobody worked on them any more. */ lost?: number[]; start?: { taskId: number; token: string } };
export type AttemptResult = { outcome: 'passed' | 'failed' | 'error' | 'review'; reason: string; retry?: boolean; evidence?: RunEvidence; actions?: RunAction[] };

export class TaskRunStore {
  private readonly store: LocalStore;
  private readonly now: () => number;
  /** Whether a window that claimed a run is still there (its presence connection is open). */
  private readonly ownerAlive: (owner: string, seenAt: number) => boolean;

  constructor(store: LocalStore, options: { now?: () => number; ownerAlive: (owner: string, seenAt: number) => boolean }) {
    this.store = store;
    this.now = options.now ?? Date.now;
    this.ownerAlive = options.ownerAlive;
  }

  private iso() { return new Date(this.now()).toISOString(); }

  // ---- rows

  private load(id: number, events = false): { run: RunRecord; data: RunData; tokens: Map<number, string | null>; autoResumes: number } {
    const row = this.store.db.prepare('SELECT * FROM task_runs WHERE id = ?').get(id);
    if (!row) throw new StorageError(`Task run ${id} was not found.`, 404);
    const data = JSON.parse(String(row.data)) as RunData;
    const tokens = new Map<number, string | null>();
    const items = this.store.db.prepare('SELECT * FROM task_run_items WHERE run_id = ? ORDER BY position').all(id).map((item) => {
      tokens.set(Number(item.task_id), item.token === null ? null : String(item.token));
      return { ...(JSON.parse(String(item.data)) as ItemData), taskId: Number(item.task_id), position: Number(item.position), status: String(item.status) as ItemStatus } as RunItem;
    });
    const list = events ? this.store.db.prepare('SELECT * FROM task_run_events WHERE run_id = ? ORDER BY id DESC LIMIT ?').all(id, MAX_EVENTS_SHOWN).reverse() : [];
    return {
      data, tokens, autoResumes: Number(row.auto_resumes),
      run: {
        id, status: String(row.status) as RunStatus, spec: data.spec, projectName: data.projectName, projectPath: data.projectPath, providerName: data.providerName, storage: data.storage,
        usage: JSON.parse(String(row.usage)) as RunUsage, stopReason: String(row.stop_reason), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
        finishedAt: row.finished_at === null ? null : String(row.finished_at), owner: row.owner === null ? null : String(row.owner), items,
        events: list.map((event) => ({ id: Number(event.id), taskId: event.task_id === null ? null : Number(event.task_id), at: String(event.at), kind: String(event.kind), text: String(event.text) })),
      },
    };
  }

  private saveItem(runId: number, item: RunItem, token: string | null) {
    const { taskId, position, status, ...data } = item;
    this.store.db.prepare('UPDATE task_run_items SET status = ?, token = ?, position = ?, data = ? WHERE run_id = ? AND task_id = ?').run(status, token, position, JSON.stringify(data), runId, taskId);
  }

  private event(runId: number, kind: string, text: string, taskId: number | null = null) {
    this.store.db.prepare('INSERT INTO task_run_events (run_id, task_id, at, kind, text) VALUES (?, ?, ?, ?, ?)').run(runId, taskId, this.iso(), kind, text.slice(0, 1000));
  }

  private setRun(id: number, status: RunStatus, reason: string) {
    this.store.db.prepare('UPDATE task_runs SET status = ?, stop_reason = ?, updated_at = ?, finished_at = ?, owner = CASE WHEN ? THEN owner ELSE NULL END WHERE id = ?')
      .run(status, reason, this.iso(), isActiveRun(status) ? null : this.iso(), status === 'running' || status === 'paused' ? 1 : 0, id);
    this.event(id, status, reason || status);
  }

  // ---- reading

  /** The active run, with a window that went away already accounted for. */
  active(): RunRecord | null {
    const row = this.store.db.prepare("SELECT id FROM task_runs WHERE status IN ('running', 'paused', 'interrupted')").get();
    if (!row) return null;
    const id = Number(row.id);
    this.releaseLost(id);
    return this.load(id, true).run;
  }
  get(id: number): RunRecord { this.releaseLost(id); return this.load(id, true).run; }
  list(limit = 30): (Omit<RunRecord, 'events'> & { summary: string })[] {
    return this.store.db.prepare('SELECT id FROM task_runs ORDER BY id DESC LIMIT ?').all(limit).map((row) => {
      const run: Partial<RunRecord> & Omit<RunRecord, 'events'> = this.load(Number(row.id)).run;
      delete run.events;
      return { ...run, summary: runSummary(run.items) };
    });
  }

  // ---- lifecycle

  create(input: NewRun): RunRecord {
    const order = runOrder(input.items);
    return this.store.transaction(() => {
      if (this.store.db.prepare("SELECT 1 FROM task_runs WHERE status IN ('running', 'paused', 'interrupted')").get()) {
        throw new StorageError('Another task run is still open. Stop it or let it finish first.', 409);
      }
      const { items, ...data } = input;
      const usage: RunUsage = { activeMs: 0, steps: 0, tokens: 0, tokensEstimated: false };
      const id = Number(this.store.db.prepare("INSERT INTO task_runs (status, data, usage, created_at, updated_at) VALUES ('running', ?, ?, ?, ?)")
        .run(JSON.stringify(data), JSON.stringify(usage), this.iso(), this.iso()).lastInsertRowid);
      for (const item of items) {
        const { taskId, ...rest } = item;
        const full: ItemData = { ...rest, attempts: 0, log: [], notBefore: null, lastAction: '', reason: '', approval: null, evidence: {} };
        this.store.db.prepare("INSERT INTO task_run_items (run_id, task_id, position, status, data) VALUES (?, ?, ?, 'pending', ?)").run(id, taskId, order.indexOf(taskId), JSON.stringify(full));
      }
      this.event(id, 'running', `Started with ${items.length} task${items.length === 1 ? '' : 's'}.`);
      return this.load(id, true).run;
    });
  }

  /** Put tasks back when the window that worked on them is gone. The run waits for the user (see resume). */
  private releaseLost(id: number) {
    const row = this.store.db.prepare('SELECT status, owner, owner_seen FROM task_runs WHERE id = ?').get(id);
    if (!row?.owner || !['running', 'paused'].includes(String(row.status)) || this.ownerAlive(String(row.owner), Number(row.owner_seen))) return;
    this.store.transaction(() => {
      const { run, tokens } = this.load(id);
      // A task set aside for your approval has no token: no window was working on it, so it keeps waiting.
      for (const item of run.items) if (isLeased(item.status) && tokens.get(item.taskId)) this.putBack(id, item, 'interrupted', 'The VibeForge window that ran this task closed, reloaded or stopped responding.');
      this.store.db.prepare('UPDATE task_runs SET owner = NULL WHERE id = ?').run(id);
      if (run.status === 'running') this.setRun(id, 'interrupted', 'The VibeForge window that ran these tasks closed, reloaded or stopped responding.');
    });
  }

  private putBack(runId: number, item: RunItem, outcome: 'interrupted' | 'stopped' | 'deferred', reason: string) {
    this.endAttempt(item, outcome, reason);
    this.saveItem(runId, { ...item, status: 'pending', approval: null, reason }, null);
    this.event(runId, outcome, reason, item.taskId);
  }

  private endAttempt(item: RunItem, outcome: NonNullable<AttemptEntry['outcome']>, reason: string, fingerprint?: string) {
    const last = item.log[item.log.length - 1];
    if (last && !last.endedAt) Object.assign(last, { endedAt: this.iso(), outcome, reason: reason.slice(0, 1500), ...(fingerprint ? { fingerprint } : {}) });
  }

  pause(id: number): RunRecord {
    return this.store.transaction(() => {
      if (this.load(id).run.status !== 'running') throw new StorageError('Only a running task run can be paused.', 409);
      this.setRun(id, 'paused', 'Paused by you.');
      return this.load(id, true).run;
    });
  }

  /** Continue a paused or interrupted run. `automatic` is the saved "continue after a restart" choice, not a click. */
  resume(id: number, automatic = false): RunRecord {
    this.releaseLost(id);
    return this.store.transaction(() => {
      const { run, autoResumes } = this.load(id);
      if (run.status !== 'paused' && run.status !== 'interrupted') throw new StorageError('This task run is not paused or interrupted.', 409);
      if (automatic) {
        if (run.status !== 'interrupted' || !run.spec.autoResume) throw new StorageError('This task run does not continue by itself.', 409);
        if (autoResumes >= MAX_AUTO_RESUMES) throw new StorageError(`The run already continued by itself ${MAX_AUTO_RESUMES} times. Resume it yourself if it should go on.`, 409);
        this.store.db.prepare('UPDATE task_runs SET auto_resumes = auto_resumes + 1 WHERE id = ?').run(id);
      }
      for (const item of run.items) {
        // An attempt the restart cut short is not the task's fault, but only your own Resume gives it back: a task that
        // crashes the app would otherwise start again forever.
        const last = item.log[item.log.length - 1];
        if (item.status === 'pending' && last?.outcome === 'interrupted') {
          if (!automatic) this.saveItem(id, { ...item, attempts: Math.max(item.attempts - 1, 0) }, null);
          else if (item.attempts >= run.spec.limits.attempts) this.fail(id, run, item, 'The attempt limit was reached; the last attempt was cut short by a restart.');
        }
      }
      this.setRun(id, 'running', automatic ? 'Continued after a restart, as you chose when you started it.' : 'Resumed by you.');
      this.finishIfEnded(id);
      return this.load(id, true).run;
    });
  }

  stop(id: number, reason = 'Stopped by you.'): RunRecord {
    return this.store.transaction(() => {
      const { run } = this.load(id);
      if (!isActiveRun(run.status)) return this.load(id, true).run;
      for (const item of run.items) {
        if (isEnded(item.status)) continue;
        this.endAttempt(item, 'stopped', reason);
        this.saveItem(id, { ...item, status: 'cancelled', approval: null, reason }, null);
      }
      this.setRun(id, 'stopped', reason);
      return this.load(id, true).run;
    });
  }

  // ---- working

  /** A window reports its progress, learns what to abandon, and receives the next task when one may start. */
  tick(id: number, owner: string, reports: TickReport[], capacity: { accept: boolean; workbenches: readonly string[] }): TickResult {
    this.releaseLost(id);
    return this.store.transaction(() => {
      const { run, data, tokens } = this.load(id);
      const all = reports.map((report) => report.taskId);
      if (run.status !== 'running' && run.status !== 'paused') return { owner: false, run: this.load(id, true).run, cancel: all };
      if (run.owner && run.owner !== owner) return { owner: false, run: this.load(id, true).run, cancel: all };
      const now = this.now();
      const cancel: number[] = [];
      const lost: number[] = [];
      // A task this window holds but does not report is not being worked on: its start or its result got lost, for
      // example while the server was down. It goes back instead of staying "working" forever.
      for (const item of run.items) {
        if (!isLeased(item.status) || !tokens.get(item.taskId) || all.includes(item.taskId)) continue;
        const why = 'The connection to VibeForge’s server was lost while this task was running.';
        if (item.attempts >= run.spec.limits.attempts) { this.endAttempt(item, 'interrupted', why); this.fail(id, run, item, `Attempt limit reached (${run.spec.limits.attempts}). ${why}`); } else this.putBack(id, item, 'interrupted', why);
        lost.push(item.taskId);
      }
      if (lost.length) { this.finishIfEnded(id); Object.assign(run, this.load(id).run); }
      const usage = run.usage;
      if (run.items.some((item) => item.status === 'running' || item.status === 'verifying')) usage.activeMs += Math.min(Math.max(now - (data.lastTick ?? now), 0), MAX_TICK_GAP_MS);
      for (const report of reports) {
        const item = run.items.find((entry) => entry.taskId === report.taskId);
        if (!item || !isLeased(item.status) || tokens.get(report.taskId) !== report.token) { cancel.push(report.taskId); continue; }
        usage.steps += report.steps;
        usage.tokens += report.tokens;
        usage.tokensEstimated ||= Boolean(report.tokensEstimated && report.tokens);
        const last = item.log[item.log.length - 1];
        if (last) { last.steps += report.steps; last.tokens += report.tokens; }
        if (report.lastAction && report.lastAction !== item.lastAction) { item.lastAction = report.lastAction.slice(0, 300); this.event(id, 'action', item.lastAction, item.taskId); }
        if (report.approval !== undefined && item.status !== 'verifying') {
          if (report.approval && item.status !== 'waiting_approval') this.event(id, 'approval', `Waiting for your approval: ${report.approval.preview}`, item.taskId);
          item.approval = report.approval;
          item.status = report.approval ? 'waiting_approval' : 'running';
        }
        this.saveItem(id, item, report.token);
      }
      this.store.db.prepare('UPDATE task_runs SET owner = ?, owner_seen = ?, usage = ?, data = ?, updated_at = ? WHERE id = ?')
        .run(owner, now, JSON.stringify(usage), JSON.stringify({ ...data, lastTick: now }), this.iso(), id);

      const phase = run.items.some((item) => item.status === 'verifying') ? 'checking' : run.items.some((item) => item.status === 'running') ? 'working' : 'starting';
      const limit = exceededLimit(usage, run.spec.limits, phase);
      if (limit && run.items.some((item) => !isEnded(item.status) && item.status !== 'needs_review')) {
        this.stop(id, limit);
        return { owner: true, run: this.load(id, true).run, cancel: all };
      }
      const next = run.status === 'running' && capacity.accept ? nextTask(run.items, now, capacity) : undefined;
      let start: TickResult['start'];
      if (next) {
        const token = randomUUID();
        next.attempts += next.approval?.granted ? 0 : 1; // Continuing after your Allow is the same attempt.
        next.log.push({ n: next.attempts, startedAt: this.iso(), steps: 0, tokens: 0 });
        this.saveItem(id, { ...next, status: 'running', notBefore: null, reason: '', lastAction: 'Starting' }, token);
        this.event(id, 'start', next.approval?.granted ? `Continued after your approval (${next.approval.tool}).` : `Attempt ${next.attempts} of ${run.spec.limits.attempts} started.`, next.taskId);
        start = { taskId: next.taskId, token };
      }
      return { owner: true, run: this.load(id, true).run, cancel, lost, start };
    });
  }

  private leased(id: number, taskId: number, token: string) {
    const loaded = this.load(id);
    const item = loaded.run.items.find((entry) => entry.taskId === taskId);
    if (!item || !isActiveRun(loaded.run.status) || !isLeased(item.status) || loaded.tokens.get(taskId) !== token) {
      throw new StorageError('This task is no longer assigned to this window, so its result was not used.', 409);
    }
    return { run: loaded.run, item };
  }

  /** Working time since it was last counted: an attempt usually ends between two ticks. */
  private countTime(id: number) {
    const { run, data } = this.load(id);
    const now = this.now();
    const activeMs = run.usage.activeMs + Math.min(Math.max(now - (data.lastTick ?? now), 0), MAX_TICK_GAP_MS);
    this.store.db.prepare('UPDATE task_runs SET usage = ?, data = ? WHERE id = ?').run(JSON.stringify({ ...run.usage, activeMs }), JSON.stringify({ ...data, lastTick: now }), id);
  }

  /** Work since the last tick, delivered together with the result so nothing escapes the limits. */
  countLast(id: number, taskId: number, token: string, used: { steps: number; tokens: number; estimated: boolean }) {
    this.store.transaction(() => {
      const { item } = this.leased(id, taskId, token);
      const last = item.log[item.log.length - 1];
      if (last) { last.steps += used.steps; last.tokens += used.tokens; }
      this.saveItem(id, item, token);
      this.countTime(id);
      this.addUsage(id, used.steps, used.tokens, used.estimated && used.tokens > 0);
    });
  }

  /** The agent finished its turn; the acceptance checks decide from here. */
  beginVerify(id: number, taskId: number, token: string): { run: RunRecord; item: RunItem } {
    return this.store.transaction(() => {
      const { run, item } = this.leased(id, taskId, token);
      this.saveItem(id, { ...item, status: 'verifying', approval: null, lastAction: 'Checking the result' }, token);
      this.event(id, 'verify', 'The agent finished. Checking the result against the acceptance checks.', taskId);
      return { run, item };
    });
  }

  addUsage(id: number, steps: number, tokens: number, estimated: boolean) {
    const { run } = this.load(id);
    this.store.db.prepare('UPDATE task_runs SET usage = ? WHERE id = ?').run(JSON.stringify({ ...run.usage, steps: run.usage.steps + steps, tokens: run.usage.tokens + tokens, tokensEstimated: run.usage.tokensEstimated || estimated }), id);
  }

  /** Records how an attempt ended and decides what happens next: done, another attempt, your review, or failed. */
  settle(id: number, taskId: number, token: string, result: AttemptResult): RunRecord {
    return this.store.transaction(() => {
      const { run, item } = this.leased(id, taskId, token);
      this.countTime(id);
      const fingerprint = result.outcome === 'failed' ? attemptFingerprint(result.actions ?? [], result.reason) : undefined;
      const repeated = Boolean(fingerprint && item.log.slice(0, -1).some((entry) => entry.fingerprint === fingerprint));
      this.endAttempt(item, result.outcome, result.reason, fingerprint);
      const base: RunItem = { ...item, approval: null, reason: result.reason, evidence: { ...result.evidence, ...(result.actions ? { actions: result.actions } : {}) } };
      if (result.outcome === 'passed') {
        this.saveItem(id, { ...base, status: 'done' }, null);
        this.event(id, 'done', result.reason, taskId);
      } else if (result.outcome === 'review') {
        this.saveItem(id, { ...base, status: 'needs_review' }, null);
        this.event(id, 'review', result.reason, taskId);
      } else if (result.retry === false || repeated || item.attempts >= run.spec.limits.attempts) {
        const why = repeated ? `No progress: two attempts did the same and ended the same way. ${result.reason}`
          : result.retry === false ? result.reason : `Attempt limit reached (${run.spec.limits.attempts}). ${result.reason}`;
        this.fail(id, run, base, why);
      } else {
        const wait = backoffMs(item.attempts);
        this.saveItem(id, { ...base, status: 'retry_wait', notBefore: this.now() + wait }, null);
        this.event(id, 'retry', `${result.reason} Trying again in ${Math.round(wait / 1000)} s.`, taskId);
      }
      this.finishIfEnded(id);
      return this.load(id, true).run;
    });
  }

  private fail(id: number, run: RunRecord, item: RunItem, reason: string) {
    this.saveItem(id, { ...item, status: 'failed', reason }, null);
    this.event(id, 'failed', reason, item.taskId);
    // Everything that needs this task cannot run; unrelated tasks go on.
    const lost = new Set([item.taskId]);
    for (let found = true; found;) {
      found = false;
      for (const other of run.items) {
        if (lost.has(other.taskId) || isEnded(other.status) || !other.dependsOn.some((dependency) => lost.has(dependency))) continue;
        lost.add(other.taskId);
        found = true;
        const why = `Not started: it depends on #${item.taskId} “${item.title}”, which did not finish.`;
        this.saveItem(id, { ...other, status: 'blocked', reason: why }, null);
        this.event(id, 'blocked', why, other.taskId);
      }
    }
  }

  private finishIfEnded(id: number) {
    const { run } = this.load(id);
    if (isActiveRun(run.status) && run.items.every((item) => isEnded(item.status))) {
      this.setRun(id, 'finished', run.items.every((item) => item.status === 'done') ? 'Every task passed its checks.' : `${runSummary(run.items)}.`);
    }
  }

  /** The task is not to run after all (done or taken over elsewhere, or deleted). */
  skip(id: number, taskId: number, token: string, status: 'done' | 'failed', reason: string): RunRecord {
    return this.store.transaction(() => {
      const { run, item } = this.leased(id, taskId, token);
      this.endAttempt(item, 'stopped', reason);
      if (status === 'done') { this.saveItem(id, { ...item, status: 'done', reason }, null); this.event(id, 'done', reason, taskId); } else this.fail(id, run, item, reason);
      this.finishIfEnded(id);
      return this.load(id, true).run;
    });
  }

  /**
   * A workbench tool needs your approval. The task is set aside with the exact call, so its workbench is free for other
   * tasks; nothing has run. Allow lets that one call through when the task continues.
   */
  defer(id: number, taskId: number, token: string, approval: ApprovalRequest): RunRecord {
    return this.store.transaction(() => {
      const { item } = this.leased(id, taskId, token);
      this.endAttempt(item, 'deferred', `Waiting for approval: ${approval.preview}`);
      this.saveItem(id, { ...item, status: 'waiting_approval', approval: { tool: approval.tool, preview: approval.preview, input: approval.input }, lastAction: `Waiting for approval: ${approval.tool}` }, null);
      this.event(id, 'approval', `Waiting for your approval: ${approval.preview}`, taskId);
      return this.load(id, true).run;
    });
  }

  decideDeferred(id: number, taskId: number, allow: boolean): RunRecord {
    return this.store.transaction(() => {
      const { run, tokens } = this.load(id);
      const item = run.items.find((entry) => entry.taskId === taskId);
      if (!item || !isActiveRun(run.status) || item.status !== 'waiting_approval' || tokens.get(taskId) || !item.approval) throw new StorageError('This approval is no longer waiting.', 409);
      if (allow) {
        this.saveItem(id, { ...item, status: 'pending', approval: { ...item.approval, granted: true } }, null);
        this.event(id, 'allowed', `You allowed: ${item.approval.preview}`, taskId);
      } else this.fail(id, run, { ...item, approval: null }, `You denied: ${item.approval.preview}`);
      this.finishIfEnded(id);
      return this.load(id, true).run;
    });
  }

  /** Your own verdict on a task whose criteria nothing else could check. */
  review(id: number, taskId: number, accept: boolean): RunRecord {
    return this.store.transaction(() => {
      const { run } = this.load(id);
      const item = run.items.find((entry) => entry.taskId === taskId);
      if (!item || !isActiveRun(run.status) || item.status !== 'needs_review') throw new StorageError('This task is not waiting for your review.', 409);
      if (accept) { this.saveItem(id, { ...item, status: 'done', reason: 'Accepted by you.' }, null); this.event(id, 'done', 'Accepted by you.', taskId); } else this.fail(id, run, item, 'You did not accept the result.');
      this.finishIfEnded(id);
      return this.load(id, true).run;
    });
  }
}
