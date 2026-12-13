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
  const { data, isLoading } = useTasks(activeProjectId);
  const router = useRouter();
  const { taskQueue, playingTaskId, agentStatusText } = useWorkspaceStore();
  const tasks = data?.list ?? [];
  const runnable = tasks.filter((task) => canPlayTask(task.status));

  return (
    <div className="flex h-full flex-col bg-[#181818] text-[#cccccc]">
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-semibold tracking-wide text-[#bbbbbb]">TASKS</span>
        <div className="flex items-center gap-1">
          {playingTaskId !== null && (
            <button
              onClick={onStop}
              title="Stop"
              className="flex size-[22px] items-center justify-center rounded text-[#f14c4c] hover:bg-[#2a2d2e]"
            >
              <Square className="size-3 fill-current" />
            </button>
          )}
          <button
            onClick={() => runnable.length > 0 && onPlayAll(runnable)}
            disabled={runnable.length === 0 || playingTaskId !== null}
            title="Play all open tasks"
            className="flex size-[22px] items-center justify-center rounded text-[#89d185] hover:bg-[#2a2d2e] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {playingTaskId !== null ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {!activeProjectId ? (
          <div className="px-3 py-4 text-[12px] leading-5 text-[#9a9a9a]">
            {openedFolder ? (
              <p>Save this folder on the Projects page to attach tasks.</p>
            ) : (
              <p>No project is open. <Link href="/projects" className="text-[#cccccc] underline underline-offset-2">Open a project</Link></p>
            )}
          </div>
        ) : isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-4 animate-spin text-[#858585]" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center px-3 py-8 text-center text-[12px] text-[#858585]">
            <ListTodo className="mb-2 size-5 text-[#555]" />
            No tasks in this project.
          </div>
        ) : GROUPS.map((group) => {
          const items = tasks.filter((task) => group.statuses.includes(task.status));
          if (!items.length) return null;
          return (
            <section key={group.label} className="mt-2">
              <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-[#6e6e6e]">
                {group.label}
                <span className="ml-1.5 text-[#4e4e4e]">{items.length}</span>
              </p>
              {items.map((task) => {
                const isPlaying = playingTaskId === task.Id;
                const isQueued = taskQueue.some((queued) => queued.Id === task.Id);
                const report = task.status === 'done' ? finishedReport(task.related_docs || '') : [];
                return (
                  <div key={task.Id} className={`px-2 py-1.5 hover:bg-[#2a2d2e] ${isPlaying ? 'bg-[#04395e]' : ''}`}>
                    <div className="flex items-start gap-1.5">
                      {canPlayTask(task.status) && (
                        <button
                          onClick={() => isPlaying ? onStop() : onPlayTask(task)}
                          disabled={!isPlaying && playingTaskId !== null}
                          title={isPlaying ? 'Stop' : 'Play task'}
                          className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-[#858585] hover:text-[#89d185] disabled:cursor-not-allowed"
                        >
                          {isPlaying
                            ? <Square className="size-2.5 fill-[#f14c4c] text-[#f14c4c]" />
                            : <Play className="size-3 fill-current" />}
                        </button>
                      )}
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => router.push(`/tasks?task=${task.Id}`)}
                          className={`text-left text-[13px] leading-5 hover:underline ${task.status === 'done' ? 'text-[#8a8a8a]' : 'text-[#cccccc]'}`}
                        >
                          {task.title}
                        </button>
                        <p className="text-[11px] capitalize text-[#6e6e6e]">
                          {[task.priority, task.type, isQueued ? 'queued' : ''].filter(Boolean).join(' · ')}
                        </p>
                        {isPlaying && (
                          <p className="mt-1 text-[12px] leading-5 text-[#d6d6d6]">{agentStatusText || 'Working'}</p>
                        )}
                        {report.length > 0 && (
                          <p className="mt-1 line-clamp-3 text-[12px] leading-5 text-[#9a9a9a]">{report[0]}</p>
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
