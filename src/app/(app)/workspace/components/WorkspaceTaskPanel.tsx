'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useTasks } from '@/features/tasks/hooks';
import { finishedReport } from '@/lib/task-report';
import { canPlayTask } from '@/features/tasks/playable';
import { Play, Square, Loader2, ListTodo } from 'lucide-react';
import type { Task } from '@/types';

const GROUPS: { label: string; statuses: Task['status'][] }[] = [
  { label: 'To do', statuses: ['backlog', 'todo'] },
  { label: 'In progress', statuses: ['in_progress', 'review', 'testing', 'blocked'] },
  { label: 'Done', statuses: ['done'] },
];

export function WorkspaceTaskPanel({
  onPlayTask,
  onPlayAll,
  onStop
}: {
  onPlayTask: (task: Task) => void;
  onPlayAll: (tasks: Task[]) => void;
  onStop: () => void;
}) {
  const { activeProjectId, openedFolder } = useUiStore();
  const { data, isLoading, error, refetch, isFetching } = useTasks(activeProjectId, { all: true });
  const router = useRouter();
  const { taskQueue, playingTaskId, agentStatusText } = useWorkspaceStore();
  const tasks = data?.list ?? [];
  const runnable = error ? [] : tasks.filter((task) => canPlayTask(task.status));

  return (
    <div data-task-panel className="flex h-full flex-col bg-[var(--ws-181818)] text-[var(--ws-cccccc)]">
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-semibold tracking-wide text-[var(--ws-bbbbbb)]">TASKS</span>
        <div className="flex items-center gap-1">
          {playingTaskId !== null && (
            <button
              onClick={onStop}
              title="Stop"
              className="flex size-[22px] items-center justify-center rounded text-[var(--ws-f14c4c)] hover:bg-[var(--ws-2a2d2e)]"
            >
              <Square className="size-3 fill-current" />
            </button>
          )}
          <button
            onClick={() => runnable.length > 0 && onPlayAll(runnable)}
            disabled={runnable.length === 0 || playingTaskId !== null}
            title={playingTaskId !== null ? 'A task is already running' : runnable.length ? 'Play all open tasks' : 'There are no open tasks to play'}
            className="flex size-[22px] items-center justify-center rounded text-[var(--ws-89d185)] hover:bg-[var(--ws-2a2d2e)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {playingTaskId !== null ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {!activeProjectId ? (
          <div className="px-3 py-4 text-[12px] leading-5 text-[var(--ws-9a9a9a)]">
            {openedFolder ? (
              <p>Save this folder on the Projects page to attach tasks.</p>
            ) : (
              <p>No project is open. <Link href="/projects" className="text-[var(--ws-cccccc)] underline underline-offset-2">Open a project</Link></p>
            )}
          </div>
        ) : isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-4 animate-spin text-[var(--ws-858585)]" />
          </div>
        ) : error ? (
          // An unreachable task service must not look like an empty project; the rest of the Workspace does not need it.
          <div role="alert" className="space-y-2 px-3 py-4 text-[12px] leading-5 text-[var(--ws-9a9a9a)]">
            <p className="text-[var(--ws-cccccc)]">Tasks could not be loaded.</p>
            <p className="[overflow-wrap:anywhere]">{error.message}</p>
            <button type="button" disabled={isFetching} onClick={() => void refetch()} className="rounded-md border border-ws-ink/15 px-2 py-0.5 text-ws-ink hover:bg-ws-ink/10 disabled:opacity-50">{isFetching ? 'Trying…' : 'Try again'}</button>
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center px-3 py-8 text-center text-[12px] text-[var(--ws-858585)]">
            <ListTodo className="mb-2 size-5 text-[var(--ws-555555)]" />
            No tasks in this project.
          </div>
        ) : GROUPS.map((group) => {
          const items = tasks.filter((task) => group.statuses.includes(task.status));
          if (!items.length) return null;
          return (
            <section key={group.label} className="mt-2">
              <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-[var(--ws-6e6e6e)]">
                {group.label}
                <span className="ml-1.5 text-[var(--ws-4e4e4e)]">{items.length}</span>
              </p>
              {items.map((task) => {
                const isPlaying = playingTaskId === task.Id;
                const isQueued = taskQueue.some((queued) => queued.Id === task.Id);
                const report = task.status === 'done' ? finishedReport(task.related_docs || '') : [];
                return (
                  <div key={task.Id} className={`px-2 py-1.5 ${isPlaying ? 'bg-sky-500/15' : 'hover:bg-[var(--ws-2a2d2e)]'}`}>
                    <div className="flex items-start gap-1.5">
                      {canPlayTask(task.status) ? (
                        <button
                          onClick={() => isPlaying ? onStop() : onPlayTask(task)}
                          disabled={!isPlaying && playingTaskId !== null}
                          aria-label={`${isPlaying ? 'Stop' : 'Play'} ${task.title}`}
                          title={isPlaying ? 'Stop' : playingTaskId !== null ? 'Another task is running' : 'Play task'}
                          className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-[var(--ws-858585)] hover:text-[var(--ws-89d185)] disabled:cursor-not-allowed"
                        >
                          {isPlaying
                            ? <Square className="size-2.5 fill-[var(--ws-f14c4c)] text-[var(--ws-f14c4c)]" />
                            : <Play className="size-3 fill-current" />}
                        </button>
                      ) : <span aria-hidden className="size-4 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => router.push(`/tasks?task=${task.Id}`)}
                          className={`text-left text-[13px] leading-5 hover:underline ${task.status === 'done' ? 'text-[var(--ws-8a8a8a)]' : 'text-[var(--ws-cccccc)]'}`}
                        >
                          {task.title}
                        </button>
                        <p className="text-[11px] capitalize text-[var(--ws-6e6e6e)]">
                          {[task.priority, task.type, isQueued ? 'queued' : ''].filter(Boolean).join(' · ')}
                        </p>
                        {isPlaying && (
                          <p className="mt-1 text-[12px] leading-5 text-[var(--ws-d6d6d6)]">{agentStatusText || 'Working'}</p>
                        )}
                        {report.length > 0 && (
                          <p className="mt-1 line-clamp-3 text-[12px] leading-5 text-[var(--ws-9a9a9a)]">{report[0]}</p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
