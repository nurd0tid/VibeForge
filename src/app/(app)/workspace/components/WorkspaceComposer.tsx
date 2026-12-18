'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ArrowUp, Camera, CheckCircle2, ChevronDown, ChevronRight, FileCode, ListChecks, MoreHorizontal, Square, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { useToolbarCollapse } from '@/components/ui/toolbar-collapse';
import { ContextUsageBar } from './ContextUsageBar';
import { AI_SKILLS, COMMAND_ITEMS } from '../agent/menus';
import { flattenTree, flattenTreePaths } from './FileTreeNode';
import type { FileNode } from './FileTreeNode';
import type { AgentStep, ChatSession } from '@/stores/workspace.store';
import { getField } from '@/lib/nocodb-fields';
import type { Provider } from '@/types';

import { agentModes, type AgentMode } from '../agent/modes';
import { useWorkspaceAttachmentDraft } from '@/features/agent/attachments-client';
import { AttachmentButtons, AttachmentList, attachmentInputHandlers } from '@/features/agent/AttachmentTray';
import { CapabilityBadges, ReasoningPicker } from '@/features/agent/ModelCapabilities';
import { attachmentGate, useModelCapabilities, useModelSettings } from '@/features/agent/model-settings';
import { hasKind } from '@/lib/ai/attachments';
export type { AgentMode } from '../agent/modes';

const menuFlip = { side: 'flip', align: 'shift', fallbackAxisSide: 'none' } as const;

function menuRoom(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  let top = 8;
  let bottom = window.innerHeight - 8;
  let parent = node.parentElement;
  while (parent && parent !== document.body) {
    const style = getComputedStyle(parent);
    if (/(auto|hidden|scroll|clip)/.test(style.overflowY)) {
      const bounds = parent.getBoundingClientRect();
      top = Math.max(top, bounds.top + 8);
      bottom = Math.min(bottom, bounds.bottom - 8);
    }
    parent = parent.parentElement;
  }
  const above = rect.top - top;
  const below = bottom - rect.bottom;
  const openDown = below >= above;
  return {
    openDown,
    left: rect.left,
    width: rect.width,
    maxHeight: Math.min(360, Math.max(0, openDown ? below : above)),
    top: openDown ? rect.bottom + 8 : undefined,
    bottom: openDown ? undefined : window.innerHeight - rect.top + 8,
  };
}

