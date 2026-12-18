'use client';

import { CornerDownLeft } from 'lucide-react';

export function ControlRequestCard({
  title,
  reason,
  onSkip,
  onRun,
}: {
  title: string;
  reason: string;
  onSkip: () => void;
  onRun: () => void;
}) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-3 rounded-xl border border-ws-ink/10 bg-[var(--ws-2a2a2a)] px-4 py-3">
        <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--ws-ededed)]">{title}</span>
        <button type="button" onClick={onSkip} className="shrink-0 px-2 text-[13px] text-[var(--ws-c8c8c8)] hover:text-ws-ink">
          Skip
        </button>
        <button
          type="button"
          onClick={onRun}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--ws-3b82f6)] px-3 py-1 text-[13px] font-medium text-white hover:bg-[var(--ws-4b8ef7)]"
        >
          Run
          <CornerDownLeft className="size-3.5" />
        </button>
      </div>
      <p className="mt-2 px-1 text-[13px] leading-relaxed text-[var(--ws-8d8d8d)]">{reason}</p>
    </div>
  );
}
