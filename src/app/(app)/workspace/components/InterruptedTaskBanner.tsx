'use client';

import { AlertTriangle, X } from 'lucide-react';

export function InterruptedTaskBanner({ 
  lastMessage, 
  onResume, 
  onDismiss 
}: { 
  lastMessage: string, 
  onResume: () => void, 
  onDismiss: () => void 
}) {
  return (
    <div className="bg-[var(--ws-c74e39)]/10 border-t border-[var(--ws-c74e39)]/20 px-3 py-2 flex flex-col gap-1.5 text-xs flex-shrink-0 relative">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-3.5 text-[var(--ws-c74e39)] flex-shrink-0" />
        <span className="font-semibold text-[var(--ws-cccccc)]">Task Interrupted</span>
        <button onClick={onDismiss} className="ml-auto text-[var(--ws-888888)] hover:text-[var(--ws-cccccc)]">
          <X className="size-3" />
        </button>
      </div>
      <p className="text-[var(--ws-888888)] leading-relaxed">
        The agent connection was interrupted. The last prompt was:
        <br />
        <span className="text-[var(--ws-cccccc)] italic line-clamp-1 mt-1">&quot;{lastMessage}&quot;</span>
      </p>
      <div className="mt-1 flex gap-2">
        <button onClick={onResume} className="bg-[var(--ws-c74e39)] text-white px-2 py-1 rounded text-[10px] hover:bg-[var(--ws-a63a28)] transition-colors">
          Resume Task
        </button>
        <button onClick={onDismiss} className="bg-[var(--ws-333333)] text-[var(--ws-cccccc)] px-2 py-1 rounded text-[10px] hover:bg-[var(--ws-444444)] transition-colors">
          Dismiss
        </button>
      </div>
    </div>
  );
}
