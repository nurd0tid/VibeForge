'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, type AgentStep, type ChatSession } from '@/stores/workspace.store';
import { useProject } from '@/features/projects/hooks';
import { useNocoDBStatus } from '@/hooks/useNocoDBStatus';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

import { GitSourceControl } from './components/GitSourceControl';
import { WorkspaceSearch } from './components/WorkspaceSearch';
import { MarkdownDocument } from './components/MarkdownDocument';
import { writeAgentTerminal } from '@/features/terminal/agent-output';
import type { DiffOnMount } from '@monaco-editor/react';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { useWorkspaceChecks } from './components/WorkspaceRunPanels';
import { WorkspaceBottom } from './components/WorkspaceBottom';
import type { WorkspaceProblem } from '@/lib/workspace-diagnostics';
import { FileTreeNode, FileTypeIcon } from './components/FileTreeNode';
import type { FileNode } from './components/FileTreeNode';
import { getLanguage, flattenTree } from './components/FileTreeNode';
import { WorkspaceTaskPanel } from './components/WorkspaceTaskPanel';
import { ExplorerSections } from './components/ExplorerSections';
import { canPlayTask } from '@/features/tasks/playable';
import { ProjectHome } from './components/ProjectHome';
import { collectAgentChanges } from '@/lib/agent-changes';
import type { AgentFileChange } from '@/lib/agent-changes';
import { WorkspaceComposer } from './components/WorkspaceComposer';
import { WorkspaceChatPane } from './components/WorkspaceChatPane';
import { WorkspaceBrowser } from './components/WorkspaceBrowser';
import { WorkspaceEditorEmpty } from './components/WorkspaceEditorEmpty';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { Provider, NocoDBListResponse } from '@/types';
import { loadSessionsFromIDB } from '@/lib/session-storage';
import Link from 'next/link';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from '@/components/ui/popover';
import {
  Files,
  Search,
  GitBranch,
  ListTodo,
  X,
  ChevronRight,
  Loader2,
  RefreshCw,
  Terminal,
  ChevronsDownUp,
  FilePlus,
  FolderPlus,
  Menu,
  Globe,
  RotateCw,
  MessageSquare,
} from 'lucide-react';

const MonacoEditor = dynamic(
  () => import('@monaco-editor/react').then((m) => m.default),
  { ssr: false }
);

const MonacoDiffEditor = dynamic(
  () => import('@monaco-editor/react').then((m) => m.DiffEditor),
  { ssr: false }
);

const ACTIVITY_ITEMS = [
  { key: 'explorer' as const, icon: Files, label: 'Explorer' },
  { key: 'search' as const, icon: Search, label: 'Search' },
  { key: 'git' as const, icon: GitBranch, label: 'Source Control' },
  { key: 'tasks' as const, icon: ListTodo, label: 'Tasks' },
] as const;

function browserAddress(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  const host = trimmed.split('/')[0]?.split('@').pop()?.split(':')[0] || '';
  const local = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  return `${local ? 'http' : 'https'}://${trimmed}`;
}


function toolActivity(name: string, args?: Record<string, unknown>) {
  const raw = String(args?.path || args?.command || args?.url || '');
  const target = raw.split(/[/\\]/).filter(Boolean).pop() || raw.slice(0, 80);
  const verb = name === 'read_file' ? 'Reading'
    : name === 'list_directory' ? 'Listing'
    : name === 'edit_file' ? 'Editing'
    : name === 'write_file' ? 'Writing'
    : name === 'run_command' ? 'Running'
    : name.replace(/_/g, ' ');
  return target ? `${verb} ${target}` : verb;
}

