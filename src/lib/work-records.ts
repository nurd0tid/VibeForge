/**
 * The values Tasks, the Kanban board, Planner, Schedule and the Dashboard agree on.
 * Anything that writes a task or schedule item (the drawer, the Planner, the agent tools) uses these lists,
 * so a record never lands in a status no board column or filter shows.
 */
export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'review', 'testing', 'done', 'blocked'] as const;
export const TASK_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const TASK_TYPES = ['feature', 'bug', 'chore', 'refactor', 'docs'] as const;
export const SCHEDULE_STATUSES = ['planned', 'in_progress', 'done', 'skipped', 'blocked'] as const;

/** What people read for each task status: the Kanban column names. */
export const TASK_STATUS_LABELS: Record<(typeof TASK_STATUSES)[number], string> = {
  backlog: 'Backlog', todo: 'To Do', in_progress: 'In Progress', review: 'Review', testing: 'Testing', done: 'Done', blocked: 'Blocked',
};

type Allowed<T extends readonly string[]> = T[number];

function pick<T extends readonly string[]>(allowed: T, value: unknown, fallback: Allowed<T>, aliases: Record<string, Allowed<T>> = {}): Allowed<T> {
  if (value === undefined || value === null || value === '') return fallback;
  const key = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if ((allowed as readonly string[]).includes(key)) return key as Allowed<T>;
  if (aliases[key]) return aliases[key];
  throw new Error(`"${value}" is not one of: ${allowed.join(', ')}.`);
}

// Words agents and people commonly use for the same states.
const taskStatusAliases: Record<string, Allowed<typeof TASK_STATUSES>> = { to_do: 'todo', open: 'todo', doing: 'in_progress', in_review: 'review', completed: 'done', complete: 'done', finished: 'done' };
const scheduleStatusAliases: Record<string, Allowed<typeof SCHEDULE_STATUSES>> = { todo: 'planned', to_do: 'planned', doing: 'in_progress', completed: 'done', complete: 'done', finished: 'done' };

export const taskStatus = (value: unknown) => pick(TASK_STATUSES, value, 'todo', taskStatusAliases);
export const taskPriority = (value: unknown) => pick(TASK_PRIORITIES, value, 'medium', { urgent: 'critical' });
export const taskType = (value: unknown) => pick(TASK_TYPES, value, 'feature', { documentation: 'docs' });
export const scheduleStatus = (value: unknown) => pick(SCHEDULE_STATUSES, value, 'planned', scheduleStatusAliases);

/** A positive whole project ID, or an error that says how to get one. Never a guessed default. */
export function requiredProjectId(...candidates: unknown[]): number {
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') continue;
    const id = Number(candidate);
    if (Number.isInteger(id) && id > 0) return id;
  }
  throw new Error('No project is selected. Open or save a project in Projects first, so the record belongs to it.');
}

/** Sends items one at a time and reports exactly what happened, instead of counting only successes. */
export async function createEach<T>(items: T[], send: (item: T) => Promise<Response>): Promise<{ created: number; failed: { item: T; message: string }[] }> {
  let created = 0;
  const failed: { item: T; message: string }[] = [];
  for (const item of items) {
    try {
      const res = await send(item);
      if (res.ok) { created += 1; continue; }
      const body = await res.json().catch(() => null) as { error?: string } | null;
      failed.push({ item, message: body?.error || `The server answered ${res.status}.` });
    } catch (error) {
      failed.push({ item, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { created, failed };
}
