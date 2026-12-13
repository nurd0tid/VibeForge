'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ChevronDown, ChevronRight, FileCode, CheckCircle2, ArrowUp, ListChecks, Square, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { ContextUsageBar } from './ContextUsageBar';
import { AI_SKILLS, COMMAND_ITEMS } from '../agent/menus';
import { flattenTree, flattenTreePaths } from './FileTreeNode';
import type { FileNode } from './FileTreeNode';
import type { AgentStep, ChatSession } from '@/stores/workspace.store';
import { getField } from '@/lib/nocodb-fields';
import type { Provider } from '@/types';

import { agentModes, type AgentMode } from '../agent/modes';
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
      className="flex flex-col overflow-hidden overflow-y-auto rounded-xl border border-white/10 bg-[#1c1c1c] shadow-2xl"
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
  const readOnly = agentMode === 'ask' || agentMode === 'plan';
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
              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-white/[0.06]"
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
              <span className="font-mono text-[13px] text-[#e8e8e8]">{c.label}</span>
              <span className="text-[12px] text-[#8a8a8a]">{c.description}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {sessionsMenuOpen && (
        <ComposerMenu anchor={rootRef}>
          <div className="sticky top-0 flex items-center justify-between border-b border-white/10 bg-[#1c1c1c] px-3 py-2">
            <span className="text-[11px] uppercase tracking-wider text-[#8a8a8a]">Agents</span>
            <button onClick={() => setSessionsMenuOpen(false)} className="text-[#8a8a8a] hover:text-white"><X className="size-3" /></button>
          </div>
          {chatSessions.length === 0 ? (
            <div className="p-4 text-center text-[13px] text-[#8a8a8a]">No agents yet</div>
          ) : chatSessions.map((session) => (
            <button
              key={session.id}
              className="px-3 py-2 text-left hover:bg-white/[0.06]"
              onClick={() => { loadChatSession(session.id); setSessionsMenuOpen(false); }}
            >
              <span className="block truncate text-[13px] text-[#e8e8e8]">{session.title}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {skillMenuOpen && (
        <ComposerMenu anchor={rootRef}>
          <div className="sticky top-0 bg-[#161616] px-3 py-1.5 text-[11px] uppercase tracking-wider text-[#8a8a8a]">Skills</div>
          {AI_SKILLS.filter((s) => skillQuery ? s.id.toLowerCase().includes(skillQuery.toLowerCase()) : true).map((s) => (
            <button
              key={s.id}
              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-white/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/@[\w./\\-]*$/, `@${s.id} `));
                setSkillMenuOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <span className="font-mono text-[13px] text-[#e8e8e8]">{s.label}</span>
              <span className="text-[12px] text-[#8a8a8a]">{s.description}</span>
            </button>
          ))}
          <div className="sticky top-0 border-t border-white/10 bg-[#161616] px-3 py-1.5 text-[11px] uppercase tracking-wider text-[#8a8a8a]">Files</div>
          {flattenTreePaths(fileTree).filter((f) => skillQuery ? f.toLowerCase().includes(skillQuery.toLowerCase()) : true).slice(0, 20).map((f) => (
            <button
              key={f}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-white/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/@[\w./\\-]*$/, `@${f} `));
                setSkillMenuOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <FileCode className="size-3.5 shrink-0 text-[#8a8a8a]" />
              <span className="truncate font-mono text-[12px] text-[#d0d0d0]">{f}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      {fileSearchOpen && (
        <ComposerMenu anchor={rootRef}>
          {flattenTree(fileTree).filter((f) => fileSearchQuery ? f.name.toLowerCase().includes(fileSearchQuery.toLowerCase()) : true).slice(0, 10).map((f) => (
            <button
              key={f.path}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-white/[0.06]"
              onMouseDown={(e) => {
                e.preventDefault();
                setAiInput(aiInput.replace(/#[\w./\\-]*$/, `#${f.path} `));
                setFileSearchOpen(false);
                aiTextareaRef.current?.focus();
              }}
            >
              <FileCode className="size-3.5 shrink-0 text-[#8a8a8a]" />
              <span className="truncate text-[13px]">{f.name}</span>
            </button>
          ))}
        </ComposerMenu>
      )}

      <div className={`rounded-xl border bg-[#1e1e1e] ${agentModes[agentMode].border}`}>
        {isAgentRunning && (
          <div className="px-4 pt-3 text-[13px]">
            <span className={agentModes[agentMode].text}>{agentStatusText || 'Thinking'}</span>
          </div>
        )}
        {planDraft && (
          <div className="m-2 rounded-xl border border-amber-300/35 bg-amber-950/30 px-3 py-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-200"><ListChecks className="size-4" />Plan draft</span>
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
              className="max-h-48 w-full resize-y rounded border border-amber-300/10 bg-black/20 p-2 font-mono text-[12px] leading-5 text-amber-50 outline-none"
              rows={5}
            />
          </div>
        )}
        {showActivity && (terminalSteps.length > 0 || changedFiles.length > 0) && (
          <div className="border-b border-white/10 text-[13px]">
            {terminalSteps.length > 0 && (
              <div>
                <button type="button" onClick={() => setActivityTermOpen((open) => !open)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[#d0d0d0] hover:bg-white/[0.04]">
                  <ChevronRight className={`size-3.5 transition-transform ${activityTermOpen ? 'rotate-90' : ''}`} />
                  {terminalSteps.length} background terminal{terminalSteps.length === 1 ? '' : 's'}
                </button>
                {activityTermOpen && <button type="button" onClick={showAgentTerminal} className="ml-7 rounded px-2 py-1 text-xs text-amber-200 hover:bg-white/10">Open Agent terminal</button>}
                {activityTermOpen && terminalSteps.map((step, index) => (
                  <p key={`${step.toolId || index}`} className="truncate px-8 pb-1 font-mono text-[12px] text-[#9a9a9a]">{String(step.toolArgs?.command || 'command')}</p>
                ))}
              </div>
            )}
            {changedFiles.length > 0 && (
              <div className="flex items-center gap-2 px-3 py-2">
                <button type="button" onClick={() => setActivityFilesOpen((open) => !open)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[#d0d0d0] hover:text-white">
                  <ChevronRight className={`size-3.5 transition-transform ${activityFilesOpen ? 'rotate-90' : ''}`} />
                  {changedFiles.length} File{changedFiles.length === 1 ? '' : 's'}
                </button>
                {isAgentRunning ? (
                  <button type="button" onClick={stopAgent} className="rounded-md px-2 py-1 text-[12px] text-[#d0d0d0] hover:bg-white/10">Stop</button>
                ) : (
                  <>
                    <button type="button" disabled={isRestoringChanges} onClick={undoAll} className="rounded-md px-2 py-1 text-[12px] text-[#d0d0d0] hover:bg-white/10 disabled:opacity-50">Undo All</button>
                    <button type="button" disabled={isRestoringChanges} onClick={keepAll} className="rounded-md px-2 py-1 text-[12px] text-[#d0d0d0] hover:bg-white/10 disabled:opacity-50">Keep All</button>
                  </>
                )}
                <button type="button" onClick={() => openReview()} className="rounded-md bg-[#3a3a3a] px-2.5 py-1 text-[12px] text-white hover:bg-[#4a4a4a]">Review</button>
              </div>
            )}
            {activityFilesOpen && changedFiles.map((file) => (
              <button key={file} type="button" title={file} onClick={() => openReview(file)} className="block w-full truncate px-8 pb-1 text-left font-mono text-[12px] text-[#9a9a9a] hover:text-white">{file.split(/[/\\]/).pop()}</button>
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
          className="w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-5 text-[#f2f2f2] outline-none placeholder:text-[#6e6e6e]"
          style={{ height: `${Math.min(140, Math.max(44, aiInput.split('\n').length * 20 + 28))}px` }}
        />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <Popover open={modeMenuOpen} onOpenChange={setModeMenuOpen}>
            <PopoverTrigger
              render={
                <button type="button" disabled={isAgentRunning} className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[13px] ${agentModes[agentMode].accent} ${agentModes[agentMode].text}`}>
                  <span aria-hidden="true">{agentModes[agentMode].glyph}</span>
                  {agentModes[agentMode].label}
                  <ChevronDown className="size-3 opacity-70" />
                </button>
              }
            />
            <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-40 border border-white/10 bg-[#1c1c1c] p-1 text-[#e8e8e8] shadow-2xl">
              {(Object.keys(agentModes) as AgentMode[]).map((id) => {
                const mode = agentModes[id];
                return (
                <button
                  key={id}
                  type="button"
                  title={mode.hint}
                  onClick={() => { setAgentMode(id); setModeMenuOpen(false); }}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-white/[0.06] ${agentMode === id ? 'bg-white/[0.05]' : ''}`}
                >
                  <span className={`w-4 text-[13px] ${mode.text}`}>{mode.glyph}</span>
                  <span className={`flex-1 text-[13px] ${mode.text}`}>{mode.label}</span>
                  {agentMode === id && <CheckCircle2 className="size-3.5 shrink-0 text-[#d0d0d0]" />}
                </button>
                );
              })}
            </PopoverContent>
          </Popover>
          {readOnly ? (
            <span className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md bg-[#2a2a2a] px-2 text-[13px] text-[#c8c8c8]">Read only</span>
          ) : (
            <Popover open={accessOpen} onOpenChange={setAccessOpen}>
              <PopoverTrigger
                render={
                  <button type="button" disabled={isAgentRunning} className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#2a2a2a] px-2 text-[13px] text-[#c8c8c8] hover:bg-[#333]">
                    {approvalMode === 'auto' ? 'Auto' : 'Approve'}
                    <ChevronDown className="size-3 opacity-70" />
                  </button>
                }
              />
              <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-36 border border-white/10 bg-[#1c1c1c] p-1 text-[#e8e8e8] shadow-2xl">
                <button type="button" onClick={() => { setApprovalMode('auto'); setAccessOpen(false); }} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.06]">Auto</button>
                <button type="button" onClick={() => { setApprovalMode('manual'); setAccessOpen(false); }} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.06]">Approve</button>
              </PopoverContent>
            </Popover>
          )}
          <Popover open={modelPopoverOpen} onOpenChange={setModelPopoverOpen}>
            <PopoverTrigger
              render={
                <button title={modelLabel} className="inline-flex h-7 min-w-0 max-w-[7.5rem] items-center gap-1 rounded-md px-1.5 text-[13px] text-[#bdbdbd] hover:bg-white/[0.06]">
                  <span className="truncate">{modelLabel}</span>
                  <ChevronDown className="size-3 shrink-0 opacity-70" />
                </button>
              }
            />
            <PopoverContent side={menuSide} align="start" collisionAvoidance={menuFlip} collisionPadding={12} className="z-[80] w-56 border border-white/10 bg-[#1c1c1c] p-1 text-[#e8e8e8] shadow-2xl">
              {providers.length === 0 ? (
                <div className="p-2">
                  <p className="text-[13px] text-[#f2f2f2]">Connect a model</p>
                  <Link href="/providers" className="mt-2 inline-flex text-[12px] text-[#d0d0d0] underline">Open providers</Link>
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
                        <p className="px-2 py-1 text-[11px] text-[#8a8a8a]">{pName}</p>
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
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.06]"
                            >
                              <span className="min-w-0 flex-1 truncate">{m.name || m.id}</span>
                              {isSelected && <CheckCircle2 className="size-3.5 shrink-0 text-[#d0d0d0]" />}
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
          <div className="ml-auto flex shrink-0 items-center">
            <button
              type="button"
              title="Add context"
              className="flex size-7 items-center justify-center rounded-md text-[13px] text-[#bdbdbd] hover:bg-white/[0.06]"
              onClick={() => {
                setAiInput((v) => `${v}${v.length && !v.endsWith(' ') ? ' ' : ''}@`);
                setSkillMenuOpen(true);
                setSkillQuery('');
                aiTextareaRef.current?.focus();
              }}
            >
              @
            </button>
            {isAgentRunning ? (
              <button
                type="button"
                onClick={stopAgent}
                className="flex size-7 items-center justify-center rounded-full bg-white text-black"
                title="Stop"
              >
                <Square className="size-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSendAiMessage()}
                disabled={!aiInput.trim()}
                className="flex size-7 items-center justify-center rounded-full bg-white text-black disabled:bg-[#3a3a3a] disabled:text-[#6a6a6a]"
                title="Send"
              >
                <ArrowUp className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
      {!isEmptyChat && (
        <ContextUsageBar usedTokens={contextUsedTokens} contextLimit={contextLimit} />
      )}
    </div>
  );
}
