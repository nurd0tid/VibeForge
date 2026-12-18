import type { Task } from '@/types';

const PLAYABLE = new Set<Task['status']>(['backlog', 'todo', 'in_progress']);

export function canPlayTask(status: Task['status']) {
  return PLAYABLE.has(status);
}

/** Session key a Kanban column sets so the task drawer opens a new task in that column's status. */
export const NEW_TASK_STATUS_KEY = 'vibeforge.new-task-status';