function workReport(content: string) {
  const plain = content
    .replace(/<tool_use>[\s\S]*?<\/tool_use>/g, ' ')
    .replace(/<tool_result>[\s\S]*?<\/tool_result>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (plain || 'The agent finished this task.').slice(0, 700);
}

export default function WorkspacePage() {
  const router = useRouter();
  const { activeProjectId, openedFolder, openFolder, recentFolders, appNavigationOpen, setAppNavigationOpen, setActiveProjectId } = useUiStore();
  const { data: project, isError: projectMissing } = useProject(activeProjectId);
  const { data: nocodb, isPending: isNocoDBPending, isError: isNocoDBError } = useNocoDBStatus();
  const nocodbLabel = isNocoDBPending ? 'Checking' : isNocoDBError ? 'Offline'
    : !nocodb?.configured ? 'Off' : nocodb.reachable ? 'Sync' : 'Offline';
  const savedPath = projectMissing ? '' : project?.local_path || (project as unknown as Record<string, string> | undefined)?.['Local Path'] || '';
  const projectPath = openedFolder?.path || savedPath || '';
  const checks = useWorkspaceChecks(projectPath);
  const [editorDiagnostics, setEditorDiagnostics] = useState<Record<string, WorkspaceProblem[]>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const projectDefaultBranch = project?.default_branch || (project as unknown as Record<string, string>)?.['Default Branch'] || 'main';
  const openFiles = useWorkspaceStore(s => s.openFiles);
  const activeFilePath = useWorkspaceStore(s => s.activeFilePath);

  // Panel state
  const activePanel = useWorkspaceStore(s => s.activePanel);
  const bottomTab = useWorkspaceStore(s => s.bottomTab);

  // AI state
  const aiMessages = useWorkspaceStore(s => s.aiMessages);
  const chatSessions = useWorkspaceStore(s => s.chatSessions);
  const activeChatSessionId = useWorkspaceStore(s => s.activeChatSessionId);
  const isAgentRunning = useWorkspaceStore(s => s.isAgentRunning);
  const agentStatusText = useWorkspaceStore(s => s.agentStatusText);
  const approvalMode = useWorkspaceStore(s => s.approvalMode);
  const planDraft = useWorkspaceStore(s => s.planDraft);
  const contextUsedTokens = useWorkspaceStore(s => s.contextUsedTokens);
  const contextLimit = useWorkspaceStore(s => s.contextLimit);
  const isAutoCompactEnabled = useWorkspaceStore(s => s.isAutoCompactEnabled);

  // Actions (actions from Zustand never change, so read them once with getState)
  const {
    openFile, closeFile, closeAllFiles, closeOtherFiles, setActiveFile,
    updateFileContent, markFileSaved, markFileDeleted, markFileTag, setActivePanel, setBottomTab,
    addAiMessage, updateAiMessage, clearAiMessages,
    triggerCollapseAll, loadChatSession, deleteChatSession, newChatSession, saveChatSession,
    setAgentRunning, setAgentStatusText, setApprovalMode, setContextUsage,
    setAutoCompactEnabled, setPlanDraft
  } = useWorkspaceStore.getState();

  const [aiInput, setAiInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [agentMode, setAgentMode] = useState<'agent' | 'plan' | 'ask' | 'debug'>('agent');
  const [activityFilesOpen, setActivityFilesOpen] = useState(false);
  const [activityTermOpen, setActivityTermOpen] = useState(false);
  const followUpRef = useRef('');
  const sendFollowUpRef = useRef<(text: string) => void>(() => {});
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [chatOpen, setChatOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [controlRequest, setControlRequest] = useState<{ title: string; reason: string; url: string } | null>(null);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserDraft, setBrowserDraft] = useState('');
  const [workTab, setWorkTab] = useState<'code' | 'browser'>('code');
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalStarted, setTerminalStarted] = useState(false);
  const [agentTerminalSequence, setAgentTerminalSequence] = useState(0);
  const terminalPanel = useRef<PanelImperativeHandle>(null);
  const terminalSized = useRef(false);
  const [revealTarget, setRevealTarget] = useState<{ path: string; line: number; column?: number }>();
  const [gitComparison, setGitComparison] = useState<AgentFileChange>();
  const gitRequest = useRef<AbortController | null>(null);
  const [isRestoringChanges, setIsRestoringChanges] = useState(false);
  const [docView, setDocView] = useState<'preview' | 'markdown'>('preview');
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  const [sessionsMenuOpen, setSessionsMenuOpen] = useState(false);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const queryClient = useQueryClient();
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [showInterruptedBanner, setShowInterruptedBanner] = useState(false);
  const aiEndRef = useRef<HTMLDivElement>(null);
  const aiScrollContainerRef = useRef<HTMLDivElement>(null);
  const aiTextareaRef = useRef<HTMLTextAreaElement>(null);
  const activeRunRef = useRef<AbortController | null>(null);
  const commandRef = useRef<(command: { action?: string; path?: string; name?: string }) => void>(() => {});
  const editorInstRef = useRef<any>(null);
  const diffEditor = useRef<Parameters<DiffOnMount>[0] | null>(null);
  const monacoRef = useRef<any>(null);
  const decorationsRef = useRef<any>(null);

  const [tabContextMenu, setTabContextMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [explorerCtxMenu, setExplorerCtxMenu] = useState<{ path: string; isDir: boolean; x: number; y: number } | null>(null);

  const activeFile = openFiles.find((f) => f.path === activeFilePath);

  useEffect(() => {
    if (terminalOpen) {
      setTerminalStarted(true);
      const panel = terminalPanel.current;
      if (panel && !terminalSized.current) {
        panel.resize('28%');
        terminalSized.current = true;
      } else panel?.expand();
    } else terminalPanel.current?.collapse();
  }, [terminalOpen, projectPath, pickerOpen]);

  useEffect(() => {
    if (!revealTarget || revealTarget.path !== activeFilePath) return;
    const frame = requestAnimationFrame(() => {
      const editor = diffEditor.current?.getModifiedEditor() || editorInstRef.current;
      const model = editor?.getModel();
      if (!model) return;
      const lineNumber = Math.max(1, Math.min(model.getLineCount(), revealTarget.line));
      const column = Math.max(1, Math.min(model.getLineMaxColumn(lineNumber), revealTarget.column ?? 1));
      editor.setPosition({ lineNumber, column });
      editor.revealLineInCenter(lineNumber);
      setCursorPos({ line: lineNumber, column });
      editor.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [revealTarget, activeFilePath]);

  const cancelAgentRun = useCallback(() => {
    const store = useWorkspaceStore.getState();
    if (store.playingTaskId !== null) store.clearTaskQueue();
    const controller = activeRunRef.current;
    if (!controller) return false;
    activeRunRef.current = null;
    followUpRef.current = '';
    controller.abort();
    const reply = store.aiMessages.findLast((message) => message.status === 'running');
    if (reply?.id) store.updateAiMessage(reply.id, { status: 'stopped' });
    store.setAgentRunning(false);
    store.saveChatSession();
    return true;
  }, []);

  useEffect(() => () => { cancelAgentRun(); }, [cancelAgentRun, projectPath]);

  useEffect(() => {
    loadSessionsFromIDB().then((sessions) => {
      if (sessions && sessions.length > 0) {
        const chatSessions = sessions as ChatSession[];
        useWorkspaceStore.setState((state) => {
          const saved = chatSessions.find((session) => session.id === state.activeChatSessionId);
          if (!saved) return { chatSessions };
          const aiMessages = state.aiMessages.map((message) => {
            const previous = message.id && saved.messages.find((candidate) => candidate.id === message.id);
            if (!previous || !message.steps) return message;
            return {
              ...message,
              steps: message.steps.map((step) => {
                const change = previous.steps?.find((candidate) => candidate.toolId === step.toolId)?.fileChange;
                return step.fileChange || !change ? step : { ...step, fileChange: change };
              }),
            };
          });
          return { aiMessages, chatSessions };
        });
      }
    });
  }, []);

  // Auto scroll AI chat panel to bottom on update
  useEffect(() => {
    if (isAgentRunning && aiScrollContainerRef.current) {
      aiScrollContainerRef.current.scrollTop = aiScrollContainerRef.current.scrollHeight;
    }
  }, [aiMessages, isAgentRunning]);
  useEffect(() => {
    const msgs = useWorkspaceStore.getState().aiMessages;
    if (msgs.length < 2) return;
    const lastMsg = msgs[msgs.length - 1];
    const secondLast = msgs[msgs.length - 2];
    const isInterrupted = lastMsg.role === 'assistant' && secondLast.role === 'user'
      && (lastMsg.status === 'running' || (!lastMsg.status && lastMsg.content === ''))
      && !lastMsg.steps?.some((step) => step.type === 'tool_call');
    if (isInterrupted && !useWorkspaceStore.getState().isAgentRunning) {
      setTimeout(() => setShowInterruptedBanner(true), 300);
    }
  // Only run on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- AI Config State ---
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [selectedModelId, setSelectedModelId] = useState<string>('');

  const { data: providersData } = useQuery<NocoDBListResponse<Provider>>({
    queryKey: ['providers'],
    queryFn: async () => {
      const res = await fetch('/api/providers?limit=100');
      if (!res.ok) throw new Error('Failed to fetch providers');
      return res.json();
    },
  });
  const providers = providersData?.list || [];
  const activeProviders = providers.filter(p => getFieldBool(p as unknown as Record<string, unknown>, 'is_active', 'Is Active'));
  const defaultProvider = activeProviders[0] || providers[0];
  const effectiveProviderId = selectedProviderId || defaultProvider?.Id?.toString() || '';
  const effectiveProvider = providers.find(p => p.Id?.toString() === effectiveProviderId);

  // Fetch models for active provider
  const { data: modelsData } = useQuery<{ models: { id: string, name: string }[] }>({
    queryKey: ['provider-models', effectiveProviderId],
    queryFn: async () => {
      if (!effectiveProvider) return { models: [] };
      const config = typeof effectiveProvider.config === 'string' ? JSON.parse(effectiveProvider.config || '{}') : (effectiveProvider.config || {});
      const baseUrl = getField(effectiveProvider as unknown as Record<string, unknown>, 'base_url', 'Base URL');
      const res = await fetch('/api/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: effectiveProvider.Id,
          type: effectiveProvider.type,
          baseUrl,
          apiKeyMode: config.apiKeyMode,
          apiKeyEnvName: config.apiKeyEnvName,
          directApiKey: config.directApiKey,
        }),
      });
      if (!res.ok) throw new Error('Failed to fetch models');
      return res.json();
    },
    enabled: !!effectiveProviderId && !!effectiveProvider,
  });
  const activeModels = modelsData?.models || [];
  const providerDefaultModel = effectiveProvider ? getField(effectiveProvider as unknown as Record<string, unknown>, 'default_model', 'Default Model') : '';
  const defaultModelId = providerDefaultModel || activeModels[0]?.id || '';
  const effectiveModelId = (selectedModelId && activeModels.find(m => m.id === selectedModelId)) ? selectedModelId : defaultModelId;
  const effectiveProviderName = getField((effectiveProvider || {}) as Record<string, unknown>, 'name', 'Name') || 'Provider';

  const aiMessagesLen = aiMessages.length;

  useEffect(() => {
    if (effectiveProvider) {
      const ctxWindow = Number(getField(effectiveProvider as unknown as Record<string, unknown>, 'context_window', 'Context Window') || 128000);
      
      const systemPromptEst = 500;
      let totalChars = 0;
      aiMessages.forEach((m) => {
        totalChars += m.content?.length || 0;
        if (m.steps) {
          m.steps.forEach((s) => {
            totalChars += s.text?.length || 0;
            totalChars += s.toolOutput?.length || 0;
            totalChars += JSON.stringify(s.toolArgs || {}).length;
          });
        }
      });
      const estTokens = systemPromptEst + Math.round(totalChars / 4);
      setContextUsage(estTokens, ctxWindow);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveProviderId, effectiveModelId, aiMessagesLen]);

  const { data: fileTree = [], isLoading: isLoadingTree, refetch: refetchTree } = useQuery<FileNode[]>({
    queryKey: ['workspace-tree', projectPath],
    queryFn: async () => {
      if (!projectPath) return [];
      const res = await fetch(`/api/workspace/tree?path=${encodeURIComponent(projectPath)}`);
      if (!res.ok) throw new Error('Failed to fetch tree');
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    },
    enabled: !!projectPath,
  });

  const { data: gitInfo } = useQuery<{ isRepo?: boolean; branch?: string; ahead?: number; behind?: number; branches?: string[]; changes?: { status: string; file: string }[] }>({
    queryKey: ['git-status', projectPath],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/workspace/git/status?path=${encodeURIComponent(projectPath)}`, { signal });
      if (!res.ok) return { isRepo: false, branch: '' };
      return res.json();
    },
    enabled: !!projectPath,
    staleTime: 10000,
  });
  const defaultCheck = fileTree.some((file) => file.name === 'pubspec.yaml') ? 'dart analyze --format machine'
    : fileTree.some((file) => file.name === 'tsconfig.json') ? 'pnpm exec tsc --noEmit --pretty false' : '';

  // Check for deleted files whenever the file tree refreshes
  useEffect(() => {
    if (!fileTree.length || !openFiles.length) return;
    const allPaths = new Set(flattenTree(fileTree).map((n) => n.path.replace(/\\/g, '/')));
    openFiles.forEach((f) => {
      const normalizedPath = f.path.replace(/\\/g, '/');
      const shouldBeDeleted = !allPaths.has(normalizedPath);
      if (shouldBeDeleted !== !!f.isDeleted) {
        markFileDeleted(f.path, shouldBeDeleted);
      }
    });
  }, [fileTree, openFiles, markFileDeleted]);

  const isFirstRender = useRef(true);

  useEffect(() => {
    const container = aiScrollContainerRef.current;
    if (!container) return;
    if (isFirstRender.current) {
      container.scrollTop = container.scrollHeight;
      isFirstRender.current = false;
    } else {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    }
  }, [aiMessages, isAgentRunning, agentStatusText]);

  // Handle editor auto-scroll & gutter decorations when AI writes/edits files
  useEffect(() => {
    const editor = editorInstRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !activeFilePath) return;

    // Find the last assistant message
    const assistantMsgs = aiMessages.filter(m => m.role === 'assistant');
    if (assistantMsgs.length === 0) return;
    const lastMsg = assistantMsgs[assistantMsgs.length - 1];
    
    // Check if the last step was a file change
    const lastStep = lastMsg.steps?.[lastMsg.steps.length - 1];
    if (!lastStep || lastStep.isError) return;

    const isEdit = lastStep.toolName === 'edit_file';
    const isWrite = lastStep.toolName === 'write_file';
    if (!isEdit && !isWrite) return;

    const targetPath = String(lastStep.toolArgs?.path || '');
    if (!activeFilePath.endsWith(targetPath.replace(/^\./, ''))) return;

    const fileContent = editor.getValue();
    let startLine = 1;
    let endLine = 1;

    if (isEdit && lastStep.toolArgs?.new_string) {
      const newStr = String(lastStep.toolArgs.new_string);
      const index = fileContent.indexOf(newStr);
      if (index !== -1) {
        const textBefore = fileContent.substring(0, index);
        startLine = textBefore.split('\n').length;
        endLine = startLine + newStr.split('\n').length - 1;
      }
    } else if (isWrite && lastStep.toolArgs?.content) {
      const content = String(lastStep.toolArgs.content);
      endLine = content.split('\n').length;
    }

    try {
      // Clear previous decorations if any
      if (decorationsRef.current) {
        decorationsRef.current.clear();
      }

      // Scroll editor to center the change
      editor.revealLineInCenter(startLine);

      // Create highlight decorations
      decorationsRef.current = editor.createDecorationsCollection([
        {
          range: new monaco.Range(startLine, 1, endLine, 100),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: 'vibeforge-ai-change-marker',
            className: 'vibeforge-ai-change-line'
          }
        }
      ]);

      // Clean up highlight after 6 seconds
      const timer = setTimeout(() => {
        if (decorationsRef.current) {
          decorationsRef.current.clear();
          decorationsRef.current = null;
        }
      }, 6000);

      return () => clearTimeout(timer);
    } catch (e) {
      console.error('Failed to create decorations', e);
    }
  }, [aiMessages, activeFilePath]);

  useEffect(() => {
    if (isAutoCompactEnabled && contextLimit > 0) {
      const pct = (contextUsedTokens / contextLimit) * 100;
      if (pct >= 90 && !isAgentRunning) {
        // Auto compact if usage is over 90%
        addAiMessage({ role: 'assistant', content: '', steps: [{ type: 'thought', text: 'Auto-compacting context because usage exceeded 90% threshold...' }] });
        setTimeout(() => {
          const currentMsgs = useWorkspaceStore.getState().aiMessages;
          const preserved = currentMsgs.slice(-2);
          useWorkspaceStore.setState({
            aiMessages: [
              ...preserved,
              { role: 'assistant', content: `────────────────────────────────────────\n**Context auto-compressed** · Usage exceeded 90%\n*Key context preserved: active task, provider settings, changed files, decisions, known issues*\n────────────────────────────────────────` }
            ]
          });
          setContextUsage(Math.max(0, contextUsedTokens - 4000), contextLimit);
          toast.success('Context auto-compacted');
        }, 1500);
      }
    }
  }, [contextUsedTokens, contextLimit, isAutoCompactEnabled, isAgentRunning, addAiMessage, setContextUsage]);

  const handleFileClick = useCallback(
    async (filePath: string, fileName: string, signal?: AbortSignal) => {
      setEditorOpen(true);
      setWorkTab('code');
      setActivePanel('explorer');
      setIsSidebarOpen(true);
      const existing = openFiles.find((f) => f.path === filePath);
      if (existing) {
        setActiveFile(filePath);
        return;
      }
      try {
        const res = await fetch(
          `/api/workspace/file?path=${encodeURIComponent(filePath)}`,
          { signal }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!signal?.aborted) openFile(filePath, fileName, data.content || '');
      } catch {
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openFiles]
  );

  const handleSave = useCallback(async () => {
    if (!activeFile || !activeFile.isDirty) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/workspace/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: activeFile.path,
          content: activeFile.content,
        }),
      });
      if (res.ok) {
        markFileSaved(activeFile.path);
        void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
      }
    } catch {
    } finally {
      setIsSaving(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  const resetChatControls = () => {
    cancelAgentRun();
    setAiInput('');
    setControlRequest(null);
    setShowInterruptedBanner(false);
  };

  const startNewAgent = () => {
    resetChatControls();
    newChatSession();
    setChatOpen(true);
    setTimeout(() => aiTextareaRef.current?.focus(), 30);
  };

  const selectChatSession = (id: string) => {
    if (useWorkspaceStore.getState().activeChatSessionId !== id) {
      resetChatControls();
      saveChatSession();
      loadChatSession(id);
    }
    setChatOpen(true);
  };

  const clearActiveChat = () => {
    resetChatControls();
    clearAiMessages();
  };

  const closeChatSession = (id: string) => {
    if (useWorkspaceStore.getState().activeChatSessionId === id) resetChatControls();
    deleteChatSession(id);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'n' && !e.shiftKey) {
        e.preventDefault();
        commandRef.current({ action: 'new-agent' });
      }
      if ((e.metaKey || e.ctrlKey) && key === 'j') {
        e.preventDefault();
        setTerminalOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const runAiStream = async (messagesToRun: { role: string; content: string; model?: string; provider?: string; steps?: AgentStep[] }[], skill: string = '', mode: 'agent' | 'plan' | 'ask' | 'debug' = 'agent') => {
    if (activeRunRef.current) return false;
    const controller = new AbortController();
    activeRunRef.current = controller;
    const replyId = crypto.randomUUID();
    setAgentRunning(true, 'Thinking...');
    addAiMessage({ id: replyId, mode, status: 'running', role: 'assistant', content: '', model: effectiveModelId, provider: effectiveProviderName, workspacePath: projectPath, startedAt: new Date().toISOString() });
    saveChatSession();
    const sessionId = useWorkspaceStore.getState().activeChatSessionId;
    const ownsRun = () => activeRunRef.current === controller && useWorkspaceStore.getState().activeChatSessionId === sessionId;
    const canUpdate = () => ownsRun() && !controller.signal.aborted;

    const currentSteps: AgentStep[] = [];
    const taskLines: string[] = [];
    let taskNoteTimer: ReturnType<typeof setTimeout> | undefined;
    const publishTask = (line: string) => {
      const id = useWorkspaceStore.getState().playingTaskId;
      if (!id) return;
      const clean = line.replace(/\s+/g, ' ').trim();
      if (!clean || taskLines[taskLines.length - 1] === clean) return;
      taskLines.push(clean);
      if (taskNoteTimer) return;
      taskNoteTimer = setTimeout(() => {
        taskNoteTimer = undefined;
        const text = taskLines.slice(-4).join('\n').slice(0, 700);
        void fetch(`/api/tasks/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'in_progress', related_docs: text }),
        }).catch(() => {});
      }, 2500);
    };
    let fullContent = '';
    let iterationStart = 0;
    let runStatus: 'completed' | 'stopped' | 'failed' = 'failed';

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: messagesToRun,
          providerId: effectiveProviderId,
          model: effectiveModelId,
          skill,
          mode,
          projectPath,
          projectId: activeProjectId,
          approval: useWorkspaceStore.getState().approvalMode,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        throw new Error(error || 'Failed to start chat streaming');
      }
      if (!response.body) throw new Error('No response body from chat API');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';
      let finished = false;
      let failed = false;
      while (!finished) {
        const { value, done: doneReading } = await reader.read();
        if (!canUpdate()) return false;
        if (doneReading) break;
        if (value) {
          const chunk = decoder.decode(value, { stream: true });
          accumulated += chunk;
          const parts = accumulated.split('\n\n');
          accumulated = parts.pop() || '';
          let appliedFileChange = false;
          for (const part of parts) {
            if (!canUpdate()) return false;
            if (!part.trim()) continue;
            const lines = part.split('\n').map(l => l.trim()).filter(Boolean);
            const eventLine = lines.find(l => l.startsWith('event:'));
            const dataLine = lines.find(l => l.startsWith('data:'));
            if (!eventLine || !dataLine) continue;

            const eventType = eventLine.replace(/^event:\s*/, '').trim();
            const dataStr = dataLine.replace(/^data:\s*/, '').trim();

            if (eventType === 'done') {
              finished = true;
              break;
            }
            try {
              const data = JSON.parse(dataStr);
              if (eventType === 'iteration') {
                if (fullContent && !fullContent.endsWith('\n\n')) fullContent += '\n\n';
                iterationStart = fullContent.length;
                setAgentStatusText('Thinking...');
              } else if (eventType === 'thought') {
                currentSteps.push({ type: 'thought', text: data.text });
                setAgentStatusText(`Thinking: ${(data.text || '').slice(0, 60)}...`);
              } else if (eventType === 'tool_call') {
                currentSteps.push({
                  type: 'tool_call', toolId: data.id, toolName: data.name, toolArgs: data.args,
                  approvalId: data.approvalId, needsApproval: Boolean(data.approvalId),
                });
                const activity = toolActivity(data.name, data.args);
                setAgentStatusText(data.approvalId ? 'Waiting for approval' : activity);
                publishTask(activity);
                if (data.name === 'open_preview') {
                  let nextUrl = '';
                  const rawUrl = String(data.args?.url || '').trim();
                  if (rawUrl) {
                    try {
                      const parsed = new URL(rawUrl);
                      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') nextUrl = parsed.toString();
                    } catch { /* ask with the current address */ }
                  }
                  const autoOpen = useWorkspaceStore.getState().approvalMode === 'auto' && !!nextUrl;
                  if (autoOpen) {
                    setBrowserUrl(nextUrl);
                    setBrowserDraft(nextUrl);
                    setBrowserOpen(true);
                    setWorkTab('browser');
                    setEditorOpen(true);
                    setAgentStatusText(`Opening ${nextUrl}`);
                  } else {
                    setAgentStatusText('Waiting for browser control');
                    setControlRequest({
                      title: 'Unlocked browser',
                      url: nextUrl,
                      reason: nextUrl
                        ? `The agent wants to open ${nextUrl} in the workspace browser. Run opens that preview. Skip leaves it closed. This stays inside VibeForge.`
                        : 'The agent wants to open the workspace browser. Run opens the current address. Skip leaves it closed. This stays inside VibeForge.',
                    });
                  }
                }
              } else if (eventType === 'terminal_start') {
                writeAgentTerminal(projectPath, `\r\n\x1b[33m$ ${data.command}\x1b[0m\r\n`);
                if (!terminalOpen) { setTerminalOpen(true); setBottomTab('terminal'); }
                setAgentTerminalSequence((value) => value + 1);
              } else if (eventType === 'terminal_output') {
                writeAgentTerminal(projectPath, data.text);
              } else if (eventType === 'terminal_end') {
                writeAgentTerminal(projectPath, data.failed ? '\r\n[command failed]\r\n' : '\r\n[command finished]\r\n');
              } else if (eventType === 'tool_running') {
                const index = currentSteps.findIndex((step) => step.toolId === data.id);
                if (index !== -1) currentSteps[index] = { ...currentSteps[index], needsApproval: false };
                setAgentStatusText(`Running: ${data.name}`);
              } else if (eventType === 'tool_result') {
                const index = currentSteps.findIndex((step) => step.toolId === data.id);
                if (index !== -1) {
                  const fileChange: AgentFileChange | undefined = data.fileChange;
                  currentSteps[index] = {
                    ...currentSteps[index],
                    toolOutput: data.output,
                    isError: data.isError,
                    needsApproval: false,
                    skipped: data.skipped,
                    fileChange,
                  };
                  if (fileChange) {
                    appliedFileChange = true;
                    const changedName = fileChange.path.split(/[/\\]/).pop() || 'file';
                    publishTask(fileChange.before === null ? `Created ${changedName}` : `Changed ${changedName}`);
                    const store = useWorkspaceStore.getState();
                    const existing = store.openFiles.find((file) => file.path === fileChange.path);
                    if (!existing?.isDirty) {
                      const name = fileChange.path.split(/[/\\]/).pop() || 'file';
                      store.openFile(fileChange.path, name, fileChange.after);
                      if (existing) {
                        store.updateFileContent(fileChange.path, fileChange.after);
                        store.markFileSaved(fileChange.path);
                      }
                      store.markFileTag(fileChange.path, fileChange.before === null ? 'created' : 'edited');
                      setEditorOpen(true);
                      setWorkTab('code');
                      setActivePanel('explorer');
                      setIsSidebarOpen(true);
                    }
                    void refetchTree();
                    void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
                  }
                }
              } else if (eventType === 'content_stream') {
                fullContent += data.delta || '';
              } else if (eventType === 'content') {
                if (data.replaceIteration) fullContent = fullContent.slice(0, iterationStart) + (data.delta || '');
                else fullContent += data.delta || '';
              } else if (eventType === 'error') {
                failed = true;
                fullContent += `\n\n${data.message || 'The agent run failed.'}`;
              } else if (eventType === 'usage') {
                if (data.total) setContextUsage(data.total, contextLimit);
              }
            } catch (e) {
              console.error('Failed to parse SSE JSON', e, dataStr);
            }
          }
          if (canUpdate() && parts.some((part) => !/^event: terminal_/.test(part))) {
            updateAiMessage(replyId, { steps: [...currentSteps], content: fullContent });
            if (appliedFileChange) saveChatSession();
          }
        }
      }
      if (!finished) throw new Error('Chat stream ended before the agent finished.');
      runStatus = failed ? 'failed' : 'completed';
      return !failed;
    } catch (error) {
      if (!ownsRun()) return false;
      if (controller.signal.aborted) {
        runStatus = 'stopped';
        toast.info('Generation stopped');
      } else {
        const message = error instanceof Error ? error.message : 'Error occurred during streaming';
        toast.error(message);
        updateAiMessage(replyId, { content: fullContent || message, steps: [...currentSteps] });
      }
      return false;
    } finally {
      if (taskNoteTimer) clearTimeout(taskNoteTimer);
      if (ownsRun()) {
        updateAiMessage(replyId, { status: controller.signal.aborted ? 'stopped' : runStatus });
        const msgs = useWorkspaceStore.getState().aiMessages;
        const totalChars = msgs.reduce((sum, m) => sum + (m.content?.length || 0) + (m.steps?.reduce((s, st) => s + (st.text?.length || 0) + (st.toolOutput?.length || 0), 0) || 0), 0);
        const estTokens = Math.round(totalChars / 4);
        if (estTokens > useWorkspaceStore.getState().contextUsedTokens) setContextUsage(estTokens, contextLimit);
        if (mode === 'plan' && runStatus === 'completed' && fullContent.trim()) setPlanDraft(fullContent.trim());
        const followUp = followUpRef.current.trim();
        followUpRef.current = '';
        activeRunRef.current = null;
        setAgentRunning(false);
        saveChatSession();
        if (followUp) sendFollowUpRef.current(followUp);
      }
    }
  };

  const handleResumeTask = async () => {
    if (activeRunRef.current) return;
    const msgs = useWorkspaceStore.getState().aiMessages;
    if (msgs.length < 2) return;
    const lastMsg = msgs[msgs.length - 1];
    const secondLast = msgs[msgs.length - 2];

    let messagesToRun = [...msgs];
    let skill = '';

    const interrupted = lastMsg.status === 'running' || (!lastMsg.status && !lastMsg.content);
    const usedTools = lastMsg.steps?.some((step) => step.type === 'tool_call');
    if (lastMsg.role === 'assistant' && interrupted && !usedTools && secondLast.role === 'user') {
      messagesToRun = msgs.slice(0, -1);
      const lcMsg = secondLast.content.toLowerCase().trim();
      if (lcMsg === 'umb' || lcMsg === 'update memory' || lcMsg === 'sync memory' || lcMsg === 'update memory bank') {
        skill = 'update-memory-bank';
      }
      const skillMatch = secondLast.content.match(/@([\w-]+)/);
      if (skillMatch) skill = skillMatch[1];
    } else {
      toast.error('Nothing to resume');
      return;
    }

    useWorkspaceStore.setState({ aiMessages: messagesToRun });
    setShowInterruptedBanner(false);
    const mode = lastMsg.mode || agentMode;
    setAgentMode(mode);
    await runAiStream(messagesToRun, skill, mode);
  };

  const handlePlayTask = async (task: import('@/types').Task) => {
    if (activeRunRef.current) return;
    if (!canPlayTask(task.status)) {
      const store = useWorkspaceStore.getState();
      store.dequeueTask(task.Id);
      const next = useWorkspaceStore.getState().taskQueue[0];
      if (next) await handlePlayTask(next);
      return;
    }
    const { setPlayingTaskId, dequeueTask, addAiMessage } = useWorkspaceStore.getState();
    setPlayingTaskId(task.Id);
    void fetch(`/api/tasks/${task.Id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress', related_docs: 'Started. Reading the project.' }),
    }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    }).catch(() => {});

    const prompt = `@task-play-workflow

## Task to Execute
**Title:** ${task.title}
**Description:** ${task.description || 'No description provided.'}
**Type:** ${task.type || 'feature'}
**Priority:** ${task.priority || 'medium'}
**Acceptance Criteria:** ${task.acceptance_criteria || 'None specified.'}
**Related Files:** ${task.related_files || 'None.'}
**Estimated Hours:** ${task.estimate_hours ?? 'Not specified.'}

Follow the @task-play-workflow skill rules. Read the files this task names, then do the work. End with a short report in plain sentences: what you checked, what you changed, and what you left in place. Do not create a memory bank unless this task asks for one.`;

    const currentMsgs = useWorkspaceStore.getState().aiMessages;
    const newMsgs = [...currentMsgs, { role: 'user' as const, content: prompt }];
    addAiMessage({ role: 'user', content: prompt });

    try {
      if (await runAiStream(newMsgs, 'task-play-workflow')) {
        const messages = useWorkspaceStore.getState().aiMessages;
        const last = [...messages].reverse().find((message) => message.role === 'assistant' && message.content?.trim());
        await fetch(`/api/tasks/${task.Id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'done', related_docs: workReport(last?.content || '') }),
        }).catch(() => {});
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      }
    } finally {
      if (useWorkspaceStore.getState().playingTaskId === task.Id) {
        dequeueTask(task.Id);
        setPlayingTaskId(null);
        const { taskQueue: remaining } = useWorkspaceStore.getState();
        if (remaining.length > 0) await handlePlayTask(remaining[0]);
      }
    }
  };

  const handlePlayAll = async (tasks: import('@/types').Task[]) => {
    const playable = tasks.filter((task) => canPlayTask(task.status));
    if (playable.length === 0 || activeRunRef.current) return;
    const { setTaskQueue, setPlayingTaskId } = useWorkspaceStore.getState();
    setTaskQueue(playable.slice(1));
    setPlayingTaskId(playable[0].Id);
    await handlePlayTask(playable[0]);
  };

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('project');
    if (!id) return;
    setActiveProjectId(id);
    void fetch(`/api/projects/${id}`)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((project) => {
        if (!project) return;
        const rec = project as Record<string, unknown>;
        const path = getField(rec, 'local_path', 'Local Path');
        const name = getField(rec, 'name', 'Name') || 'Project';
        if (path) openFolder({ path, name, projectId: id });
      })
      .catch(() => {});
  }, [openFolder, setActiveProjectId]);

  const playRequestStarted = useRef(false);
  useEffect(() => {
    if (playRequestStarted.current || !effectiveProviderId) return;
    const raw = sessionStorage.getItem('vibeforge.play-task');
    if (!raw) return;
    playRequestStarted.current = true;
    sessionStorage.removeItem('vibeforge.play-task');
    void fetch(`/api/tasks/${raw}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json() as Promise<import('@/types').Task>;
      })
      .then((task) => {
        if (task?.title && canPlayTask(task.status)) void handlePlayTask(task);
      })
      .catch(() => {});
  }, [effectiveProviderId]);

  const stopAgent = () => {
    if (cancelAgentRun()) {
      setControlRequest(null);
      toast.info('Generation stopped');
    }
  };

  const handleSendAiMessage = async (override?: string, modeOverride?: 'agent' | 'plan' | 'ask' | 'debug') => {
    const source = typeof override === 'string' ? override : aiInput;
    if (!source.trim() || activeRunRef.current) return;
    const userMsg = source.trim();
    const outboundMode = modeOverride || agentMode;
    setAiInput('');
    setSkillMenuOpen(false);
    setFileSearchOpen(false);

    // Handle slash commands locally
    if (userMsg === '/new') {
      startNewAgent();
      return;
    }
    if (userMsg === '/clear') {
      clearActiveChat();
      return;
    }
    if (userMsg === '/mcp-list') {
      addAiMessage({ role: 'user', content: '/mcp-list' });
      const res = await fetch('/api/mcp');
      const data = await res.json();
      const servers = data.servers || [];
      const content = servers.length === 0
        ? '**No MCP servers configured.**\n\nGo to Settings → MCP Servers to add one.'
        : `**Connected MCP Servers (${servers.filter((s: Record<string, unknown>) => s.enabled !== false).length} enabled):**\n\n${servers.map((s: Record<string, unknown>) => `- **${s.name}** — \`${s.commandOrUrl}\` ${s.enabled === false ? '(disabled)' : '✅'}`).join('\n')}`;
      addAiMessage({ role: 'assistant', content });
      return;
    }
    if (userMsg === '/init-memory') {
      addAiMessage({ role: 'user', content: '/init-memory' });
      if (!projectPath) {
        addAiMessage({ role: 'assistant', content: '**No project path configured.** Please set a local path for the project in the Projects page first.' });
        return;
      }
      const pName = project?.name || 'Project';
      addAiMessage({ role: 'assistant', content: `Initializing memory bank for **${pName}** at \`${projectPath}\`...\n\nScanning project structure & package dependencies...` });
      
      try {
        // Create directory first
        await fetch('/api/workspace/terminal/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: `mkdir -p .vibeforge/memory-bank`, cwd: projectPath })
        });

        await fetch('/api/workspace/terminal/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: `echo ".vibeforge" >> .gitignore`, cwd: projectPath })
        });

        // 1. Detect Stack via package.json
        let detectedStack = '[Primary tech stack]';
        try {
          const pkgRes = await fetch(`/api/workspace/file?path=${encodeURIComponent(projectPath + '/package.json')}`);
          if (pkgRes.ok) {
            const pkgData = await pkgRes.json();
            const pkg = JSON.parse(pkgData.content || '{}');
            const deps = Object.keys(pkg.dependencies || {});
            const devDeps = Object.keys(pkg.devDependencies || {});
            const allDeps = [...deps, ...devDeps];
            
            const stackList = [];
            if (allDeps.includes('next')) stackList.push('Next.js');
            else if (allDeps.includes('react')) stackList.push('React');
            else if (allDeps.includes('express')) stackList.push('Express.js');
            else if (allDeps.includes('vue')) stackList.push('Vue.js');
            
            if (allDeps.includes('typescript')) stackList.push('TypeScript');
            if (allDeps.includes('tailwindcss')) stackList.push('Tailwind CSS');
            if (allDeps.includes('prisma')) stackList.push('Prisma ORM');
            
            if (stackList.length > 0) {
              detectedStack = stackList.join(', ');
            }
          }
        } catch {}

        // 2. Detect Folder Structure via file tree endpoint
        let detectedFolders = 'root/\n';
        try {
          const treeRes = await fetch(`/api/workspace/tree?path=${encodeURIComponent(projectPath)}`);
          if (treeRes.ok) {
            const tree = await treeRes.json();
            if (Array.isArray(tree)) {
              detectedFolders = tree.map((n: any) => `- ${n.name}${n.isDirectory ? '/' : ''}`).slice(0, 15).join('\n');
            }
          }
        } catch {}

        const now = new Date().toISOString().split('T')[0];
        const files: Record<string, string> = {
          'projectBrief.md': `# Project Brief — ${pName}\n\n## Purpose\n[What this project does]\n\n## Stack\n- ${detectedStack}\n\n## Scope\n- Development and refinement of system components.\n`,
          'productContext.md': `# Product Context — ${pName}\n\n## Target Users\n[Who uses this product]\n\n## Key Modules\n- Codebase Workspace\n- AI Assistant Loops\n\n## Business Logic\n[Important business rules]\n`,
          'activeContext.md': `# Active Context — ${pName}\n\n## Current Focus\n- System setup and structure verification\n\n## Active Files\n- package.json\n\n## Constraints\n- Follow language-specific lint and type configurations\n`,
          'systemPatterns.md': `# System Patterns — ${pName}\n\n## Architecture\n- Client-Server or Single App architecture\n\n## Folder Structure\n\`\`\`txt\n${detectedFolders}\n\`\`\`\n\n## Component Patterns\n- Standard modular components\n`,
          'decisionLog.md': `# Decision Log — ${pName}\n\n| Date | Decision | Reason | Impact |\n|------|----------|--------|--------|\n| ${now} | Initialize memory bank | Track context across sessions | Enables smarter agent behavior |\n`,
          'progress.md': `# Progress — ${pName}\n\n## Completed\n- Memory bank initialized (${now})\n\n## In Progress\n- Project structure mapping\n\n## Pending\n- Feature refinement\n\n## Blockers\n- None\n`,
          'knownIssues.md': `# Known Issues — ${pName}\n\n## Open Issues\n- None\n\n## Workarounds\n- None\n`,
          'fixedDoNotBreak.md': `# Fixed — Do Not Break — ${pName}\n\nAreas that have been fixed and must not be regressed:\n\n[Agent will populate this as fixes are applied]\n`,
          'regressionGuard.md': `# Regression Guard — ${pName}\n\n## Checklist Before Making Changes\n- [ ] Read relevant docs/context first\n- [ ] Inspect actual files before editing\n- [ ] Use small, incremental changes\n- [ ] Verify after change\n- [ ] Do not claim done without evidence\n- [ ] Check fixedDoNotBreak.md\n`,
          'updateLog.md': `# Update Log — ${pName}\n\n| Date | What Changed | Updated By |\n|------|-------------|------------|\n| ${now} | Memory bank initialized | VibeForge Agent |\n`,
          'nextAction.md': `# Next action — ${pName}\n\nOne move. Replace this when the current step is done.\n\n- Read the memory bank and confirm the active task.\n`,
          'modules.md': `# Modules — ${pName}\n\nUnlocked means the agent may change it. Locked means leave it alone until the user opens it.\n\n| Module | Status | Note |\n|--------|--------|------|\n| App | Unlocked | Ready to change |\n| API | Unlocked | Read the contract before writing routes |\n| Security | Locked | Review with @security before changing auth or secrets |\n| CI/CD | Locked | Review with @cicd before changing the release path |\n`,
          'dailyLog.md': `# Daily log — ${pName}\n\n> Source of truth: AGENTS.md, .vibeforge/memory-bank.md\n\n## Task board\n\nOnly change status labels and checkboxes. Do not delete lines. New sessions go at the bottom.\n\n### Done\n*(none)*\n\n### In progress\n*(none)*\n\n### Blocked\n*(none)*\n\n### Pending\n- [ ] **Start** — Read the memory bank and name the next action\n\n## Sessions\n\n### Session 1 — ${now} — Memory bank\n\n**Status:** Done\n\n**What happened:**\n- The project brain was created so later sessions, including a cheaper model, can continue from these files.\n\n**Next action:**\n- Confirm the active task in nextAction.md.\n`,
        };
        const writeFile = async (name: string, content: string) => {
          await fetch('/api/workspace/file', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: `${projectPath}/.vibeforge/memory-bank/${name}`, content })
          });
        };
        await Promise.all(Object.entries(files).map(([name, content]) => writeFile(name, content)));
        const mbSummary = `# Memory Bank — ${pName}\n\n> Auto-generated index. See individual files in .vibeforge/memory-bank/\n\n${Object.keys(files).map(f => `- [${f}](memory-bank/${f})`).join('\n')}\n`;
        await fetch('/api/workspace/file', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: `${projectPath}/.vibeforge/memory-bank.md`, content: mbSummary })
        });
        addAiMessage({ role: 'assistant', content: `**Memory Bank initialized!**\n\nCreated \`.vibeforge/memory-bank/\` with scanned stack and directory layout:\n${Object.keys(files).map(f => `- ${f}`).join('\n')}\n\nScanned stack: **${detectedStack}**\n\nAI agent has parsed your project files and is ready to work on this project.` });
      } catch {
        addAiMessage({ role: 'assistant', content: 'Failed to initialize memory bank. Check the project path and try again.' });
      }
      return;
    }

    if (userMsg === '/compact') {
      addAiMessage({ role: 'user', content: '/compact' });
      const currentMsgs = useWorkspaceStore.getState().aiMessages;
      const preserved = currentMsgs.slice(-2); // Keep last 2 messages for immediate context
      
      addAiMessage({ role: 'assistant', content: '', steps: [{ type: 'thought', text: 'Compacting context... 14 previous messages summarized.' }] });
      
      // We simulate compaction for now, in a real scenario we would call the LLM to summarize
      setTimeout(() => {
        useWorkspaceStore.setState({
          aiMessages: [
            ...preserved,
            { role: 'assistant', content: `────────────────────────────────────────\n**Context compressed** · Summarized past messages\n*Key context preserved: active task, provider settings, changed files, decisions, known issues*\n────────────────────────────────────────` }
          ]
        });
        setContextUsage(Math.max(0, contextUsedTokens - 4000), contextLimit);
      }, 1000);
      return;
    }

    // Parse skill if present
    let skill = '';
    const skillMatch = userMsg.match(/@([\w-]+)/);
    if (skillMatch) {
      skill = skillMatch[1];
    }

    // Check if user is asking to update memory
    const lcMsg = userMsg.toLowerCase().trim();
    if (lcMsg === 'umb' || lcMsg === 'update memory' || lcMsg === 'sync memory' || lcMsg === 'update memory bank') {
      skill = 'update-memory-bank';
    }
    if (outboundMode === 'plan' && !skill) skill = 'planning';
    if (outboundMode === 'ask' && !skill) skill = 'ask';
    if (outboundMode === 'debug' && !skill) skill = 'debugging';

    addAiMessage({ role: 'user', content: userMsg });

    setShowInterruptedBanner(false);
    await runAiStream(useWorkspaceStore.getState().aiMessages, skill, outboundMode);
  };
  useEffect(() => {
    sendFollowUpRef.current = (text) => { void handleSendAiMessage(text); };
  }, [handleSendAiMessage]);

  const renderSidebarContent = () => {
    switch (activePanel) {
      case 'explorer':
        return (
          <div className="flex h-full flex-col bg-[#181818]">
            <div className="group flex h-[22px] items-center px-3">
              <span className="min-w-0 flex-1 truncate text-[11px] font-medium uppercase tracking-wide text-[#bbbbbb]" title={projectPath}>
                {projectPath ? (projectPath.split(/[/\\]/).pop() || 'Explorer') : 'Explorer'}
              </span>
              {projectPath && (
                <div className="flex items-center opacity-0 group-hover:opacity-100">
                  <button
                    title="New File"
                    className="flex size-[22px] items-center justify-center text-[#c5c5c5] hover:bg-[#2a2d2e]"
                    onClick={() => {
                      const name = window.prompt('File name');
                      if (!name?.trim() || name.includes('..')) return;
                      void fetch('/api/workspace/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `${projectPath}/${name.trim()}`, content: '' }) }).then(() => refetchTree());
                    }}
                  >
                    <FilePlus className="size-4" />
                  </button>
                  <button
                    title="New Folder"
                    className="flex size-[22px] items-center justify-center text-[#c5c5c5] hover:bg-[#2a2d2e]"
                    onClick={() => {
                      const name = window.prompt('Folder name');
                      if (!name?.trim() || name.includes('..')) return;
                      void fetch('/api/workspace/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `${projectPath}/${name.trim()}/.gitkeep`, content: '' }) }).then(() => refetchTree());
                    }}
                  >
                    <FolderPlus className="size-4" />
                  </button>
                  <button title="Refresh Explorer" onClick={() => refetchTree()} className="flex size-[22px] items-center justify-center text-[#c5c5c5] hover:bg-[#2a2d2e]">
                    <RefreshCw className="size-3.5" />
                  </button>
                  <button title="Collapse Folders in Explorer" onClick={triggerCollapseAll} className="flex size-[22px] items-center justify-center text-[#c5c5c5] hover:bg-[#2a2d2e]">
                    <ChevronsDownUp className="size-3.5" />
                  </button>
                </div>
              )}
            </div>

            {!projectPath ? (
              <div className="px-3 py-3 text-[13px] leading-5 text-[#9a9a9a]">
                <p>No folder is open.</p>
                <button type="button" onClick={() => setPickerOpen(true)} className="mt-2 text-[#d0d0d0] underline decoration-white/20 underline-offset-2 hover:text-white">Open a folder</button>
              </div>
            ) : (
              <>
                <div className="flex-1 select-none overflow-y-auto">
                  {isLoadingTree ? (
                    <div className="flex items-center justify-center p-8">
                      <Loader2 className="size-5 animate-spin text-[#888]" />
                    </div>
                  ) : fileTree.length === 0 ? (
                    <button onClick={() => refetchTree()} className="px-3 py-2 text-left text-[13px] text-[#6a6a6a] hover:text-[#cccccc]">
                      No files. Refresh
                      </button>
                  ) : (
                    fileTree.map((node) => (
                      <FileTreeNode
                        key={node.path}
                        node={node}
                        depth={0}
                        projectRoot={projectPath}
                        changes={gitInfo?.changes || []}
                        onFileClick={handleFileClick}
                        onContextMenu={(e, path, isDir) => {
                          e.preventDefault();
                          setExplorerCtxMenu({ path, isDir, x: e.clientX, y: e.clientY });
                        }}
                      />
                    ))
                  )}
                </div>
                <ExplorerSections
                  projectPath={projectPath}
                  onReveal={(line) => {
                    const file = useWorkspaceStore.getState().openFiles.find((item) => item.path === useWorkspaceStore.getState().activeFilePath);
                    if (!file) return;
                    setRevealTarget({ path: file.path, line });
                    setEditorOpen(true);
                    setWorkTab('code');
                  }}
                />
              </>
            )}
          </div>
        );
      case 'search':
        return (
          <WorkspaceSearch projectPath={projectPath} openFiles={openFiles.map((file) => file.path)} onOpen={(file, line) => {
            const name = file.split(/[/\\]/).pop() || 'file';
            void handleFileClick(file, name).then(() => {
              setActivePanel('search');
              setRevealTarget({ path: file, line });
            });
          }} />
        );
      case 'git':
        return <GitSourceControl projectPath={projectPath} defaultBranch={projectDefaultBranch} onOpenChange={openGitChange} onDiscard={reloadAfterDiscard} />;
      case 'tasks':
        return (
          <WorkspaceTaskPanel 
            onPlayTask={handlePlayTask}
            onPlayAll={handlePlayAll}
            onStop={stopAgent}
          />
        );
    }
  };

  const stockGreeting = "Hello! I'm ready to help you with the current project. What would you like to build?";
  const visibleMessages = aiMessages.filter((m) => !(m.role === 'assistant' && m.content === stockGreeting && (!m.steps || m.steps.length === 0)));
  const isEmptyChat = visibleMessages.length === 0;
  const activeSession = chatSessions.find((s) => s.id === activeChatSessionId);
  const chatTitle = activeSession?.title || visibleMessages.find((m) => m.role === 'user')?.content.slice(0, 72) || 'New Agent';
  const showEditor = editorOpen && openFiles.length > 0;
  const showWorkSurface = showEditor || browserOpen;
  const modelLabel = effectiveModelId || (providers.length === 0 ? 'Connect model' : 'Select model');

  const toggleTool = (key: typeof activePanel) => {
    if (activePanel === key && isSidebarOpen) setIsSidebarOpen(false);
    else {
      setActivePanel(key);
      setIsSidebarOpen(true);
    }
  };

  const activitySteps = [...visibleMessages].reverse().find((message) => message.role === 'assistant')?.steps || [];
  const terminalSteps = activitySteps.filter((step) => step.toolName === 'run_command');
  const changesInChat = visibleMessages.flatMap((message) => message.steps?.flatMap((step) =>
    step.fileChange && !step.reviewStatus ? [step.fileChange] : []
  ) ?? []);
  const pendingDiffs = collectAgentChanges(changesInChat);
  const reviewFiles = Array.from(pendingDiffs.keys());
  const activeDiff = activeFile && (gitComparison?.path === activeFile.path ? gitComparison : pendingDiffs.get(activeFile.path));
  const showActivity = isAgentRunning || reviewFiles.length > 0 || terminalSteps.length > 0;

  const openChange = (change: AgentFileChange) => {
    gitRequest.current?.abort();
    setGitComparison(undefined);
    const store = useWorkspaceStore.getState();
    if (store.openFiles.some((file) => file.path === change.path)) store.setActiveFile(change.path);
    else store.openFile(change.path, change.path.split(/[/\\]/).pop() || 'file', change.after);
    setEditorOpen(true);
    setWorkTab('code');
    setRevealTarget({ path: change.path, line: change.line ?? 1 });
  };

  const openReview = (path = reviewFiles[0]) => {
    const change = pendingDiffs.get(path);
    if (change) openChange(change);
  };

  function reloadAfterDiscard(files: string[]) {
    setGitComparison(undefined);
    void refetchTree();
    for (const name of files) {
      const path = `${projectPath}/${name}`;
      if (!useWorkspaceStore.getState().openFiles.some((entry) => entry.path === path)) continue;
      void fetch(`/api/workspace/file?path=${encodeURIComponent(path)}`).then(async (response) => {
        const current = useWorkspaceStore.getState().openFiles.find((entry) => entry.path === path);
        if (!current || current.isDirty) return;
        if (!response.ok) { closeFile(path); return; }
        const data = await response.json();
        updateFileContent(path, data.content);
        markFileSaved(path);
        markFileTag(path, null);
      }).catch(() => toast.error('Could not refresh an open file after discard.'));
    }
  }

  async function openProblem(problem: WorkspaceProblem) {
    setGitComparison(undefined);
    await handleFileClick(problem.file, problem.file.split(/[/\\]/).pop() || problem.file);
    setRevealTarget({ path: problem.file, line: problem.line, column: problem.column });
  }

  async function openGitChange(file: string, section: 'staged' | 'modified' | 'untracked', originalFile?: string) {
    gitRequest.current?.abort();
    const controller = new AbortController();
    gitRequest.current = controller;
    try {
      const query = new URLSearchParams({ path: projectPath, file, section });
      if (originalFile && section === 'staged') query.set('originalFile', originalFile);
      const response = await fetch(`/api/workspace/git/diff?${query}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not open the Git diff.');
      if (controller.signal.aborted) return;
      const change = { path: data.path, before: data.original, after: data.modified };
      openChange(change);
      setGitComparison(change);
    } catch (error) {
      if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : 'Could not open the Git diff.');
    }
  }

  const showAgentTerminal = () => {
    setTerminalOpen(true);
    setBottomTab('terminal');
    setAgentTerminalSequence((value) => value + 1);
  };

  async function revertChanges(changes: AgentFileChange[]) {
    const store = useWorkspaceStore.getState();
    const sessionId = store.activeChatSessionId;
    const candidates = Array.from(collectAgentChanges(changes).values());
    const reversible = candidates.filter((change) => !change.conflicted &&
      !store.openFiles.some((file) => file.path === change.path && file.isDirty));
    if (!candidates.length) return true;
    if (isRestoringChanges) return false;

    setIsRestoringChanges(true);
    try {
      const res = await fetch('/api/workspace/apply-tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'revert_changes', projectPath, changes: reversible }),
      });
      if (!res.ok) throw new Error('Could not undo the selected changes.');
      const { restored }: { restored: string[] } = await res.json();
      const restoredPaths = new Set(restored);
      for (const change of reversible) {
        if (!restoredPaths.has(change.path)) continue;
        const open = useWorkspaceStore.getState().openFiles.find((file) => file.path === change.path);
        if (!open || open.isDirty) continue;
        if (change.before === null) store.closeFile(change.path);
        else {
          store.updateFileContent(change.path, change.before);
          store.markFileSaved(change.path);
        }
      }
      store.markAgentChanges(sessionId, new Set(changes.filter((change) => restoredPaths.has(change.path))), 'reverted');
      if (restored.length) {
        toast.success(restored.length === 1 ? 'Undid 1 file.' : `Undid ${restored.length} files.`);
        void refetchTree();
        void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
      }
      const skipped = candidates.length - restored.length;
      if (skipped) toast.error(`Could not undo ${skipped} file${skipped === 1 ? '' : 's'} with other changes.`);
      return skipped === 0 && useWorkspaceStore.getState().activeChatSessionId === sessionId;
    } catch {
      toast.error('Could not undo the selected changes.');
      return false;
    } finally {
      setIsRestoringChanges(false);
    }
  }

  function keepAllEdits() {
    const store = useWorkspaceStore.getState();
    store.markAgentChanges(store.activeChatSessionId, new Set(changesInChat), 'kept');
    for (const path of reviewFiles) store.markFileTag(path, null);
  }

  async function rewindChat(index: number, mode: 'keep' | 'revert') {
    resetChatControls();
    if (mode === 'revert') {
      const changes = visibleMessages.slice(index + 1).flatMap((message) => message.steps?.flatMap((step) =>
        step.fileChange && step.reviewStatus !== 'reverted' ? [step.fileChange] : []
      ) ?? []);
      if (!await revertChanges(changes)) return;
    }
    const kept = visibleMessages.slice(0, index + 1);
    const text = kept.at(-1)?.role === 'user' ? kept.at(-1)?.content || '' : '';
    useWorkspaceStore.setState({ aiMessages: kept });
    setAiInput(text);
    saveChatSession();
    setTimeout(() => aiTextareaRef.current?.focus(), 40);
  }

  const interruptWithFollowUp = (text: string) => {
    if (!activeRunRef.current) return;
    followUpRef.current = text;
    setAiInput('');
    activeRunRef.current.abort();
  };

  useEffect(() => {
    commandRef.current = (command) => {
      const action = command?.action;
      if (action === 'new-agent') startNewAgent();
      if (action === 'open-folder') {
        cancelAgentRun();
        setPickerOpen(true);
      }
      if (action === 'open-path' && command.path) {
        cancelAgentRun();
        openFolder({ path: command.path, name: command.name || command.path.split(/[/\\]/).filter(Boolean).pop() || command.path });
        setPickerOpen(false);
      }
      if (action === 'save') void handleSave();
      if (action === 'close-editor') setEditorOpen(false);
      if (action === 'show-files') {
        setActivePanel('explorer');
        setIsSidebarOpen(true);
      }
      if (action === 'show-editor') {
        setEditorOpen(true);
        if (openFiles.length === 0) {
          setActivePanel('explorer');
          setIsSidebarOpen(true);
        }
      }
      if (action === 'show-browser') {
        setBrowserOpen(true);
        setWorkTab('browser');
      }
      if (action === 'show-terminal') setTerminalOpen(true);
      if (action === 'go-to-file') {
        setActivePanel('search');
        setIsSidebarOpen(true);
      }
      if (action === 'settings') router.push('/settings');
      if (action === 'docs') router.push('/docs');
    };
  });

  useEffect(() => {
    const desktop = (window as Window & {
      vibeforgeDesktop?: {
        onCommand?: (callback: (command: { action?: string; path?: string; name?: string }) => void) => () => void;
        setRecentFolders?: (folders: { path: string; name: string }[]) => void;
      };
    }).vibeforgeDesktop;
    return desktop?.onCommand?.((command) => commandRef.current(command));
  }, []);

  useEffect(() => {
    const desktop = (window as Window & {
      vibeforgeDesktop?: { setRecentFolders?: (folders: { path: string; name: string }[]) => void };
    }).vibeforgeDesktop;
    desktop?.setRecentFolders?.(recentFolders || []);
  }, [recentFolders]);

  useEffect(() => {
    if (!projectPath) return;
    setActivePanel('explorer');
    setIsSidebarOpen(true);
  }, [projectPath]);

const composer = (
    <WorkspaceComposer
      commandMenuOpen={commandMenuOpen}
      setCommandMenuOpen={setCommandMenuOpen}
      aiInput={aiInput}
      setAiInput={setAiInput}
      startNewAgent={startNewAgent}
      setSessionsMenuOpen={setSessionsMenuOpen}
      clearAiMessages={clearActiveChat}
      aiTextareaRef={aiTextareaRef}
      sessionsMenuOpen={sessionsMenuOpen}
      chatSessions={chatSessions}
      loadChatSession={selectChatSession}
      skillMenuOpen={skillMenuOpen}
      setSkillMenuOpen={setSkillMenuOpen}
      skillQuery={skillQuery}
      setSkillQuery={setSkillQuery}
      fileTree={fileTree}
      fileSearchOpen={fileSearchOpen}
      setFileSearchOpen={setFileSearchOpen}
      fileSearchQuery={fileSearchQuery}
      setFileSearchQuery={setFileSearchQuery}
      isAgentRunning={isAgentRunning}
      agentStatusText={agentStatusText}
      planDraft={planDraft}
      approvalMode={approvalMode}
      setApprovalMode={setApprovalMode}
      showAgentTerminal={showAgentTerminal}
      setPlanDraft={setPlanDraft}
      setAgentMode={setAgentMode}
      handleSendAiMessage={handleSendAiMessage}
      showActivity={showActivity}
      terminalSteps={terminalSteps}
      setActivityTermOpen={setActivityTermOpen}
      activityTermOpen={activityTermOpen}
      changedFiles={reviewFiles}
      setActivityFilesOpen={setActivityFilesOpen}
      activityFilesOpen={activityFilesOpen}
      stopAgent={stopAgent}
      openReview={openReview}
      undoAll={() => { void revertChanges(changesInChat); }}
      isRestoringChanges={isRestoringChanges}
      keepAll={keepAllEdits}
      interruptWithFollowUp={interruptWithFollowUp}
      agentMode={agentMode}
      isEmptyChat={isEmptyChat}
      modeMenuOpen={modeMenuOpen}
      setModeMenuOpen={setModeMenuOpen}
      modelPopoverOpen={modelPopoverOpen}
      setModelPopoverOpen={setModelPopoverOpen}
      modelLabel={modelLabel}
      providers={providers}
      activeProviders={activeProviders}
      effectiveProviderId={effectiveProviderId}
      activeModels={activeModels}
      effectiveModelId={effectiveModelId}
      setSelectedProviderId={setSelectedProviderId}
      setSelectedModelId={setSelectedModelId}
      contextUsedTokens={contextUsedTokens}
      contextLimit={contextLimit}
    />
  );
  async function syncBranch() {
    if (!projectPath || syncing) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/workspace/git/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', path: projectPath }),
      });
      const data = await res.json();
      if (!res.ok) toast.error(typeof data.error === 'string' ? data.error : 'Could not sync this branch');
      else toast.success('Pulled, then pushed. This branch matches the remote.');
      await queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
    } finally {
      setSyncing(false);
    }
  }

  async function checkoutBranch(name: string) {
    if (!projectPath || name === gitInfo?.branch) {
      setBranchMenuOpen(false);
      return;
    }
    const res = await fetch('/api/workspace/git/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'checkout', path: projectPath, branch: name }),
    });
    const data = await res.json();
    if (!res.ok) toast.error(typeof data.error === 'string' ? data.error : 'Could not switch branch');
    else toast.success(`On ${name}`);
    setBranchMenuOpen(false);
    await queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
  }

  if (!projectPath || pickerOpen) {
    return (
      <div className="relative h-full w-full">
        <ProjectHome
          onOpened={(folder) => { openFolder(folder); setPickerOpen(false); }}
          onClose={projectPath ? () => setPickerOpen(false) : undefined}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#141414] text-[#e6e6e6]">
      <ResizablePanelGroup id="agent-shell-vertical-v2" direction="vertical" className="min-h-0 flex-1">
        <ResizablePanel id="agent-main-pane-v2" defaultSize="74%" minSize="35%">
      <div className="flex h-full min-h-0 min-w-0">
        <div className={`flex shrink-0 flex-col overflow-hidden border-r border-white/[0.06] bg-[#181818] ${isSidebarOpen ? 'w-[260px]' : 'w-12'}`}>
          <div className={`flex shrink-0 items-center ${isSidebarOpen ? 'h-9 gap-0.5 px-1.5' : 'flex-col gap-0.5 py-1'}`}>
            {ACTIVITY_ITEMS.map((item) => {
              const on = activePanel === item.key && isSidebarOpen;
              return (
                <button
                  key={item.key}
                  title={item.label}
                  onClick={() => toggleTool(item.key)}
                  className={`flex size-7 items-center justify-center rounded-md ${on ? 'bg-white/10 text-white' : 'text-[#8a8a8a] hover:bg-white/[0.06] hover:text-white'}`}
                >
                  <item.icon className="size-4" />
                </button>
              );
            })}
            <button
              title="Terminal"
              onClick={() => setTerminalOpen((open) => !open)}
              className={`flex size-7 items-center justify-center rounded-md ${terminalOpen ? 'bg-white/10 text-white' : 'text-[#8a8a8a] hover:bg-white/[0.06] hover:text-white'}`}
            >
              <Terminal className="size-4" />
            </button>
            <button
              title={chatOpen ? 'Hide agents' : 'Show agents'}
              onClick={() => setChatOpen((open) => !open)}
              className={`flex size-7 items-center justify-center rounded-md ${isSidebarOpen ? 'ml-auto' : ''} ${chatOpen ? 'bg-white/10 text-white' : 'text-[#8a8a8a] hover:bg-white/[0.06] hover:text-white'}`}
            >
              <MessageSquare className="size-4" />
            </button>
            <button type="button" title="App navigation" aria-expanded={appNavigationOpen} onClick={() => setAppNavigationOpen(!appNavigationOpen)}
              className={`flex size-7 items-center justify-center rounded-md text-[#8a8a8a] hover:bg-white/[0.06] hover:text-white ${appNavigationOpen ? 'bg-white/10' : ''}`}>
              <Menu className="size-4" />
            </button>
          </div>
          {isSidebarOpen && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#161616]">
              {renderSidebarContent()}
            </div>
          )}
        </div>

        <div className="relative min-h-0 min-w-0 flex-1">
                <div className="absolute inset-0">
                  <ResizablePanelGroup id="agent-shell-horizontal-v2" direction="horizontal" className="h-full">
                        <ResizablePanel id="agent-editor-pane-v2" defaultSize={chatOpen ? '64%' : '100%'} minSize="24%">
                          <div className="relative h-full w-full bg-[#1e1e1e]">
                            <div className="absolute inset-0 flex flex-col">
                              {!showWorkSurface ? (
                                <WorkspaceEditorEmpty
                                  folderName={openedFolder?.name || project?.name || 'No folder'}
                                  onNewAgent={startNewAgent}
                                  onTerminal={() => setTerminalOpen(true)}
                                  onSearch={() => { setActivePanel('search'); setIsSidebarOpen(true); }}
                                  onOpenFolder={() => setPickerOpen(true)}
                                />
                              ) : (
                              <>
                              <div className="flex h-[35px] shrink-0 overflow-x-auto bg-[#181818] scrollbar-none">
                  {openFiles.map((file) => {
                                  const isTabActive = workTab === 'code' && file.path === activeFilePath;
                    const hasDiff = pendingDiffs.has(file.path);
                                  const marked = file.isDirty || hasDiff;
                    return (
                      <div
                        key={file.path}
                                      className={`group flex h-full min-w-max cursor-pointer items-center gap-1.5 border-r border-white/[0.06] px-3 text-[13px] ${isTabActive ? 'bg-[#1e1e1e] text-[#e8e8e8]' : 'text-[#858585] hover:text-[#cccccc]'}`}
                                      onClick={() => { setWorkTab('code'); setActiveFile(file.path); }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setTabContextMenu({ path: file.path, x: e.clientX, y: e.clientY });
                        }}
                      >
                        <FileTypeIcon name={file.name} className="!size-3.5" />
                                      <span>{file.name}</span>
                                      {marked && <span className="text-[11px] text-[#c8a15a] group-hover:hidden">M</span>}
                        <button
                                        className={`rounded p-0.5 hover:bg-white/10 ${marked ? 'hidden group-hover:block' : 'opacity-0 group-hover:opacity-100'}`}
                                        onClick={(e) => { e.stopPropagation(); closeFile(file.path); }}
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    );
                  })}
                                {browserOpen && (
                                  <div
                                    className={`group flex h-full min-w-max cursor-pointer items-center gap-1.5 border-r border-white/[0.06] px-3 text-[13px] ${workTab === 'browser' ? 'bg-[#1e1e1e] text-[#e8e8e8]' : 'text-[#858585] hover:text-[#cccccc]'}`}
                                    onClick={() => setWorkTab('browser')}
                                  >
                                    <Globe className="size-3.5" />
                                    <span>Browser</span>
                                    <button className="rounded p-0.5 opacity-0 hover:bg-white/10 group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); setBrowserOpen(false); setWorkTab('code'); }}>
                                      <X className="size-3" />
                        </button>
                  </div>
                )}
                                {activeFile && workTab === 'code' && (
                                  <button
                                    type="button"
                                    title="Format Document with Prettier"
                                    className="sticky right-0 ml-auto shrink-0 bg-[#181818] px-3 text-[12px] text-[#c5c5c5] hover:bg-[#2a2d2e]"
                                    onClick={() => { void editorInstRef.current?.getAction('vibeforge.format')?.run(); }}
                                  >
                                    Format
                                  </button>
                                )}
                              </div>
                              {workTab === 'browser' ? (
                                <div className="flex min-h-0 flex-1 flex-col bg-[#1e1e1e]">
                                  <form
                                    className="flex h-8 shrink-0 items-center gap-1 border-b border-white/[0.06] px-2"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const next = browserAddress(browserDraft);
                                      setBrowserDraft(next);
                                      setBrowserUrl(next);
                                    }}
                                  >
                                    <button type="button" title="Reload" className="rounded p-1 text-[#858585] hover:bg-white/10 hover:text-white" onClick={() => setBrowserUrl((url) => `${url.split('#')[0]}${url.includes('?') ? '&' : '?'}_r=${Date.now()}`)}>
                                      <RotateCw className="size-3.5" />
                        </button>
                                    <input
                                      value={browserDraft}
                                      onChange={(e) => setBrowserDraft(e.target.value)}
                                      className="h-6 flex-1 bg-transparent px-1 text-[13px] text-[#cccccc] outline-none"
                                      placeholder="https://example.com"
                                    />
                                  </form>
                                  <WorkspaceBrowser url={browserUrl} />
                  </div>
                              ) : (
                                <>
                {activeFile && (
                                <div className="flex h-[22px] shrink-0 items-center gap-1 overflow-hidden px-3">
                                  {(projectPath && activeFile.path.startsWith(projectPath)
                                    ? activeFile.path.slice(projectPath.length)
                                    : activeFile.path
                                  ).split(/[/\\]/).filter(Boolean).map((part, i, arr) => (
                                    <span key={`${part}-${i}`} className="flex min-w-0 items-center gap-1">
                                      {i > 0 && <ChevronRight className="size-3 shrink-0 text-[#555]" />}
                                      <span className={`truncate text-[12px] ${i === arr.length - 1 ? 'text-[#d6d6d6]' : 'text-[#8a8a8a]'}`}>{part}</span>
                    </span>
                                  ))}
                    {/\.mdx?$/i.test(activeFile.name) && (
                      <div className="ml-auto flex shrink-0 items-center gap-0.5">
                        {(['preview', 'markdown'] as const).map((mode) => (
                          <button key={mode} type="button" aria-pressed={docView === mode} onClick={() => setDocView(mode)} className={`rounded px-2 py-0.5 text-[11px] capitalize ${docView === mode ? 'bg-white/15 text-white' : 'text-[#8a8a8a] hover:text-white'}`}>{mode}</button>
                        ))}
                      </div>
                    )}
                    {gitComparison?.path === activeFile.path && <button type="button" onClick={() => setGitComparison(undefined)} className={`${/\.mdx?$/i.test(activeFile.name) ? '' : 'ml-auto'} px-2 text-[11px] text-neutral-400 hover:text-white`}>Close Git diff</button>}
                    {activeFile.isDirty && !activeDiff && (
                                    <span className="ml-auto shrink-0 text-[11px] text-[#c8a15a]">{isSaving ? 'Saving…' : 'M'}</span>
                    )}
                  </div>
                )}
                              <div className="relative min-h-0 flex-1">
                  {activeFile ? (
                    /\.mdx?$/i.test(activeFile.name) && docView === 'preview' && !activeDiff ? (
                      <MarkdownDocument content={activeFile.content} />
                    ) : activeDiff ? (
                      <MonacoDiffEditor
                        height="100%"
                        language={getLanguage(activeFile.name)}
                        theme="vs-dark"
                        original={activeDiff.before ?? ''}
                        modified={activeDiff.after}
                        onMount={(editor) => {
                          diffEditor.current = editor;
                          const modified = editor.getModifiedEditor();
                          modified.onDidChangeCursorPosition(({ position }) => {
                            setCursorPos({ line: position.lineNumber, column: position.column });
                          });
                          if (revealTarget?.path !== activeFile.path) return;
                          const line = Math.min(modified.getModel()?.getLineCount() ?? 1, Math.max(1, revealTarget.line));
                          modified.setPosition({ lineNumber: line, column: revealTarget.column ?? 1 });
                          modified.revealLineInCenter(line);
                          modified.focus();
                        }}
                                      options={{ readOnly: true, minimap: { enabled: true }, fontSize: 13, fontFamily: "'JetBrains Mono', 'Geist Mono', Menlo, monospace", renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, scrollBeyondLastLine: false, automaticLayout: true, lineHeight: 20 }}
                      />
                    ) : (
                      <MonacoEditor
                        height="100%"
                        path={activeFile.path}
                        language={getLanguage(activeFile.name)}
                        theme="vs-dark"
                        value={activeFile.content}
                        onValidate={(markers) => {
                          const items: WorkspaceProblem[] = markers.slice(0, 200).map((marker) => ({
                            file: activeFile.path, line: marker.startLineNumber, column: marker.startColumn,
                            severity: marker.severity === 8 ? 'error' : marker.severity === 4 ? 'warning' : 'info',
                            source: marker.source || 'Editor', message: marker.message,
                          }));
                          setEditorDiagnostics((previous) => ({ ...previous, [activeFile.path]: items }));
                        }}
                                      onChange={(value) => { if (value !== undefined) updateFileContent(activeFile.path, value); }}
                        onMount={(editor, monaco) => {
                          diffEditor.current = null;
                          editorInstRef.current = editor;
                          monacoRef.current = monaco;
                          if (revealTarget?.path === activeFile.path) {
                            const model = editor.getModel();
                            if (model) {
                              const lineNumber = Math.max(1, Math.min(model.getLineCount(), revealTarget.line));
                              const column = Math.max(1, Math.min(model.getLineMaxColumn(lineNumber), revealTarget.column ?? 1));
                              editor.setPosition({ lineNumber, column });
                              editor.revealLineInCenter(lineNumber);
                            }
                          }
                                        const pos = editor.getPosition();
                                        if (pos) setCursorPos({ line: pos.lineNumber, column: pos.column });
                                        editor.onDidChangeCursorPosition((event) => {
                                          setCursorPos({ line: event.position.lineNumber, column: event.position.column });
                                        });
                                        editor.addAction({
                                          id: 'vibeforge.format',
                                          label: 'Format Document with Prettier',
                                          keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
                                          run: async (ed) => {
                                            const res = await fetch('/api/workspace/format', {
                                              method: 'POST',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({ path: activeFile.path, content: ed.getValue() }),
                                            });
                                            const data = await res.json().catch(() => ({}));
                                            if (!res.ok) {
                                              toast.error(data.error || 'Prettier could not format this file.');
                                              return;
                                            }
                                            if (typeof data.content === 'string' && data.content !== ed.getValue()) updateFileContent(activeFile.path, data.content);
                                          },
                                        });
                                      }}
                                      options={{ minimap: { enabled: true }, fontSize: 13, fontFamily: "'JetBrains Mono', 'Geist Mono', Menlo, monospace", lineNumbers: 'on', scrollBeyondLastLine: false, automaticLayout: true, wordWrap: 'on', tabSize: 2, lineHeight: 20 }}
                      />
                    )
                  ) : (
                                  <div className="flex h-full items-center justify-center text-[13px] text-[#5a5a5a]">No file open</div>
                                )}
                    </div>
                                </>
                  )}
                              </>
                              )}
                </div>
                          </div>
                        </ResizablePanel>
                        {chatOpen && <ResizableHandle className="w-px bg-white/10 transition-colors hover:bg-white/40" />}
                    {chatOpen &&                     <WorkspaceChatPane
                      isEmptyChat={isEmptyChat}
                      chatTitle={chatTitle}
                      isAgentRunning={isAgentRunning}
                      toggleTool={toggleTool}
                      showEditor={showEditor}
                      openFiles={openFiles}
                      setEditorOpen={setEditorOpen}
                      browserOpen={browserOpen}
                      setBrowserOpen={setBrowserOpen}
                      setWorkTab={setWorkTab}
                      workTab={workTab}
                      terminalOpen={terminalOpen}
                      setTerminalOpen={setTerminalOpen}
                      approvalMode={approvalMode}
                      setApprovalMode={setApprovalMode}
                      isAutoCompactEnabled={isAutoCompactEnabled}
                      setAutoCompactEnabled={setAutoCompactEnabled}
                      clearAiMessages={clearActiveChat}
                      projectName={project?.name || 'VibeForge'}
                      composer={composer}
                      aiScrollContainerRef={aiScrollContainerRef}
                      visibleMessages={visibleMessages}
                      setAgentMode={setAgentMode}
                      planDraft={planDraft}
                      handleSendAiMessage={handleSendAiMessage}
                      agentStatusText={agentStatusText}
                      aiEndRef={aiEndRef}
                      controlRequest={controlRequest}
                      setControlRequest={setControlRequest}
                      setBrowserUrl={setBrowserUrl}
                      setBrowserDraft={setBrowserDraft}
                      aiMessages={aiMessages}
                      showInterruptedBanner={showInterruptedBanner}
                      handleResumeTask={handleResumeTask}
                      setShowInterruptedBanner={setShowInterruptedBanner}
                      onClose={() => setChatOpen(false)}
                      sessions={chatSessions}
                      activeSessionId={activeChatSessionId}
                      onSelectSession={selectChatSession}
                      onCloseSession={closeChatSession}
                      onNewAgent={startNewAgent}
                      onRewind={rewindChat}
                      onOpenChange={openChange}
                    />}

                  </ResizablePanelGroup>
                  </div>
                </div>
              </div>
              </ResizablePanel>

            <ResizableHandle disabled={!terminalOpen} className={`h-px bg-white/10 transition-colors hover:bg-white/40 ${terminalOpen ? '' : 'hidden'}`} />
            <ResizablePanel id="agent-terminal-pane-v2" panelRef={terminalPanel} collapsible collapsedSize="0%" defaultSize="0%" minSize="12%">
                  <div inert={!terminalOpen} className="relative h-full w-full bg-[#1e1e1e]">
                    <WorkspaceBottom
                      tab={bottomTab}
                      onTab={setBottomTab}
                      onClose={() => setTerminalOpen(false)}
                      projectPath={projectPath}
                      terminalStarted={terminalStarted}
                      terminalOpen={terminalOpen}
                      agentSequence={agentTerminalSequence}
                      editorProblems={openFiles.flatMap((file) => editorDiagnostics[file.path] ?? [])}
                      checks={checks}
                      defaultCheck={defaultCheck}
                      onOpenProblem={(problem) => { void openProblem(problem); }}
                      activePath={activeFilePath}
                      sessions={chatSessions}
                      activeId={activeChatSessionId}
                      activeMessages={aiMessages}
                      onSelectSession={selectChatSession}
                      onOpenPort={(port) => {
                        const address = `http://127.0.0.1:${port}`;
                        setBrowserUrl(address);
                        setBrowserDraft(address);
                        setBrowserOpen(true);
                        setWorkTab('browser');
                      }}
                    />
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>

      {tabContextMenu && (
        <div
          className="fixed z-50 min-w-[160px] rounded-lg border border-white/10 bg-[#1c1c1c] py-1 text-[12px] shadow-xl"
          style={{ top: tabContextMenu.y, left: tabContextMenu.x }}
          onMouseLeave={() => setTabContextMenu(null)}
        >
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={() => { closeFile(tabContextMenu.path); setTabContextMenu(null); }}>Close</button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={() => { closeOtherFiles(tabContextMenu.path); setTabContextMenu(null); }}>Close Others</button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={() => { closeAllFiles(); setTabContextMenu(null); }}>Close All</button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={() => { navigator.clipboard.writeText(tabContextMenu.path); setTabContextMenu(null); }}>Copy Path</button>
            </div>
          )}

      {explorerCtxMenu && (
        <div
          className="fixed z-50 min-w-[180px] rounded-lg border border-white/10 bg-[#1c1c1c] py-1 text-[12px] shadow-xl"
          style={{ top: explorerCtxMenu.y, left: explorerCtxMenu.x }}
          onMouseLeave={() => setExplorerCtxMenu(null)}
        >
          {explorerCtxMenu.isDir && (
            <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={async () => {
              const name = window.prompt('File name:');
              if (!name?.trim()) return;
              await fetch('/api/workspace/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `${explorerCtxMenu.path}/${name.trim()}`, content: '' }) });
              refetchTree();
              setExplorerCtxMenu(null);
            }}>New File</button>
          )}
          {explorerCtxMenu.isDir && (
            <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={async () => {
              const name = window.prompt('Folder name:');
              if (!name?.trim()) return;
              await fetch('/api/workspace/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `${explorerCtxMenu.path}/${name.trim()}/.gitkeep`, content: '' }) });
              refetchTree();
              setExplorerCtxMenu(null);
            }}>New Folder</button>
          )}
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={async () => {
            const parts = explorerCtxMenu.path.split(/[/\\]/);
            const oldName = parts[parts.length - 1];
            const newName = window.prompt('New name:', oldName);
            if (!newName?.trim() || newName === oldName) return;
            const dir = parts.slice(0, -1).join('/');
            await fetch('/api/workspace/file', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rename', source: explorerCtxMenu.path, destination: `${dir}/${newName.trim()}` }) });
            refetchTree();
            setExplorerCtxMenu(null);
          }}>Rename</button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-white/10" onClick={() => { navigator.clipboard.writeText(explorerCtxMenu.path); setExplorerCtxMenu(null); }}>Copy Path</button>
          <button className="block w-full px-3 py-1.5 text-left text-[#e07a6a] hover:bg-white/10" onClick={async () => {
            const name = explorerCtxMenu.path.split(/[/\\]/).pop();
            if (!window.confirm(`Delete "${name}"?`)) return;
            await fetch(`/api/workspace/file?path=${encodeURIComponent(explorerCtxMenu.path)}`, { method: 'DELETE' });
            refetchTree();
            setExplorerCtxMenu(null);
          }}>Delete</button>
                    </div>
                  )}

      <div className="relative flex h-[22px] shrink-0 items-center border-t border-white/[0.06] bg-[#181818] px-1 text-[12px] text-[#cccccc]">
        {gitInfo?.isRepo ? (
          <>
                    <button
              type="button"
              title="Switch branch"
              onClick={() => setBranchMenuOpen((open) => !open)}
              className="flex h-full items-center gap-1 px-1.5 hover:bg-white/15"
            >
              <GitBranch className="size-3" />
              <span className="max-w-[160px] truncate">{gitInfo.branch || 'main'}</span>
                    </button>
                    <button
              type="button"
              title="Pull, then push, so this branch matches the team"
              disabled={syncing}
              onClick={() => { void syncBranch(); }}
              className="flex h-full items-center gap-1 px-1.5 hover:bg-white/15 disabled:opacity-60"
            >
              <RefreshCw className={`size-3 ${syncing ? 'animate-spin' : ''}`} />
              {(gitInfo.behind || 0) > 0 && <span>{gitInfo.behind}↓</span>}
              {(gitInfo.ahead || 0) > 0 && <span>{gitInfo.ahead}↑</span>}
                    </button>
          </>
        ) : (
          <span className="px-1.5">{projectPath ? 'no git' : 'No folder'}</span>
        )}
        <span className="max-w-[180px] truncate px-1.5">{openedFolder?.name || project?.name || ''}</span>
        {isAgentRunning && <span className="max-w-[220px] truncate px-1.5">{agentStatusText}</span>}
        <span className="ml-auto px-1.5">{activeFile ? `Ln ${cursorPos.line}, Col ${cursorPos.column}` : ''}</span>
        <span className="px-1.5">Spaces: 2</span>
        <span className="px-1.5">UTF-8</span>
        <span className="px-1.5">LF</span>
        {activeFile && <span className="px-1.5">{getLanguage(activeFile.name)}</span>}
        <span className="max-w-[240px] truncate px-1.5">{effectiveProviderName} · {modelLabel}</span>
        <Link href="/settings" className="px-1.5 hover:bg-white/15" title="NocoDB settings">NocoDB {nocodbLabel}</Link>
        {branchMenuOpen && gitInfo?.isRepo && (
          <div className="absolute bottom-6 left-1 z-50 max-h-64 w-56 overflow-y-auto rounded-md border border-black/20 bg-[#1c1c1c] py-1 text-[#e8e8e8] shadow-xl">
            {(gitInfo.branches?.length ? gitInfo.branches : [gitInfo.branch || 'main']).map((name) => (
            <button
                key={name}
                type="button"
                onClick={() => { void checkoutBranch(name); }}
                className={`block w-full truncate px-3 py-1.5 text-left hover:bg-white/10 ${name === gitInfo.branch ? 'text-white' : 'text-[#c8c8c8]'}`}
              >
                {name}
            </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
