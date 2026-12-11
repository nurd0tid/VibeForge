'use client';

import type { ReactNode, RefObject } from 'react';
import Link from 'next/link';
import { Files, PanelRight, Globe, Terminal, Settings, Loader2 } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { ResizablePanel } from '@/components/ui/resizable';
import { AiMessageBubble } from './AiMessageBubble';
import { ActiveTodoStrip } from './ActiveTodoStrip';
import { InterruptedTaskBanner } from './InterruptedTaskBanner';
import { ControlRequestCard } from './ControlRequestCard';
import type { AiMessage } from '@/stores/workspace.store';
import type { AgentMode } from './WorkspaceComposer';

export function WorkspaceChatPane(props: {
  showWorkSurface: boolean;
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
}) {
  const {
    showWorkSurface, isEmptyChat, chatTitle, isAgentRunning, toggleTool, showEditor, openFiles, setEditorOpen,
    browserOpen, setBrowserOpen, setWorkTab, workTab, terminalOpen, setTerminalOpen, approvalMode, setApprovalMode,
    isAutoCompactEnabled, setAutoCompactEnabled, clearAiMessages, projectName, composer, aiScrollContainerRef,
    visibleMessages, setAgentMode, planDraft, handleSendAiMessage, agentStatusText, aiEndRef, controlRequest,
    setControlRequest, setBrowserUrl, setBrowserDraft, aiMessages, showInterruptedBanner, handleResumeTask, setShowInterruptedBanner,
  } = props;

  return (
    <ResizablePanel id="agent-chat-pane-v2" defaultSize={showWorkSurface ? '38%' : '100%'} minSize="28%">
                      <div className="relative h-full min-w-0 w-full overflow-hidden bg-[#1c1c1c]">
                        <div className="absolute inset-0 flex flex-col">
                          <div className="flex h-9 shrink-0 items-center gap-2 px-3">
                            <span className="truncate text-[13px] text-[#ededed]">{isEmptyChat ? 'New Agent' : chatTitle}</span>
                            {isAgentRunning && <Loader2 className="size-3.5 shrink-0 animate-spin text-[#9a9a9a]" />}
                            <div className="ml-auto flex items-center">
                              <button
                                title="Files"
                                onClick={() => toggleTool('explorer')}
                                className="flex size-8 items-center justify-center rounded-md text-[#9a9a9a] hover:bg-white/[0.06] hover:text-white"
                              >
                                <Files className="size-4" />
                              </button>
                              <button
                                title={showEditor ? 'Hide editor' : 'Show editor'}
                                onClick={() => {
                                  if (openFiles.length === 0) toggleTool('explorer');
                                  else setEditorOpen((open) => !open);
                                }}
                                className={`flex size-8 items-center justify-center rounded-md hover:bg-white/[0.06] hover:text-white ${showEditor ? 'text-white' : 'text-[#9a9a9a]'}`}
                              >
                                <PanelRight className="size-4" />
                              </button>
                              <button
                                title="Browser"
                                onClick={() => { setBrowserOpen(true); setWorkTab('browser'); }}
                                className={`flex size-8 items-center justify-center rounded-md hover:bg-white/[0.06] hover:text-white ${browserOpen && workTab === 'browser' ? 'text-white' : 'text-[#9a9a9a]'}`}
                              >
                                <Globe className="size-4" />
                              </button>
                              <button
                                title="Terminal (⌘J)"
                                onClick={() => setTerminalOpen((open) => !open)}
                                className={`flex size-8 items-center justify-center rounded-md hover:bg-white/[0.06] hover:text-white ${terminalOpen ? 'text-white' : 'text-[#9a9a9a]'}`}
                              >
                                <Terminal className="size-4" />
                              </button>
                              <Popover>
                                <PopoverTrigger
                                  render={
                                    <button title="Chat settings" className="flex size-8 items-center justify-center rounded-md text-[#9a9a9a] hover:bg-white/[0.06] hover:text-white">
                                      <Settings className="size-4" />
                                    </button>
                                  }
                                />
                                <PopoverContent side="bottom" align="end" className="w-64 border border-white/10 bg-[#1c1c1c] p-3">
                                  <div className="flex flex-col gap-3">
                                    <div className="flex items-center justify-between gap-3">
                                      <div>
                                        <p className="text-[13px] text-[#f0f0f0]">Auto approve</p>
                                        <p className="text-[11px] text-[#8a8a8a]">Apply edits without a prompt</p>
                                      </div>
                                      <Switch checked={approvalMode === 'auto'} onCheckedChange={(checked) => setApprovalMode(checked ? 'auto' : 'manual')} />
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <div>
                                        <p className="text-[13px] text-[#f0f0f0]">Auto compact</p>
                                        <p className="text-[11px] text-[#8a8a8a]">Compress context near the limit</p>
                                      </div>
                                      <Switch checked={isAutoCompactEnabled} onCheckedChange={setAutoCompactEnabled} />
                                    </div>
                                    <button onClick={clearAiMessages} className="text-left text-[12px] text-[#b0b0b0] hover:text-white">Clear conversation</button>
                                    <Link href="/settings" className="text-left text-[12px] text-[#d0d0d0] hover:text-white">NocoDB, MCP, and app settings</Link>
                                  </div>
                                </PopoverContent>
                              </Popover>
                            </div>
                          </div>

                          {isEmptyChat ? (
                            <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-20">
                              <p className="mb-1 text-[26px] font-medium tracking-tight text-[#f5f5f5]">{projectName}</p>
                              <p className="mb-6 text-[14px] text-[#8d8d8d]">What should we work on?</p>
                              <div className="w-full max-w-[680px]">{composer}</div>
                            </div>
                          ) : (
                            <>
                              <div ref={aiScrollContainerRef} className="min-h-0 flex-1 overflow-y-auto">
                                <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-5 py-4">
                                  {visibleMessages.map((msg, i) => (
                                    <AiMessageBubble
                                      key={i}
                                      role={msg.role}
                                      content={msg.content}
                                      steps={msg.steps}
                                      model={msg.model}
                                      provider={msg.provider}
                                      isLast={i === visibleMessages.length - 1 && isAgentRunning}
                                      onBuildPlan={msg.role === 'assistant' && i === visibleMessages.length - 1 ? () => {
                                        setAgentMode('agent');
                                        const body = planDraft.trim() || msg.content;
                                        void handleSendAiMessage(`Implement this plan. Edit the project files to match it, and leave correct code alone.\n\n${body}`, 'agent');
                                      } : undefined}
                                    />
                                  ))}
                                  <ActiveTodoStrip />
                                  {isAgentRunning && (
                                    <div className="flex items-center gap-2 text-[13px] text-[#9a9a9a]">
                                      <Loader2 className="size-3.5 animate-spin" />
                                      <span className="vibeforge-wave-text">{agentStatusText || 'Thinking…'}</span>
                                    </div>
                                  )}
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
                      </div>
                    </ResizablePanel>
  );
}
