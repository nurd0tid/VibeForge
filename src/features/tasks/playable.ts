import type { Task } from '@/types';

const PLAYABLE = new Set<Task['status']>(['backlog', 'todo', 'in_progress']);

export function canPlayTask(status: Task['status']) {
  return PLAYABLE.has(status);
}
