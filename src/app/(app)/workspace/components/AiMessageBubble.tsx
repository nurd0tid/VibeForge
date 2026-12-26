'use client';

import { memo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import ReactMarkdown from 'react-markdown';
import { markdownComponents } from '@/components/common/markdown';
import remarkGfm from 'remark-gfm';
import { useUiStore } from '@/stores/ui.store';
import type { AgentFileChange } from '@/lib/agent-changes';
import { agentModes, type AgentMode } from '../agent/modes';
import type { AgentStep, AiAttachmentMeta } from '@/stores/workspace.store';
import { withoutAttachedNote } from './attachment-meta';
import { proseOf } from '@/lib/agent-tools';
import {
  Cpu,
  Loader2,
  ChevronRight,
  Pencil,
  FilePlus,
  XCircle,
  FileCode,
  FolderOpen,
  Folder,
  Terminal,
  Brain,
  CornerUpLeft,
  ArrowUpRight,
  Paperclip,
  Clipboard,
  Check,
} from 'lucide-react';

function CopyMessageButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" aria-label="Copy response" title="Copy response" onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); }); }} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10 hover:text-ws-ink">
    {copied ? <Check className="size-3" /> : <Clipboard className="size-3" />}{copied ? 'Copied' : 'Copy'}
  </button>;
}