function ComposerMenu({ anchor, children }: { anchor: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const [frame, setFrame] = useState<ReturnType<typeof menuRoom> | null>(null);
  useEffect(() => {
    const place = () => {
      const node = anchor.current;
      if (node) setFrame(menuRoom(node));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);
  if (!frame || typeof document === 'undefined') return null;
  return createPortal(
    <div
      style={{ position: 'fixed', zIndex: 200, left: frame.left, width: frame.width, maxHeight: frame.maxHeight, top: frame.top, bottom: frame.bottom }}
      className="flex flex-col overflow-hidden overflow-y-auto rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] shadow-2xl"
    >
      {children}
    </div>,
    document.body,
  );
}

export function WorkspaceComposer(props: {
  commandMenuOpen: boolean;
  setCommandMenuOpen: (open: boolean) => void;
  aiInput: string;
  setAiInput: (value: string | ((value: string) => string)) => void;
  startNewAgent: () => void;
  setSessionsMenuOpen: (open: boolean) => void;
  clearAiMessages: () => void;
  aiTextareaRef: RefObject<HTMLTextAreaElement | null>;
  sessionsMenuOpen: boolean;
  chatSessions: ChatSession[];
  loadChatSession: (id: string) => void;
  skillMenuOpen: boolean;
  setSkillMenuOpen: (open: boolean) => void;
  skillQuery: string;
  setSkillQuery: (value: string) => void;
  fileTree: FileNode[];
  fileSearchOpen: boolean;
  setFileSearchOpen: (open: boolean) => void;
  fileSearchQuery: string;
  setFileSearchQuery: (value: string) => void;
  isAgentRunning: boolean;
  agentStatusText: string;
  planDraft: string;
  setPlanDraft: (value: string) => void;
  setAgentMode: (mode: AgentMode) => void;
  handleSendAiMessage: (override?: string, modeOverride?: AgentMode) => void;
  showActivity: boolean;
  terminalSteps: AgentStep[];
  setActivityTermOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  activityTermOpen: boolean;
  changedFiles: string[];
  setActivityFilesOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  activityFilesOpen: boolean;
  stopAgent: () => void;
  openReview: (path?: string) => void;
  undoAll: () => void;
  keepAll: () => void;
  isRestoringChanges: boolean;
  interruptWithFollowUp: (text: string) => void;
  agentMode: AgentMode;
  approvalMode: 'auto' | 'manual';
  setApprovalMode: (mode: 'auto' | 'manual') => void;
  showAgentTerminal: () => void;
  isEmptyChat: boolean;
  modeMenuOpen: boolean;
  setModeMenuOpen: (open: boolean) => void;
  modelPopoverOpen: boolean;
  setModelPopoverOpen: (open: boolean) => void;
  modelLabel: string;
  providers: Provider[];
  activeProviders: Provider[];
  effectiveProviderId: string;
  activeModels: { id: string; name?: string }[];
  effectiveModelId: string;
  setSelectedProviderId: (id: string) => void;
  setSelectedModelId: (id: string) => void;
  contextUsedTokens: number;
  contextLimit: number;
}) {
  const {
    commandMenuOpen, setCommandMenuOpen, aiInput, setAiInput, startNewAgent, setSessionsMenuOpen, clearAiMessages, aiTextareaRef, sessionsMenuOpen, chatSessions, loadChatSession, skillMenuOpen, setSkillMenuOpen, skillQuery, setSkillQuery, fileTree, fileSearchOpen, setFileSearchOpen, fileSearchQuery, setFileSearchQuery, isAgentRunning, agentStatusText, planDraft, setPlanDraft, setAgentMode, handleSendAiMessage, showActivity, terminalSteps, setActivityTermOpen, activityTermOpen, changedFiles, setActivityFilesOpen, activityFilesOpen, stopAgent, openReview, undoAll, keepAll, isRestoringChanges, interruptWithFollowUp, agentMode, approvalMode, setApprovalMode, showAgentTerminal, isEmptyChat, modeMenuOpen, setModeMenuOpen, modelPopoverOpen, setModelPopoverOpen, modelLabel, providers, activeProviders, effectiveProviderId, activeModels, effectiveModelId, setSelectedProviderId, setSelectedModelId, contextUsedTokens, contextLimit,
  } = props;
  const [accessOpen, setAccessOpen] = useState(false);
  const draft = useWorkspaceAttachmentDraft();
  const capabilities = useModelCapabilities(effectiveProviderId || undefined, effectiveModelId || undefined);
  const setMediaConsent = useModelSettings((state) => state.setMediaConsent);
  const gate = attachmentGate((!effectiveModelId || capabilities.view?.model === effectiveModelId) ? capabilities.view : undefined, { image: hasKind(draft.attachments, 'image'), document: hasKind(draft.attachments, 'document') });
  const readOnly = agentMode === 'ask' || agentMode === 'plan';
  const [overflowOpen, setOverflowOpen] = useState(false);
  // Collapse order when the pane is narrow: the least needed first. Mode, model, attach and send always stay.
  const { rowRef: toolbarRef, isHidden, hasOverflow } = useToolbarCollapse(
    [...(effectiveProviderId ? ['reasoning'] : []), 'mention', 'screenshot', ...(effectiveProviderId ? ['capabilities'] : []), 'approval', 'modeLabel'],
    { estimates: { reasoning: 104, capabilities: 64, mention: 28, screenshot: 28, approval: 72, modeLabel: 44 }, nested: ['modeLabel'] },
  );
  const addContext = () => {
    setAiInput((v) => `${v}${v.length && !v.endsWith(' ') ? ' ' : ''}@`);
    setSkillMenuOpen(true);
    setSkillQuery('');
    aiTextareaRef.current?.focus();
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuSide, setMenuSide] = useState<'top' | 'bottom'>(isEmptyChat ? 'bottom' : 'top');
  useEffect(() => {
    const place = () => {
      const node = rootRef.current;
      if (!node) return;
      setMenuSide(menuRoom(node).openDown ? 'bottom' : 'top');
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [isEmptyChat]);

  return (
<div ref={rootRef} className="relative">
      {commandMenuOpen && (
        <ComposerMenu anchor={rootRef}>
          {COMMAND_ITEMS.filter((c) =>
            aiInput.match(/^\/([\w-]*)$/) ? c.id.startsWith(aiInput.match(/^\/([\w-]*)$/)![1]) : true
          ).map((c) => (
            <button
              key={c.id}
              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-ws-ink/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                if (c.id === 'new') startNewAgent();
                else if (c.id === 'sessions') setSessionsMenuOpen(true);
                else if (c.id === 'clear') clearAiMessages();
                if (c.id !== 'new') setAiInput('');
                setCommandMenuOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <span className="font-mono text-[13px] text-[var(--ws-e8e8e8)]">{c.label}</span>
              <span className="text-[12px] text-[var(--ws-8a8a8a)]">{c.description}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {sessionsMenuOpen && (
        <ComposerMenu anchor={rootRef}>
          <div className="sticky top-0 flex items-center justify-between border-b border-ws-ink/10 bg-[var(--ws-1c1c1c)] px-3 py-2">
            <span className="text-[11px] uppercase tracking-wider text-[var(--ws-8a8a8a)]">Agents</span>
            <button onClick={() => setSessionsMenuOpen(false)} className="text-[var(--ws-8a8a8a)] hover:text-ws-ink"><X className="size-3" /></button>
          </div>
          {chatSessions.length === 0 ? (
            <div className="p-4 text-center text-[13px] text-[var(--ws-8a8a8a)]">No agents yet</div>
          ) : chatSessions.map((session) => (
            <button
              key={session.id}
              className="px-3 py-2 text-left hover:bg-ws-ink/[0.06]"
              onClick={() => { loadChatSession(session.id); setSessionsMenuOpen(false); }}
            >
              <span className="block truncate text-[13px] text-[var(--ws-e8e8e8)]">{session.title}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {skillMenuOpen && (
        <ComposerMenu anchor={rootRef}>
          <div className="sticky top-0 bg-[var(--ws-161616)] px-3 py-1.5 text-[11px] uppercase tracking-wider text-[var(--ws-8a8a8a)]">Skills</div>
          {AI_SKILLS.filter((s) => skillQuery ? s.id.toLowerCase().includes(skillQuery.toLowerCase()) : true).map((s) => (
            <button
              key={s.id}
              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-ws-ink/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/@[\w./\\-]*$/, `@${s.id} `));
                setSkillMenuOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <span className="shrink-0 whitespace-nowrap font-mono text-[13px] text-[var(--ws-e8e8e8)]">{s.label}</span>
              <span className="min-w-0 flex-1 text-[12px] text-[var(--ws-8a8a8a)]">{s.description}</span>
            </button>
          ))}
          <div className="sticky top-0 border-t border-ws-ink/10 bg-[var(--ws-161616)] px-3 py-1.5 text-[11px] uppercase tracking-wider text-[var(--ws-8a8a8a)]">Files</div>
          {flattenTreePaths(fileTree).filter((f) => skillQuery ? f.toLowerCase().includes(skillQuery.toLowerCase()) : true).slice(0, 20).map((f) => (
            <button
              key={f}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-ws-ink/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/@[\w./\\-]*$/, `@${f} `));
                setSkillMenuOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <FileCode className="size-3.5 shrink-0 text-[var(--ws-8a8a8a)]" />
              <span className="truncate font-mono text-[12px] text-[var(--ws-d0d0d0)]">{f}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {fileSearchOpen && (
        <ComposerMenu anchor={rootRef}>
          {flattenTree(fileTree).filter((f) => fileSearchQuery ? f.name.toLowerCase().includes(fileSearchQuery.toLowerCase()) : true).slice(0, 10).map((f) => (
            <button
              key={f.path}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-ws-ink/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/#[\w./\\-]*$/, `#${f.path} `));
                setFileSearchOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <FileCode className="size-3.5 shrink-0 text-[var(--ws-8a8a8a)]" />
              <span className="truncate text-[13px]">{f.name}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      <div className={`rounded-xl border bg-[var(--ws-1e1e1e)] ${agentModes[agentMode].border}`} data-workspace-composer {...attachmentInputHandlers(draft)}>
        <AttachmentList draft={draft} gate={{ ...gate, onConsent: () => setMediaConsent(effectiveProviderId, true) }} />
        {isAgentRunning && (
          <div className="px-4 pt-3 text-[13px]">
            <span className={agentModes[agentMode].text}>{agentStatusText || 'Thinking'}</span>
          </div>
        )}
        {planDraft && (
          <div className="m-2 rounded-xl border border-amber-300/35 bg-amber-500/10 dark:bg-amber-950/30 px-3 py-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-700 dark:text-amber-200"><ListChecks className="size-4" />Plan draft</span>
              <button
                type="button"
                onClick={() => {
                  setAgentMode('agent');
                  setPlanDraft('');
                  void handleSendAiMessage(`Implement this plan. Edit the project files to match it, and leave correct code alone.\n\n${planDraft}`, 'agent');
                }}
                disabled={isAgentRunning}
                className="rounded-md bg-amber-300 px-2.5 py-1 text-[12px] font-semibold text-neutral-950 disabled:opacity-50"
              >
                Build
              </button>
            </div>
            <textarea
              aria-label="Plan draft"
              value={planDraft}
              onChange={(event) => setPlanDraft(event.target.value)}
              className="max-h-48 w-full resize-y rounded border border-amber-300/10 bg-background/60 dark:bg-black/20 p-2 font-mono text-[12px] leading-5 text-amber-700 dark:text-amber-50 outline-none"
              rows={5}
            />
          </div>
        )}
        {showActivity && (terminalSteps.length > 0 || changedFiles.length > 0) && (
          <div className="border-b border-ws-ink/10 text-[13px]">
            {terminalSteps.length > 0 && (
              <div>
                <button type="button" onClick={() => setActivityTermOpen((open) => !open)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--ws-d0d0d0)] hover:bg-ws-ink/[0.04]">
                  <ChevronRight className={`size-3.5 transition-transform ${activityTermOpen ? 'rotate-90' : ''}`} />
                  {terminalSteps.length} background terminal{terminalSteps.length === 1 ? '' : 's'}
                </button>
                {activityTermOpen && <button type="button" onClick={showAgentTerminal} className="ml-7 rounded px-2 py-1 text-xs text-amber-700 dark:text-amber-200 hover:bg-ws-ink/10">Open Agent terminal</button>}
                {activityTermOpen && terminalSteps.map((step, index) => (
                  <p key={`${step.toolId || index}`} className="truncate px-8 pb-1 font-mono text-[12px] text-[var(--ws-9a9a9a)]">{String(step.toolArgs?.command || 'command')}</p>
                ))}
              </div>
            )}
            {changedFiles.length > 0 && (
              <div className="flex items-center gap-2 px-3 py-2">
                <button type="button" onClick={() => setActivityFilesOpen((open) => !open)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--ws-d0d0d0)] hover:text-ws-ink">
                  <ChevronRight className={`size-3.5 transition-transform ${activityFilesOpen ? 'rotate-90' : ''}`} />
                  {changedFiles.length} File{changedFiles.length === 1 ? '' : 's'}
                </button>
                {isAgentRunning ? (
                  <button type="button" onClick={stopAgent} className="rounded-md px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10">Stop</button>
                ) : (
                  <>
                    <button type="button" disabled={isRestoringChanges} onClick={undoAll} className="rounded-md px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10 disabled:opacity-50">Undo All</button>
                    <button type="button" disabled={isRestoringChanges} onClick={keepAll} className="rounded-md px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10 disabled:opacity-50">Keep All</button>
                  </>
                )}
                <button type="button" onClick={() => openReview()} className="rounded-md bg-[var(--ws-3a3a3a)] px-2.5 py-1 text-[12px] text-ws-ink hover:bg-[var(--ws-4a4a4a)]">Review</button>
              </div>
            )}
            {activityFilesOpen && changedFiles.map((file) => (
              <button key={file} type="button" title={file} onClick={() => openReview(file)} className="block w-full truncate px-8 pb-1 text-left font-mono text-[12px] text-[var(--ws-9a9a9a)] hover:text-ws-ink">{file.split(/[/\\]/).pop()}</button>
            ))}
          </div>
        )}
        <textarea
          ref={aiTextareaRef}
          value={aiInput}
          onChange={(e) => {
            const value = e.target.value;
            setAiInput(value);
            const beforeCursor = value.slice(0, e.target.selectionStart);
            const slashMatch = value.match(/^\/([\w-]*)$/);
            const lastAtMatch = beforeCursor.match(/@([\w./\\-]*)$/);
            const lastHashMatch = beforeCursor.match(/#([\w./\\-]*)$/);
            if (slashMatch) {
              setCommandMenuOpen(true);
              setSkillMenuOpen(false);
              setFileSearchOpen(false);
              setSessionsMenuOpen(false);
            } else if (lastAtMatch) {
              setSkillMenuOpen(true);
              setSkillQuery(lastAtMatch[1]);
              setFileSearchOpen(false);
              setCommandMenuOpen(false);
              setSessionsMenuOpen(false);
            } else if (lastHashMatch) {
              setFileSearchOpen(true);
              setFileSearchQuery(lastHashMatch[1]);
              setSkillMenuOpen(false);
              setCommandMenuOpen(false);
              setSessionsMenuOpen(false);
            } else {
              setSkillMenuOpen(false);
              setFileSearchOpen(false);
              setCommandMenuOpen(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setSkillMenuOpen(false);
              setFileSearchOpen(false);
              setCommandMenuOpen(false);
              setSessionsMenuOpen(false);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (isAgentRunning) {
                const text = aiInput.trim();
                if (!text) return;
                interruptWithFollowUp(text);
                return;
              }
              handleSendAiMessage();
            }
          }}
          placeholder={isAgentRunning ? 'Add a follow-up' : agentMode === 'plan' ? 'Describe the plan' : agentMode === 'debug' ? 'Describe the bug' : agentMode === 'ask' ? 'Ask about this project' : 'What should the agent change?'}
          rows={1}
          className="w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-5 text-[var(--ws-f2f2f2)] outline-none placeholder:text-[var(--ws-6e6e6e)]"
          style={{ height: `${Math.min(140, Math.max(44, aiInput.split('\n').length * 20 + 28))}px` }}
        />
        <div ref={toolbarRef} data-composer-toolbar className="flex w-full min-w-0 items-center gap-1 px-1.5 pb-1.5">
          <Popover open={modeMenuOpen} onOpenChange={setModeMenuOpen}>
            <PopoverTrigger
              render={
                <button type="button" disabled={isAgentRunning} aria-label={`Agent mode: ${agentModes[agentMode].label}`} title={`Agent mode: ${agentModes[agentMode].label}`} className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[13px] ${agentModes[agentMode].accent} ${agentModes[agentMode].text}`}>
                  <span aria-hidden="true">{agentModes[agentMode].glyph}</span>
                  {!isHidden('modeLabel') && <span data-toolbar-item="modeLabel" data-toolbar-extra="4">{agentModes[agentMode].label}</span>}
                  <ChevronDown className="size-3 shrink-0 opacity-70" />
                </button>
              }
            />
            <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-40 border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-1 text-[var(--ws-e8e8e8)] shadow-2xl">
              {(Object.keys(agentModes) as AgentMode[]).map((id) => {
                const mode = agentModes[id];
                return (
                <button
                  key={id}
                  type="button"
                  title={mode.hint}
                  onClick={() => { setAgentMode(id); setModeMenuOpen(false); }}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ws-ink/[0.06] ${agentMode === id ? 'bg-ws-ink/[0.05]' : ''}`}
                >
                  <span className={`w-4 text-[13px] ${mode.text}`}>{mode.glyph}</span>
                  <span className={`flex-1 text-[13px] ${mode.text}`}>{mode.label}</span>
                  {agentMode === id && <CheckCircle2 className="size-3.5 shrink-0 text-[var(--ws-d0d0d0)]" />}
                </button>
                );
              })}
            </PopoverContent>
          </Popover>
          {isHidden('approval') ? null : readOnly ? (
            <span data-toolbar-item="approval" className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md bg-[var(--ws-2a2a2a)] px-2 text-[13px] text-[var(--ws-c8c8c8)]">Read only</span>
          ) : (
            <Popover open={accessOpen} onOpenChange={setAccessOpen}>
              <PopoverTrigger
                render={
                  <button type="button" data-toolbar-item="approval" disabled={isAgentRunning} aria-label={`Approval: ${approvalMode === 'auto' ? 'Auto' : 'Approve'}`} className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[var(--ws-2a2a2a)] px-2 text-[13px] text-[var(--ws-c8c8c8)] hover:bg-[var(--ws-333333)]">
                    {approvalMode === 'auto' ? 'Auto' : 'Approve'}
                    <ChevronDown className="size-3 opacity-70" />
                  </button>
                }
              />
              <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-36 border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-1 text-[var(--ws-e8e8e8)] shadow-2xl">
                <button type="button" onClick={() => { setApprovalMode('auto'); setAccessOpen(false); }} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-ws-ink/[0.06]">Auto</button>
                <button type="button" onClick={() => { setApprovalMode('manual'); setAccessOpen(false); }} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-ws-ink/[0.06]">Approve</button>
              </PopoverContent>
            </Popover>
          )}
          <Popover open={modelPopoverOpen} onOpenChange={setModelPopoverOpen}>
            <PopoverTrigger
              render={
                <button type="button" data-toolbar-min="72" title={modelLabel} aria-label={`Model: ${modelLabel}`} className="inline-flex h-7 min-w-0 max-w-[7.5rem] shrink items-center gap-1 rounded-md px-1.5 text-[13px] text-[var(--ws-bdbdbd)] hover:bg-ws-ink/[0.06]">
                  <span className="truncate">{modelLabel}</span>
                  <ChevronDown className="size-3 shrink-0 opacity-70" />
                </button>
              }
            />
            <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-56 border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-1 text-[var(--ws-e8e8e8)] shadow-2xl">
              {providers.length === 0 ? (
                <div className="p-2">
                  <p className="text-[13px] text-[var(--ws-f2f2f2)]">Connect a model</p>
                  <Link href="/providers" className="mt-2 inline-flex text-[12px] text-[var(--ws-d0d0d0)] underline">Open providers</Link>
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto">
                  {(activeProviders.length > 0 ? activeProviders : providers).map((p) => {
                    const pName = getField(p as unknown as Record<string, unknown>, 'name', 'Name') || 'Provider';
                    const pDefaultModel = getField(p as unknown as Record<string, unknown>, 'default_model', 'Default Model');
                    const pModels: { id: string; name?: string }[] =
                      p.Id?.toString() === effectiveProviderId && activeModels.length > 0
                        ? activeModels
                        : pDefaultModel
                        ? [{ id: pDefaultModel, name: pDefaultModel }]
                        : [];
                    return (
                      <div key={p.Id}>
                        <p className="px-2 py-1 text-[11px] text-[var(--ws-8a8a8a)]">{pName}</p>
                        {pModels.map((m) => {
                          const isSelected = effectiveProviderId === p.Id?.toString() && effectiveModelId === m.id;
                          return (
                            <button
                              key={`${p.Id}-${m.id || 'default'}`}
                              type="button"
                              onClick={() => {
                                setSelectedProviderId(p.Id?.toString() || '');
                                if (m.id) setSelectedModelId(m.id);
                                setModelPopoverOpen(false);
                              }}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-ws-ink/[0.06]"
                            >
                              <span className="min-w-0 flex-1 truncate">{m.name || m.id}</span>
                              {isSelected && <CheckCircle2 className="size-3.5 shrink-0 text-[var(--ws-d0d0d0)]" />}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </PopoverContent>
          </Popover>
          {effectiveProviderId && !isHidden('capabilities') && (
            <span data-toolbar-item="capabilities" className="inline-flex shrink-0"><CapabilityBadges providerId={effectiveProviderId} model={effectiveModelId} /></span>
          )}
          <span aria-hidden="true" data-toolbar-min="0" className="min-w-0 flex-1" />
          {effectiveProviderId && !isHidden('reasoning') && (
            <span data-toolbar-item="reasoning" className="inline-flex shrink-0"><ReasoningPicker providerId={effectiveProviderId} view={capabilities.view} disabled={isAgentRunning} /></span>
          )}
          <AttachmentButtons draft={draft} parts="attach" label="Code Workspace" disabled={isAgentRunning} className="text-[var(--ws-bdbdbd)]" />
          {!isHidden('screenshot') && (
            <AttachmentButtons draft={draft} parts="screenshot" screenshotProps={{ 'data-toolbar-item': 'screenshot' }} label="Code Workspace" disabled={isAgentRunning} className="text-[var(--ws-bdbdbd)]" />
          )}
          {!isHidden('mention') && (
            <button type="button" data-toolbar-item="mention" title="Add context" aria-label="Add context (@)" onClick={addContext}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-[13px] text-[var(--ws-bdbdbd)] hover:bg-ws-ink/[0.06]">
              @
            </button>
          )}
          {hasOverflow && (
            <Popover open={overflowOpen} onOpenChange={setOverflowOpen}>
              <PopoverTrigger
                render={
                  <button type="button" data-toolbar-overflow aria-label="More composer options" title="More options"
                    className="flex size-7 shrink-0 items-center justify-center rounded-md text-[var(--ws-bdbdbd)] hover:bg-ws-ink/[0.06]">
                    <MoreHorizontal className="size-3.5" />
                  </button>
                }
              />
              <PopoverContent side={menuSide} align="end" collisionAvoidance={menuFlip} collisionPadding={12} data-composer-overflow
                className="z-[80] w-60 space-y-1 border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-1.5 text-[13px] text-[var(--ws-e8e8e8)] shadow-2xl">
                {isHidden('approval') && (readOnly ? (
                  <p className="px-2 py-1 text-[12px] text-[var(--ws-c8c8c8)]">Read only in {agentModes[agentMode].label} mode</p>
                ) : (
                  <div role="group" aria-label="Approval" className="flex items-center gap-1 px-2 py-1">
                    <span className="mr-auto text-[12px] text-[var(--ws-8a8a8a)]">Approval</span>
                    {(['auto', 'manual'] as const).map((mode) => (
                      <button key={mode} type="button" aria-pressed={approvalMode === mode} disabled={isAgentRunning} onClick={() => setApprovalMode(mode)}
                        className="rounded-md px-2 py-0.5 text-[12px] text-[var(--ws-c8c8c8)] hover:bg-ws-ink/[0.06] aria-pressed:bg-[var(--ws-2a2a2a)] aria-pressed:text-ws-ink">
                        {mode === 'auto' ? 'Auto' : 'Approve'}
                      </button>
                    ))}
                  </div>
                ))}
                {effectiveProviderId && isHidden('capabilities') && (
                  <div className="flex items-center gap-2 px-2 py-1">
                    <span className="mr-auto text-[12px] text-[var(--ws-8a8a8a)]">Model capabilities</span>
                    <CapabilityBadges providerId={effectiveProviderId} model={effectiveModelId} />
                  </div>
                )}
                {effectiveProviderId && isHidden('reasoning') && (
                  <div className="flex min-w-0 items-center px-2 py-1">
                    <ReasoningPicker providerId={effectiveProviderId} view={capabilities.view} disabled={isAgentRunning} />
                  </div>
                )}
                {isHidden('screenshot') && (
                  <button type="button" disabled={isAgentRunning || draft.busy} onClick={() => {
                    // Close the menu first so the screenshot shows the workbench, not this menu.
                    setOverflowOpen(false);
                    window.setTimeout(() => void draft.addScreenshot('Code Workspace'), 250);
                  }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ws-ink/[0.06] disabled:opacity-50">
                    <Camera className="size-3.5 shrink-0" />Attach a screenshot
                  </button>
                )}
                {isHidden('mention') && (
                  <button type="button" onClick={() => { setOverflowOpen(false); addContext(); }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ws-ink/[0.06]">
                    <span className="w-3.5 text-center">@</span>Add context
                  </button>
                )}
              </PopoverContent>
            </Popover>
          )}
          {isAgentRunning ? (
            <button
              type="button"
              onClick={stopAgent}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
              title="Stop"
              aria-label="Stop"
            >
              <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSendAiMessage()}
              disabled={(!aiInput.trim() && !draft.attachments.length) || draft.busy || (draft.attachments.length > 0 && !gate.ok)}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:bg-[var(--ws-3a3a3a)] disabled:text-[var(--ws-6a6a6a)]"
              title={aiInput.trim() || draft.attachments.length ? 'Send' : 'Write a message first'}
              aria-label="Send"
            >
              <ArrowUp className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      {!isEmptyChat && (
        <ContextUsageBar usedTokens={contextUsedTokens} contextLimit={contextLimit} />
      )}
    </div>
  );
}
