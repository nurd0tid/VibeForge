'use client';

import { useState } from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  CheckCircle2,
  Loader2,
  XCircle,
  Circle,
  ChevronRight,
} from 'lucide-react';

export function ActiveTodoStrip() {
  const { activeTodoList, dismissTodoList } = useWorkspaceStore();
  const [collapsed, setCollapsed] = useState(true);

  if (!activeTodoList || activeTodoList.dismissedByUser || activeTodoList.status === 'dismissed') {
    return null;
  }

  const items = activeTodoList.items || [];
  const completedCount = items.filter(i => i.status === 'done' || i.status === 'skipped').length;
  const totalCount = items.length;
  const allDone = totalCount > 0 && completedCount === totalCount;

  return (
    <div className="py-1">
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="flex items-center gap-2 text-[13px] text-[var(--ws-d4d4d4)] hover:text-ws-ink"
      >
        {allDone ? (
          <CheckCircle2 className="size-4 text-[var(--ws-bdbdbd)]" />
        ) : (
          <Loader2 className="size-4 animate-spin text-[var(--ws-bdbdbd)]" />
        )}
        <span>{completedCount} of {totalCount} To-dos{allDone ? ' Completed' : ''}</span>
        <ChevronRight className={`size-3.5 text-[var(--ws-777777)] transition-transform ${collapsed ? '' : 'rotate-90'}`} />
      </button>
      {!collapsed && (
        <div className="mt-2 flex flex-col gap-1 pl-6">
          {items.map((item) => (
            <div key={item.id} className="flex items-center gap-2 text-[13px]">
              {item.status === 'done' ? (
                <CheckCircle2 className="size-3.5 text-[var(--ws-bdbdbd)] shrink-0" />
              ) : item.status === 'running' ? (
                <Loader2 className="size-3.5 animate-spin text-[var(--ws-d0d0d0)] shrink-0" />
              ) : item.status === 'failed' ? (
                <XCircle className="size-3.5 text-[var(--ws-f85149)] shrink-0" />
              ) : (
                <Circle className="size-3.5 text-[var(--ws-6a6a6a)] shrink-0" />
              )}
              <span className={`truncate ${item.status === 'done' ? 'text-[var(--ws-8a8a8a)] line-through' : 'text-[var(--ws-e6e6e6)]'}`}>
                {item.title}
              </span>
            </div>
          ))}
          <button type="button" onClick={() => dismissTodoList()} className="mt-1 w-fit text-[12px] text-[var(--ws-777777)] hover:text-[var(--ws-d0d0d0)]">
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