export function ToolCallStep({ step, active, onOpenChange }: { step: AgentStep; active?: boolean; onOpenChange?: (change: AgentFileChange) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [decided, setDecided] = useState(false);
  const isFinished = step.toolOutput !== undefined;
  const isEditFile = step.toolName === 'edit_file';
  const isWriteFile = step.toolName === 'write_file';
  const projectPath = useUiStore((state) => state.openedFolder?.path) || '';
  const waiting = !!step.needsApproval && !decided && (active || !step.approvalId);

  const choose = async (allow: boolean) => {
    if (submitting || decided) return;
    if (!step.approvalId && !allow) {
      setDecided(true);
      return;
    }
    setSubmitting(true);
    try {
      const body = step.approvalId
        ? { approvalId: step.approvalId, allow }
        : { name: step.toolName, projectPath, args: step.toolArgs || {} };
      const res = await fetch('/api/workspace/apply-tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not record approval.');
      setDecided(true);
      if (!step.approvalId) toast.success('Change applied');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record approval.');
    } finally {
      setSubmitting(false);
    }
  };
  const approvalButtons = waiting && (
    <div className="flex items-center gap-2 px-3 py-2">
      <button type="button" disabled={submitting} onClick={() => void choose(true)} className="rounded-md bg-primary px-2 py-1 text-[12px] font-medium text-primary-foreground disabled:opacity-50">Allow</button>
      <button type="button" disabled={submitting} onClick={() => void choose(false)} className="rounded-md px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10 disabled:opacity-50">Skip</button>
    </div>
  );
  const filePath = String(step.toolArgs?.path || step.toolArgs?.file || '');
  const fileName = filePath.split(/[/\\]/).pop() || filePath;
  const command = String(step.toolArgs?.command || '');
  const isRunning = Boolean(active && !isFinished && !waiting);

  if (isEditFile || isWriteFile) {
    const actionIcon = isEditFile ? <Pencil className="size-3.5 text-[var(--ws-a3a3a3)] shrink-0" /> : <FilePlus className="size-3.5 text-[var(--ws-a3a3a3)] shrink-0" />;
    const actionLabel = waiting ? 'Awaiting approval'
      : step.skipped ? 'Skipped'
      : step.isError ? (step.toolOutput?.startsWith('Blocked:') ? 'Blocked' : 'Failed')
      : isRunning ? (isEditFile ? 'Editing' : 'Creating')
      : !isFinished ? 'Stopped'
      : step.reviewStatus === 'reverted' ? 'Reverted'
      : isWriteFile && step.fileChange?.before == null ? 'Created' : 'Edited';
    const oldText = isEditFile ? step.toolArgs?.old_string : step.fileChange?.before;
    const newText = isEditFile ? step.toolArgs?.new_string : step.toolArgs?.content;
    const removedLines = !step.isError && oldText ? String(oldText).replace(/\r?\n$/, '').split('\n') : [];
    const addedLines = !step.isError && newText ? String(newText).replace(/\r?\n$/, '').split('\n') : [];
    const previewLimit = expanded ? undefined : 8;
    const change = step.reviewStatus !== 'reverted' ? step.fileChange : undefined;

    return (
      <div className="overflow-hidden rounded-xl border border-ws-ink/10 bg-[var(--ws-161616)]">
        <div className="flex items-center">
        <button type="button" aria-expanded={change ? undefined : expanded} onClick={() => change && onOpenChange ? onOpenChange(change) : setExpanded((v) => !v)} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left hover:bg-ws-ink/[0.05]">
          {isRunning ? <Loader2 className="size-3.5 animate-spin text-[var(--ws-a3a3a3)] shrink-0" /> : step.isError ? <XCircle className="size-3.5 text-[var(--ws-f85149)] shrink-0" /> : actionIcon}
          <FileCode className="size-3.5 shrink-0 text-[var(--ws-8a8a8a)]" />
          <span className="truncate font-mono text-[12px] text-[var(--ws-e6e6e6)]">{fileName}</span>
          <span className={`text-[12px] ${isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-8a8a8a)]'}`}>{actionLabel}</span>
          <span className="ml-auto flex items-center gap-2 font-mono text-[12px]">
            {addedLines.length > 0 && <span className="text-[var(--ws-3fb950)]">+{addedLines.length}</span>}
            {removedLines.length > 0 && <span className="text-[var(--ws-f85149)]">−{removedLines.length}</span>}
          </span>
          {change && <ArrowUpRight className="size-3 shrink-0 text-sky-700 dark:text-sky-300" />}
        </button>
        {change && <button type="button" title="Expand patch" aria-label="Expand patch" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="mr-2 shrink-0 rounded p-1 text-ws-ink/50 hover:bg-ws-ink/10">
          <ChevronRight className={`size-3.5 ${expanded ? 'rotate-90' : ''}`} />
        </button>}
        </div>
        {(removedLines.length > 0 || addedLines.length > 0) && (
          <div className="max-h-64 overflow-auto border-t border-ws-ink/10 font-mono text-[12px] leading-5">
            {removedLines.slice(0, previewLimit).map((line, i) => (
              <div key={`old-${i}`} className="flex bg-[var(--ws-f85149)]/10 px-3">
                <span className="w-4 shrink-0 text-[var(--ws-f85149)]">-</span>
                <span className="whitespace-pre text-[var(--ws-ffb4ab)]">{line || ' '}</span>
              </div>
            ))}
            {addedLines.slice(0, previewLimit).map((line, i) => (
              <div key={`new-${i}`} className="flex bg-[var(--ws-3fb950)]/10 px-3">
                <span className="w-4 shrink-0 text-[var(--ws-3fb950)]">+</span>
                <span className="whitespace-pre text-[var(--ws-b4f0c4)]">{line || ' '}</span>
              </div>
            ))}
          </div>
        )}
        {filePath && expanded && <div className="truncate px-3 py-1 font-mono text-[11px] text-[var(--ws-6a6a6a)]">{filePath}</div>}

        {step.isError && <p className="px-3 py-2 text-[12px] text-[var(--ws-ffb4ab)]">{step.toolOutput}</p>}
        {approvalButtons}
      </div>
    );
  }

  if (step.toolName === 'read_file') {
    const lineCount = step.toolOutput ? step.toolOutput.split('\n').length : 0;
    return (
      <div className="text-[13px]">
        <button type="button" onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-ws-ink/[0.04]">
          {isRunning ? <Loader2 className="size-3.5 animate-spin text-[var(--ws-a3a3a3)] shrink-0" /> : <FileCode className="size-3.5 text-[var(--ws-a3a3a3)] shrink-0" />}
          <span className={isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-cfcfcf)]'}>{isRunning ? 'Reading' : 'Read'}</span>
          <span className="truncate text-[var(--ws-8d8d8d)]">{fileName}</span>
          {isFinished && lineCount > 0 && (
            <span className="shrink-0 text-[11px] text-[var(--ws-666666)]">{lineCount} lines</span>
          )}
          <ChevronRight className={`ml-auto size-3.5 shrink-0 text-[var(--ws-666666)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        {expanded && step.toolOutput && (
          <div className="ml-4 text-[9px] text-[var(--ws-aaaaaa)] bg-[var(--ws-1a1a1a)] border border-[var(--ws-333333)] rounded p-1.5 mt-0.5 max-h-24 overflow-y-auto whitespace-pre-wrap">
            {step.toolOutput.slice(0, 600)}{step.toolOutput.length > 600 ? '\n…' : ''}
          </div>
        )}
      </div>
    );
  }

  if (step.toolName === 'list_directory') {
    const lines = step.toolOutput ? step.toolOutput.trim().split('\n') : [];
    const preview = lines.slice(0, 5);
    return (
      <div className="text-[13px]">
        <button type="button" onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-ws-ink/[0.04]">
          {isRunning ? <Loader2 className="size-3.5 animate-spin text-[var(--ws-a3a3a3)] shrink-0" /> : <FolderOpen className="size-3.5 text-[var(--ws-a3a3a3)] shrink-0" />}
          <span className={isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-cfcfcf)]'}>{isRunning ? 'Exploring' : 'Explored'}</span>
          <span className="truncate text-[var(--ws-8d8d8d)]">{fileName || filePath}</span>
          <ChevronRight className={`ml-auto size-3.5 shrink-0 text-[var(--ws-666666)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        {expanded && (
          <div className="ml-4 flex flex-col gap-0.5 py-0.5">
            {preview.map((line, i) => {
              const isDir = line.includes('[DIR]');
              const clean = line.replace(/^\[(DIR|FILE)\]\s*/, '').trim();
              return (
                <div key={i} className="flex items-center gap-1 text-[var(--ws-aaaaaa)]">
                  {isDir ? <Folder className="size-2 text-[var(--ws-dcb67a)] shrink-0" /> : <FileCode className="size-2 text-[var(--ws-519aba)] shrink-0" />}
                  <span>{clean}</span>
                </div>
              );
            })}
            {lines.length > 5 && <span className="text-[var(--ws-888888)]">+{lines.length - 5} more…</span>}
          </div>
        )}
      </div>
    );
  }

  if (step.toolName === 'run_command') {
    const statusColor = step.isError ? '#c74e39' : isFinished ? '#4ec9b0' : '#e2c08d';
    const statusLabel = waiting ? 'awaiting approval' : step.skipped ? 'skipped' : step.isError ? 'failed' : isFinished ? 'completed' : isRunning ? 'running' : 'stopped';
    return (
      <div className="text-[13px]">
        <button type="button" onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-ws-ink/[0.04]">
          {isRunning ? <Loader2 className="size-3.5 animate-spin text-[var(--ws-a3a3a3)] shrink-0" /> : <Terminal className="size-3.5 text-[var(--ws-a3a3a3)] shrink-0" />}
          <span className={isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-cfcfcf)]'}>{waiting ? 'Awaiting approval' : step.skipped ? 'Skipped' : isRunning ? 'Running' : step.isError ? 'Failed' : isFinished ? 'Ran' : 'Stopped'}</span>
          <span className="truncate font-mono text-[12px] text-[var(--ws-8d8d8d)]">{command}</span>
          <ChevronRight className={`ml-auto size-3.5 shrink-0 text-[var(--ws-666666)] transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        {expanded && (

        <div className="ml-3 mt-1 border border-[var(--ws-3a3a3a)] rounded overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-1.5 bg-[var(--ws-252526)] border-b border-[var(--ws-333333)]">
            <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: statusColor }} />
            <span className="text-[9px] capitalize" style={{ color: statusColor }}>{statusLabel}</span>
            <span className="text-[var(--ws-4ec9b0)] font-mono truncate flex-1 text-[9px]">$ {command}</span>
          </div>

          {(step.toolOutput || isRunning) && (
            <div className="bg-[var(--ws-0e0e0e)] h-[120px] overflow-y-auto p-2 whitespace-pre-wrap text-[11px] font-mono leading-relaxed" style={{ color: step.isError ? '#f48771' : '#b7ebc9' }}>
              {step.toolOutput || (isRunning ? <span className="vibeforge-wave-text">Executing...</span> : null)}
            </div>
          )}
        </div>
        )}
        {approvalButtons}
      </div>
    );
  }

  if (['memory_read', 'memory_list', 'memory_write'].includes(step.toolName || '')) {
    const label = step.toolName === 'memory_write' ? 'updated memory' : step.toolName === 'memory_read' ? 'read memory' : 'indexed memory';
    return (
      <div className="text-[9px] font-mono flex items-center gap-1.5 py-0.5">
        {isRunning ? <Loader2 className="size-2.5 animate-spin text-[var(--ws-007acc)] shrink-0" /> : <Brain className="size-2.5 text-[var(--ws-888888)] shrink-0" />}
        <span className={isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-aaaaaa)]'}>{label}</span>
        {filePath && <span className="text-[var(--ws-d4d4d4)] truncate max-w-[180px]">{filePath}</span>}
      </div>
    );
  }

  return (
    <div className="text-[9px] font-mono flex items-center gap-1.5 py-0.5">
      {isRunning ? <Loader2 className="size-2.5 animate-spin text-[var(--ws-007acc)] shrink-0" /> : <Cpu className="size-2.5 text-[var(--ws-888888)] shrink-0" />}
      <span className={isRunning ? 'vibeforge-wave-text' : 'text-[var(--ws-aaaaaa)]'}>{step.toolName}</span>
      {filePath && <span className="text-[var(--ws-d4d4d4)] truncate max-w-[180px]">{filePath}</span>}
    </div>
  );
}

const EXPLORE_TOOLS = new Set(['read_file', 'list_directory', 'memory_read', 'memory_list']);

function fileLabel(step: AgentStep) {
  const filePath = String(step.toolArgs?.path || step.toolArgs?.file || step.toolArgs?.command || '');
  return filePath.split(/[/\\]/).pop() || filePath || step.toolName || 'item';
}

function ExploredGroup({ steps }: { steps: AgentStep[] }) {
  const [open, setOpen] = useState(false);
  const running = steps.some((step) => !step.toolOutput);
  const reads = steps.filter((step) => step.toolName === 'read_file').map(fileLabel);
  const searches = steps.filter((step) => step.toolName === 'list_directory' || step.toolName === 'memory_list').length;
  const bits = [
    reads.slice(0, 2).join(', '),
    reads.length > 2 ? `+${reads.length - 2}` : '',
    searches > 0 ? `${searches} search${searches > 1 ? 'es' : ''}` : '',
  ].filter(Boolean);
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 py-1 text-[13px] text-[var(--ws-8d8d8d)] hover:text-[var(--ws-d4d4d4)]">
        {running ? <Loader2 className="size-3.5 animate-spin" /> : <ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />}
        <span>{running ? 'Exploring' : 'Explored'}</span>
        {bits.length > 0 && <span className="truncate text-[var(--ws-6e6e6e)]">{bits.join(' · ')}</span>}
      </button>
      {open && (
        <div className="mb-1 flex flex-col pl-5">
          {steps.map((step, idx) => (
            <span key={idx} className="truncate py-0.5 font-mono text-[12px] text-[var(--ws-9a9a9a)]">{fileLabel(step)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function PlanCard({ content, onBuild }: { content: string; onBuild?: () => void }) {
  const match = content.match(/```json\s*([\s\S]*?)```/);
  if (!match) return null;
  let data: { objective?: string; phases?: { name?: string; tasks?: { title?: string; estimate_hours?: number }[] }[]; estimated_effort?: string; risks?: string };
  try { data = JSON.parse(match[1]); } catch { return null; }
  if (!Array.isArray(data?.phases) || !data.phases.length) return null;
  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-amber-400/30 bg-amber-950/30">
      <div className="flex items-center justify-between gap-3 border-b border-ws-ink/10 px-3 py-2">
        <div>
          <p className="text-[13px] font-medium text-amber-700 dark:text-amber-200">Plan</p>
          {data.objective && <p className="text-[12px] text-[var(--ws-8a8a8a)]">{data.objective}</p>}
        </div>
        {onBuild && (
          <button type="button" onClick={onBuild} className="shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground">
            Build
          </button>
        )}
      </div>
      <div className="flex flex-col gap-3 px-3 py-3">
        {data.phases.map((phase, i) => (
          <div key={i}>
            <p className="text-[13px] text-[var(--ws-e8e8e8)]">{phase.name}</p>
            <div className="mt-1 flex flex-col">
              {(phase.tasks || []).map((task, j) => (
                <div key={j} className="flex items-center gap-2 py-0.5 text-[13px] text-[var(--ws-bdbdbd)]">
                  <span className="size-1.5 rounded-full bg-[var(--ws-6a6a6a)]" />
                  <span className="truncate">{task.title}</span>
                  {task.estimate_hours ? <span className="ml-auto text-[11px] text-[var(--ws-6a6a6a)]">{task.estimate_hours}h</span> : null}
                </div>
              ))}
            </div>
          </div>
        ))}
        {(data.estimated_effort || data.risks) && (
          <p className="text-[12px] text-[var(--ws-8a8a8a)]">
            {[data.estimated_effort, data.risks].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}

export const AiMessageBubble = memo(function AiMessageBubble({ role, content, steps, isLast, onBuildPlan, onEdit, workedLabel, mode, onOpenChange, attachments }: { role: string; attachments?: AiAttachmentMeta[]; mode?: AgentMode; onOpenChange?: (change: AgentFileChange) => void; content: string; steps?: AgentStep[]; model?: string; provider?: string; isLast?: boolean; onBuildPlan?: () => void; onEdit?: () => void; workedLabel?: string }) {
  const isUser = role === 'user';
  const isSystem = role === 'system';

  if (isUser) {
    return (
      <div className="relative rounded-xl border border-ws-ink/10 bg-[var(--ws-1a1a1a)] px-3.5 py-2.5 pr-8 text-[14px] leading-relaxed text-[var(--ws-f3f3f3)]">
        {attachments?.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5" data-message-attachments>
            {attachments.map((item) => item.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element -- a small data-URL thumbnail kept in the transcript
              <img key={item.id} src={item.thumbnail} alt={item.name} title={item.name} data-attachment-thumbnail={item.name} className="size-14 rounded-md border border-ws-ink/10 object-cover" />
            ) : (
              <span key={item.id} title={`${item.name} · ${item.mimeType}`} data-attachment-chip={item.name} className="flex h-7 max-w-[180px] items-center gap-1 rounded-md border border-ws-ink/10 px-2 text-[12px] text-[var(--ws-a8a8a8)]">
                <Paperclip className="size-3 shrink-0" /><span className="truncate">{item.name}</span>
              </span>
            ))}
          </div>
        ) : null}
        <p className="whitespace-pre-wrap break-words">{attachments?.length ? withoutAttachedNote(content) : content}</p>
        {onEdit && (
          <button type="button" title="Edit message" onClick={onEdit} className="absolute bottom-2 right-2 rounded p-0.5 text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10 hover:text-ws-ink">
            <CornerUpLeft className="size-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (isSystem) {
    return (
      <div className="flex justify-center">
        <div className="rounded-full px-3 py-1 text-[12px] text-[var(--ws-8a8a8a)]">
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 text-[14px] leading-relaxed text-[var(--ws-e8e8e8)]">
      {mode && <span className={`mb-2 inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${agentModes[mode].accent} ${agentModes[mode].text}`}>
        <span aria-hidden="true">{agentModes[mode].glyph}</span>{agentModes[mode].label}
      </span>}
      {steps && steps.length > 0 && (
        <div className="mb-3 flex flex-col gap-2">
          {(() => {
            const nodes: ReactNode[] = [];
            let explore: AgentStep[] = [];
            const flush = (key: string) => {
              if (!explore.length) return;
              nodes.push(<ExploredGroup key={key} steps={explore} />);
              explore = [];
            };
            steps.forEach((step, idx) => {
              if (step.type === 'thought') return;
              if (step.type === 'tool_call' && EXPLORE_TOOLS.has(step.toolName || '')) {
                explore.push(step);
                return;
              }
              flush(`explore-${idx}`);
              if (step.type === 'tool_call') nodes.push(<ToolCallStep key={`tool-${idx}`} step={step} active={isLast} onOpenChange={onOpenChange} />);
            });
            flush('explore-end');
            return nodes;
          })()}
        </div>
      )}

      {content && (() => {
        const cleanContent = proseOf(content)
          .replace(/```json\s*\{[\s\S]*?"phases"[\s\S]*?\}\s*```/g, '')
          .trim();
        return (
          <>
            <PlanCard content={content} onBuild={onBuildPlan} />
            {cleanContent ? (
              <div className="space-y-1">
                <div className="flex justify-end"><CopyMessageButton value={cleanContent} /></div>
                <div className="prose prose-sans dark:prose-invert prose-ide max-w-none text-[var(--ws-e8e8e8)] [&_code]:text-[var(--ws-e8c4a0)] [&_pre]:bg-[var(--ws-141414)] [&_pre]:border [&_pre]:border-ws-ink/10 [&_pre]:rounded-xl [&_h1]:text-[var(--ws-f3f3f3)] [&_h2]:text-[var(--ws-f3f3f3)] [&_h3]:text-[var(--ws-f3f3f3)] [&_blockquote]:border-ws-ink/15 [&_strong]:text-ws-ink [&_a]:text-[var(--ws-8ec8ff)] [&_p]:text-[var(--ws-e8e8e8)] [&_li]:text-[var(--ws-e8e8e8)] overflow-hidden break-words">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{cleanContent}</ReactMarkdown>
                </div>
              </div>
            ) : null}
          </>
        );
      })()}

      {isLast && !content && <p className="text-[13px] text-[var(--ws-8a8a8a)]">Thinking</p>}
      {workedLabel && <p className="mt-3 text-[13px] text-[var(--ws-8a8a8a)]">{workedLabel}</p>}
    </div>
  );
});
