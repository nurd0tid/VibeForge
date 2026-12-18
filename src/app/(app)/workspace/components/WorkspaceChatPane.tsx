'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Clock, Globe, MessageSquare, MoreHorizontal, PanelRightClose, Plus, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { ResizablePanel } from '@/components/ui/resizable';
import { AiMessageBubble } from './AiMessageBubble';
import { ActiveTodoStrip } from './ActiveTodoStrip';
import { InterruptedTaskBanner } from './InterruptedTaskBanner';
import { ControlRequestCard } from './ControlRequestCard';
import { createWorkedTimer } from '@/lib/workspace-worked-timer';
import type { AiMessage } from '@/stores/workspace.store';
import type { AgentMode } from './WorkspaceComposer';
import type { AgentFileChange } from '@/lib/agent-changes';

export function WorkspaceChatPane(props: {
  isEmptyChat: boolean;
  chatTitle: string;
  isAgentRunning: boolean;
  toggleTool: (key: 'explorer') => void;
  showEditor: boolean;
  openFiles: { path: string }[];
  setEditorOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  browserOpen: boolean;
  setBrowserOpen: (open: boolean) => void;
  setWorkTab: (tab: 'code' | 'browser') => void;
  workTab: 'code' | 'browser';
  terminalOpen: boolean;
  setTerminalOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  approvalMode: 'auto' | 'manual';
  setApprovalMode: (mode: 'auto' | 'manual') => void;
  isAutoCompactEnabled: boolean;
  setAutoCompactEnabled: (enabled: boolean) => void;
  clearAiMessages: () => void;
  projectName: string;
  composer: ReactNode;
  aiScrollContainerRef: RefObject<HTMLDivElement | null>;
  visibleMessages: AiMessage[];
  setAgentMode: (mode: AgentMode) => void;
  planDraft: string;
  handleSendAiMessage: (override?: string, modeOverride?: AgentMode) => void;
  agentStatusText: string;
  aiEndRef: RefObject<HTMLDivElement | null>;
  controlRequest: { title: string; reason: string; url: string } | null;
  setControlRequest: (value: { title: string; reason: string; url: string } | null) => void;
  setBrowserUrl: (url: string) => void;
  setBrowserDraft: (url: string) => void;
  aiMessages: AiMessage[];
  showInterruptedBanner: boolean;
  handleResumeTask: () => void;
  setShowInterruptedBanner: (open: boolean) => void;
  onClose: () => void;
  sessions: { id: string; title: string; createdAt: string }[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onCloseSession: (id: string) => void;
  onNewAgent: () => void;
  onRewind: (index: number, mode: 'keep' | 'revert') => void;
  onOpenChange: (change: AgentFileChange) => void;
}) {
  const {
    isEmptyChat, isAgentRunning, setBrowserOpen, setWorkTab, approvalMode, setApprovalMode,
    isAutoCompactEnabled, setAutoCompactEnabled, clearAiMessages, composer, aiScrollContainerRef,
    visibleMessages, setAgentMode, planDraft, handleSendAiMessage, aiEndRef, controlRequest,
    setControlRequest, setBrowserUrl, setBrowserDraft, aiMessages, showInterruptedBanner, handleResumeTask, setShowInterruptedBanner,
    onClose, sessions, activeSessionId, onSelectSession, onCloseSession, onNewAgent, onRewind, onOpenChange,
  } = props;
  const [rewindIndex, setRewindIndex] = useState<number | null>(null);
  const [skipRewindAsk, setSkipRewindAsk] = useState(false);
  const [dontAsk, setDontAsk] = useState(false);
  useEffect(() => {
    if (rewindIndex === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRewindIndex(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rewindIndex]);
  // Elapsed time of the last agent turn, measured where the run starts and stops and read through an external store.
  const [workedTimer] = useState(createWorkedTimer);
  const workedLabel = useSyncExternalStore(workedTimer.subscribe, workedTimer.getSnapshot, () => '');
  useEffect(() => { workedTimer.running(isAgentRunning); }, [isAgentRunning, workedTimer]);
  const tabStripRef = useRef<HTMLDivElement>(null);
  const agentTabs = [...sessions].reverse();
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip) return;
    const active = strip.querySelector<HTMLElement>('[data-active-agent="true"]');
    active?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeSessionId, agentTabs.length]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const query = historyQuery.trim().toLowerCase();
  const matched = sessions.filter((session) => !query || session.title.toLowerCase().includes(query));
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const startYesterday = startToday.getTime() - 86_400_000;
  const historyGroups = [
    { label: 'Today', items: [] as typeof matched },
    { label: 'Yesterday', items: [] as typeof matched },
    { label: 'Earlier', items: [] as typeof matched },
  ];
  for (const session of matched) {
    const t = new Date(session.createdAt).getTime();
    if (Number.isNaN(t) || t >= startToday.getTime()) historyGroups[0].items.push(session);
    else if (t >= startYesterday) historyGroups[1].items.push(session);
    else historyGroups[2].items.push(session);
  }
  return (
    <ResizablePanel id="agent-chat-pane-v2" defaultSize="36%" minSize="24%">
                      <div className="relative h-full min-w-0 w-full overflow-hidden bg-[var(--ws-1c1c1c)]">
                        <div className="absolute inset-0 flex flex-col">
                          <div className="flex h-9 shrink-0 border-b border-ws-ink/[0.06] bg-[var(--ws-181818)]">
                            <div
                              ref={tabStripRef}
                              className="flex min-w-0 flex-1 items-stretch overflow-x-auto scrollbar-none"
                              onWheel={(event) => {
                                if (event.deltaY === 0) return;
                                event.currentTarget.scrollLeft += event.deltaY;
                              }}
                            >
                              {!activeSessionId && (
                                <button
                                  type="button"
                                  data-active-agent="true"
                                  aria-current="true"
                                  className="flex shrink-0 items-center gap-1.5 border-r border-ws-ink/[0.06] bg-[var(--ws-1c1c1c)] px-3 text-[13px] text-[var(--ws-f3f3f3)]"
                                >
                                  <MessageSquare className="size-3.5" />
                                  New Agent
                                </button>
                              )}
                              {agentTabs.map((session) => {
                                const active = session.id === activeSessionId;
                                return (
                                  <div
                                    key={session.id}
                                    data-active-agent={active}
                                    className={`group flex w-[168px] shrink-0 items-center gap-1 border-r border-ws-ink/[0.06] px-2 text-[13px] ${active ? 'bg-[var(--ws-1c1c1c)] text-[var(--ws-f3f3f3)]' : 'text-[var(--ws-8d8d8d)] hover:text-[var(--ws-d0d0d0)]'}`}
                                  >
                                    <button type="button" aria-current={active ? 'true' : undefined} onClick={() => onSelectSession(session.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                                      {active && isAgentRunning && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--ws-4c8dff)]" />}
                                      <span className="truncate">{session.title || 'New Agent'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      title="Close agent"
                                      onClick={() => onCloseSession(session.id)}
                                      className={`rounded p-0.5 text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10 hover:text-ws-ink ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                                    >
                                      <X className="size-3" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                            <div className="flex shrink-0 items-center border-l border-ws-ink/[0.06] pr-0.5">
                              <button type="button" title="New agent" onClick={onNewAgent} className="flex size-7 items-center justify-center rounded-md text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink">
                                <Plus className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Agent history"
                                aria-expanded={historyOpen}
                                onClick={() => setHistoryOpen((open) => !open)}
                                className={`flex size-7 items-center justify-center rounded-md hover:bg-ws-ink/[0.06] hover:text-ws-ink ${historyOpen ? 'text-ws-ink' : 'text-[var(--ws-9a9a9a)]'}`}
                              >
                                <Clock className="size-3.5" />
                              </button>
                              <Popover>
                                <PopoverTrigger
                                  render={
                                    <button title="Agent menu" className="flex size-7 items-center justify-center rounded-md text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink">
                                      <MoreHorizontal className="size-3.5" />
                                    </button>
                                  }
                                />
                                <PopoverContent side="bottom" align="end" className="w-64 border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-3">
                                  <div className="flex flex-col gap-3">
                                    <div className="flex items-center justify-between gap-3">
                                      <div>
                                        <p className="text-[13px] text-[var(--ws-f0f0f0)]">Auto</p>
                                        <p className="text-[11px] text-[var(--ws-8a8a8a)]">Run edits and commands without asking</p>
                                      </div>
                                      <Switch aria-label="Auto" disabled={isAgentRunning} checked={approvalMode === 'auto'} onCheckedChange={(checked) => setApprovalMode(checked ? 'auto' : 'manual')} />
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <div>
                                        <p className="text-[13px] text-[var(--ws-f0f0f0)]">Auto compact</p>
                                        <p className="text-[11px] text-[var(--ws-8a8a8a)]">Compress context near the limit</p>
                                      </div>
                                      <Switch aria-label="Auto compact" checked={isAutoCompactEnabled} onCheckedChange={setAutoCompactEnabled} />
                                    </div>
                                    <button type="button" onClick={() => { setBrowserOpen(true); setWorkTab('browser'); }} className="flex items-center gap-2 text-left text-[12px] text-[var(--ws-d0d0d0)] hover:text-ws-ink">
                                      <Globe className="size-3.5" /> Open browser
                                    </button>
                                    <button onClick={clearAiMessages} className="text-left text-[12px] text-[var(--ws-b0b0b0)] hover:text-ws-ink">Clear conversation</button>
                                    <Link href="/settings" className="text-left text-[12px] text-[var(--ws-d0d0d0)] hover:text-ws-ink">NocoDB, MCP, and app settings</Link>
                                  </div>
                                </PopoverContent>
                              </Popover>
                              <button
                                title="Hide agents"
                                onClick={onClose}
                                className="flex size-7 items-center justify-center rounded-md text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink"
                              >
                                <PanelRightClose className="size-3.5" />
                              </button>
                            </div>
                          </div>
                          {historyOpen && (
                            <>
                              <div aria-hidden className="fixed inset-0 z-20" onClick={() => setHistoryOpen(false)} />
                              <div role="dialog" aria-label="Agent history" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setHistoryOpen(false); } }} className="absolute right-2 top-10 z-30 w-72 overflow-hidden rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] shadow-2xl">
                                <div className="border-b border-ws-ink/[0.06] px-2 py-1.5">
                                  <input
                                    autoFocus
                                    value={historyQuery}
                                    onChange={(event) => setHistoryQuery(event.target.value)}
                                    aria-label="Search agents"
                                    placeholder="Search agents"
                                    className="w-full bg-transparent px-1 py-1 text-[13px] text-[var(--ws-e8e8e8)] outline-none placeholder:text-[var(--ws-6a6a6a)]"
                                  />
                                </div>
                                <div className="max-h-72 overflow-y-auto py-1">
                                  {matched.length === 0 && <p className="px-3 py-3 text-[13px] text-[var(--ws-8a8a8a)]">No agents yet.</p>}
                                  {historyGroups.filter((group) => group.items.length > 0).map((group) => (
                                    <div key={group.label}>
                                      <p className="px-3 pb-1 pt-2 text-[11px] text-[var(--ws-6d6d6d)]">{group.label}</p>
                                      {group.items.map((session) => (
                                        <button
                                          key={session.id}
                                          type="button"
                                          onClick={() => { onSelectSession(session.id); setHistoryOpen(false); }}
                                          className={`block w-full truncate px-3 py-1.5 text-left text-[13px] hover:bg-ws-ink/[0.06] ${session.id === activeSessionId ? 'text-ws-ink' : 'text-[var(--ws-d0d0d0)]'}`}
                                        >
                                          {session.title || 'New Agent'}
                                        </button>
                                      ))}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </>
                          )}

                          {isEmptyChat ? (
                            <div className="min-h-0 flex-1 overflow-visible px-3 pt-3">
                              {composer}
                            </div>
                          ) : (
                            <>
                              <div ref={aiScrollContainerRef} className="min-h-0 flex-1 overflow-y-auto">
                                <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-5 py-4">
                                  {visibleMessages.map((msg, i) => {
                                    const lastAssistant = i === visibleMessages.length - 1 && msg.role === 'assistant';
                                    return (
                                    <AiMessageBubble
                                      key={msg.id || `${activeSessionId}-${i}`}
                                      role={msg.role}
                                      content={msg.content}
                                      attachments={msg.attachments}
                                      steps={msg.steps}
                                      mode={msg.mode}
                                      onOpenChange={onOpenChange}
                                      model={msg.model}
                                      provider={msg.provider}
                                      isLast={lastAssistant && isAgentRunning}
                                      workedLabel={lastAssistant && !isAgentRunning ? workedLabel : undefined}
                                      onEdit={msg.role === 'user' ? () => {
                                        const later = i < visibleMessages.length - 1;
                                        if (!later || skipRewindAsk) {
                                          onRewind(i, 'keep');
                                          return;
                                        }
                                        setDontAsk(false);
                                        setRewindIndex(i);
                                      } : undefined}
                                      onBuildPlan={msg.role === 'assistant' && i === visibleMessages.length - 1 && !isAgentRunning && !planDraft ? () => {
                                        setAgentMode('agent');
                                        const body = planDraft.trim() || msg.content;
                                        void handleSendAiMessage(`Implement this plan. Edit the project files to match it, and leave correct code alone.\n\n${body}`, 'agent');
                                      } : undefined}
                                    />
                                    );
                                  })}
                                  <ActiveTodoStrip />
                                  {isAgentRunning && <p className="text-[13px] text-[var(--ws-8a8a8a)]">Thinking</p>}
                                  <div ref={aiEndRef} />
                                </div>
                              </div>
                              <div className="mx-auto w-full max-w-[760px] shrink-0 px-5 pb-4">
                                {controlRequest && (
                                  <ControlRequestCard
                                    title={controlRequest.title}
                                    reason={controlRequest.reason}
                                    onSkip={() => setControlRequest(null)}
                                    onRun={() => {
                                      if (controlRequest.url) {
                                        setBrowserUrl(controlRequest.url);
                                        setBrowserDraft(controlRequest.url);
                                      }
                                      setBrowserOpen(true);
                                      setWorkTab('browser');
                                      setControlRequest(null);
                                    }}
                                  />
                                )}
                                {showInterruptedBanner && !isAgentRunning && (() => {
                                  const userMsgs = aiMessages.filter((m) => m.role === 'user');
                                  const lastUserMsg = userMsgs[userMsgs.length - 1]?.content || '';
                                  if (!lastUserMsg) return null;
                                  return (
                                    <InterruptedTaskBanner
                                      lastMessage={lastUserMsg}
                                      onResume={handleResumeTask}
                                      onDismiss={() => setShowInterruptedBanner(false)}
                                    />
                                  );
                                })()}
                                {composer}
                              </div>
                            </>
                          )}
                        </div>
                        {rewindIndex !== null && createPortal(
                          <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="rewind-dialog-title"
                            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 px-4"
                            onMouseDown={() => setRewindIndex(null)}
                          >
                            <div className="w-[min(440px,100%)] rounded-xl border border-ws-ink/10 bg-[var(--ws-2a2a2a)] p-4 text-[var(--ws-e8e8e8)] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
                              <p id="rewind-dialog-title" className="text-[14px] font-medium">Revert files to this message?</p>
                              <p className="mt-2 text-[13px] leading-5 text-[var(--ws-bdbdbd)]">Later messages in this chat will be removed. File changes after this message can be reverted so they match, or kept as they are.</p>
                              <label className="mt-3 flex items-center gap-2 text-[13px] text-[var(--ws-d0d0d0)]">
                                <input type="checkbox" checked={dontAsk} onChange={(event) => setDontAsk(event.target.checked)} />
                                Don&apos;t ask again
                              </label>
                              <div className="mt-4 flex items-center justify-end gap-2">
                                <button type="button" onClick={() => setRewindIndex(null)} className="rounded-md px-3 py-1.5 text-[13px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10">Cancel</button>
                                <button type="button" onClick={() => { if (dontAsk) setSkipRewindAsk(true); onRewind(rewindIndex, 'keep'); setRewindIndex(null); }} className="rounded-md border border-ws-ink/15 px-3 py-1.5 text-[13px] hover:bg-ws-ink/10">Keep Files</button>
                                <button type="button" onClick={() => { if (dontAsk) setSkipRewindAsk(true); onRewind(rewindIndex, 'revert'); setRewindIndex(null); }} className="rounded-md bg-[var(--ws-3b6cff)] px-3 py-1.5 text-[13px] font-medium text-white">Revert Files</button>
                              </div>
                            </div>
                          </div>,
                          document.body,
                        )}
                      </div>
                    </ResizablePanel>
  );
}
