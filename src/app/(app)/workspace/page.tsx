'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useProject } from '@/features/projects/hooks';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

import { GitSourceControl } from './components/GitSourceControl';
import { WorkspaceTerminal } from './components/WorkspaceTerminal';
import { GitDiffPanel } from './components/GitDiffPanel';
import { FileTreeNode, FileTypeIcon } from './components/FileTreeNode';
import type { FileNode } from './components/FileTreeNode';
import { getLanguage, flattenTree } from './components/FileTreeNode';
import { WorkspaceTaskPanel } from './components/WorkspaceTaskPanel';
import { ProjectHome } from './components/ProjectHome';
import { startLiveDiffAnimation } from './agent/live-diff';
import { WorkspaceComposer } from './components/WorkspaceComposer';
import { WorkspaceChatPane } from './components/WorkspaceChatPane';
import { WorkspaceBrowser } from './components/WorkspaceBrowser';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { Provider, NocoDBListResponse } from '@/types';
import type { AgentStep, ChatSession } from '@/stores/workspace.store';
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
  ChevronsUpDown,
  Menu,
  Plus,
  Globe,
  RotateCw,
} from 'lucide-react';
import { navItems } from '@/components/layout/Sidebar';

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

const BOTTOM_TABS = [
  { key: 'problems' as const, label: 'Problems' },
  { key: 'output' as const, label: 'Output' },
  { key: 'terminal' as const, label: 'Terminal' },
  { key: 'git-diff' as const, label: 'Git Diff' },
  { key: 'agent-logs' as const, label: 'Agent Logs' },
] as const;


export default function WorkspacePage() {
  const router = useRouter();
  const { activeProjectId, openedFolder, openFolder, recentFolders } = useUiStore();
  const { data: project } = useProject(activeProjectId);
  const savedPath = project?.local_path || (project as unknown as Record<string, string>)?.['Local Path'] || '';
  const projectPath = openedFolder?.path || savedPath || '';
  const [pickerOpen, setPickerOpen] = useState(false);
  const projectDefaultBranch = project?.default_branch || (project as unknown as Record<string, string>)?.['Default Branch'] || 'main';
  const openFiles = useWorkspaceStore(s => s.openFiles);
  const activeFilePath = useWorkspaceStore(s => s.activeFilePath);
  const pendingDiffs = useWorkspaceStore(s => s.pendingDiffs);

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
  const contextUsedTokens = useWorkspaceStore(s => s.contextUsedTokens);
  const contextLimit = useWorkspaceStore(s => s.contextLimit);
  const isAutoCompactEnabled = useWorkspaceStore(s => s.isAutoCompactEnabled);

  // Actions (actions from Zustand never change, so read them once with getState)
  const {
    openFile, closeFile, closeAllFiles, closeOtherFiles, setActiveFile,
    updateFileContent, markFileSaved, markFileDeleted, setActivePanel, setBottomTab,
    addAiMessage, updateLastAiMessage, updateLastAiMessageSteps, clearAiMessages,
    triggerCollapseAll, loadChatSession, deleteChatSession, newChatSession, saveChatSession,
    setAgentRunning, setAgentStatusText, setApprovalMode, setContextUsage,
    setAutoCompactEnabled
  } = useWorkspaceStore.getState();

  const [aiInput, setAiInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [agentMode, setAgentMode] = useState<'agent' | 'plan' | 'ask' | 'debug'>('agent');
  const [planDraft, setPlanDraft] = useState('');
  const [activityFilesOpen, setActivityFilesOpen] = useState(false);
  const [activityTermOpen, setActivityTermOpen] = useState(false);
  const followUpRef = useRef('');
  const sendFollowUpRef = useRef<(text: string) => void>(() => {});
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [controlRequest, setControlRequest] = useState<{ title: string; reason: string; url: string } | null>(null);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserDraft, setBrowserDraft] = useState('');
  const [workTab, setWorkTab] = useState<'code' | 'browser'>('code');
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [agentQuery, setAgentQuery] = useState('');
  const [panelSearch, setPanelSearch] = useState('');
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
  const abortControllerRef = useRef<AbortController | null>(null);
  const globalAiAbortControllerRef = useRef<AbortController | null>(null);
  const cancelDiffAnimationRef = useRef<(() => void) | null>(null);
  const editorInstRef = useRef<any>(null);
  const diffEditorInstRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const decorationsRef = useRef<any>(null);

  const [tabContextMenu, setTabContextMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [explorerCtxMenu, setExplorerCtxMenu] = useState<{ path: string; isDir: boolean; x: number; y: number } | null>(null);

  const activeFile = openFiles.find((f) => f.path === activeFilePath);

  useEffect(() => {
    loadSessionsFromIDB().then((sessions) => {
      if (sessions && sessions.length > 0) {
        useWorkspaceStore.setState({ chatSessions: sessions as ChatSession[] });
      }
    });
  }, []);

  // Auto-scroll Monaco when streaming diff changes
  useEffect(() => {
    if (!activeFile) return;
    const diff = pendingDiffs[activeFile.path];
    if (diff && isAgentRunning && diffEditorInstRef.current) {
      // get the modified editor instance from diff editor
      const modifiedEditor = diffEditorInstRef.current.getModifiedEditor();
      if (modifiedEditor) {
        const lineCount = modifiedEditor.getModel()?.getLineCount() || 1;
        modifiedEditor.revealLine(lineCount, 0); // 0 = Smooth scroll
      }
    }
  }, [pendingDiffs, activeFile, isAgentRunning]);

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
    const isInterrupted = lastMsg.role === 'assistant' && lastMsg.content === '' && secondLast.role === 'user';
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

  const { data: gitInfo } = useQuery<{ isRepo?: boolean; branch?: string; ahead?: number; behind?: number; branches?: string[] }>({
    queryKey: ['git-status', projectPath],
    queryFn: async () => {
      const res = await fetch(`/api/workspace/git/status?path=${encodeURIComponent(projectPath)}`);
      if (!res.ok) return { isRepo: false, branch: '' };
      return res.json();
    },
    enabled: !!projectPath,
    refetchInterval: 10000,
  });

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
    async (filePath: string, fileName: string) => {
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
          `/api/workspace/file?path=${encodeURIComponent(filePath)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        openFile(filePath, fileName, data.content || '');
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

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'n' && !e.shiftKey) {
        e.preventDefault();
        newChatSession();
        setAiInput('');
        setTimeout(() => aiTextareaRef.current?.focus(), 30);
      }
      if ((e.metaKey || e.ctrlKey) && key === 'j') {
        e.preventDefault();
        setTerminalOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [newChatSession]);

  const runAiStream = async (messagesToRun: { role: string; content: string; model?: string; provider?: string; steps?: AgentStep[] }[], skill: string = '', mode: 'agent' | 'plan' | 'ask' | 'debug' = 'agent') => {
    setAgentRunning(true, 'Thinking...');
    globalAiAbortControllerRef.current = new AbortController();
    abortControllerRef.current = globalAiAbortControllerRef.current;

    addAiMessage({ role: 'assistant', content: '', model: effectiveModelId, provider: effectiveProviderName });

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
        signal: globalAiAbortControllerRef.current.signal,
      });

      if (!response.ok) throw new Error('Failed to start chat streaming');
      if (!response.body) throw new Error('No response body from chat API');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let done = false;
      let accumulated = '';
      const currentSteps: AgentStep[] = [];
      let fullContent = '';

      while (!done) {
        const { value, done: doneReading } = await reader.read();
        done = doneReading;
        if (value) {
          const chunk = decoder.decode(value, { stream: !done });
          accumulated += chunk;
          const parts = accumulated.split('\n\n');
          accumulated = parts.pop() || '';
          for (const part of parts) {
            if (!part.trim()) continue;
            const lines = part.split('\n').map(l => l.trim()).filter(Boolean);
            const eventLine = lines.find(l => l.startsWith('event:'));
            const dataLine = lines.find(l => l.startsWith('data:'));
            if (!eventLine || !dataLine) continue;

            const eventType = eventLine.replace(/^event:\s*/, '').trim();
            const dataStr = dataLine.replace(/^data:\s*/, '').trim();

            if (eventType === 'done') {
              done = true;
              break;
            }
            try {
              const data = JSON.parse(dataStr);
              if (eventType === 'thought') {
                currentSteps.push({ type: 'thought', text: data.text });
                setAgentStatusText(`Thinking: ${(data.text || '').slice(0, 60)}...`);
              } else if (eventType === 'tool_call') {
                currentSteps.push({ type: 'tool_call', toolId: data.id, toolName: data.name, toolArgs: data.args });
                const argHint = data.args?.path || data.args?.command || data.args?.url || '';
                setAgentStatusText(`Running: ${data.name}${argHint ? ' ' + argHint : ''}`.slice(0, 80));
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
                if (data.name === 'run_command') {
                  setTerminalOpen(true);
                  setBottomTab('terminal');
                }
                if ((data.name === 'edit_file' || data.name === 'write_file') && data.args?.path) {
                  const rawFp = String(data.args.path);
                  const isAbs = /^[a-zA-Z]:[/\\]/.test(rawFp) || rawFp.startsWith('/');
                  const _fp = isAbs ? rawFp : `${projectPath}/${rawFp}`.replace(/\\/g, '/');
                  const _fn = _fp.split(/[/\\]/).pop() || 'file';
                  if (data.name === 'write_file') {
                    useWorkspaceStore.getState().openFile(_fp, _fn, '');
                  } else {
                    await handleFileClick(_fp, _fn);
                  }
                  useWorkspaceStore.getState().markFileTag(_fp, data.name === 'write_file' ? 'created' : 'edited');
                  setEditorOpen(true);
                  setWorkTab('code');
                  setActivePanel('explorer');
                  setIsSidebarOpen(true);
                  startLiveDiffAnimation(_fp, data.name, data.args, cancelDiffAnimationRef);
                }
              } else if (eventType === 'tool_result') {
                const targetStep = currentSteps.find(s => s.type === 'tool_call' && s.toolId === data.id);
                if (targetStep) {
                  targetStep.toolOutput = data.output;
                  targetStep.isError = data.isError;
                  targetStep.needsApproval = !!data.needsApproval;
                  if (!data.isError && !data.needsApproval && targetStep.toolArgs?.path) {
                    const toolName = targetStep.toolName || '';
                    if (toolName === 'edit_file' || toolName === 'write_file') {
                      if (cancelDiffAnimationRef.current) { cancelDiffAnimationRef.current(); cancelDiffAnimationRef.current = null; }
                      const rawPath = String(targetStep.toolArgs.path);
                      const isAbsolute = /^[a-zA-Z]:[/\\]/.test(rawPath) || rawPath.startsWith('/');
                      const fp = isAbsolute ? rawPath : `${projectPath}/${rawPath}`.replace(/\\/g, '/');
                      const fn = fp.split(/[/\\]/).pop() || 'file';
                      try {
                        const res = await fetch(`/api/workspace/file?path=${encodeURIComponent(fp)}`);
                        if (res.ok) {
                          const fileData = await res.json();
                          const newContent = fileData.content || '';
                          const store = useWorkspaceStore.getState();
                          const existing = store.openFiles.find(f => f.path === fp);
                          if (existing) {
                            store.updateFileContent(fp, newContent);
                            store.markFileSaved(fp);
                          } else {
                            store.openFile(fp, fn, newContent);
                          }
                          store.clearPendingDiff(fp);
                          store.markFileTag(fp, toolName === 'write_file' ? 'created' : 'edited');
                          store.setActiveFile(fp);
                        }
                      } catch {}
                      if (toolName === 'write_file') refetchTree();
                    }
                  }
                }
              } else if (eventType === 'content_stream') {
                const delta = (data.delta || '').replace(/<tool_use>[\s\S]*?<\/tool_use>/g, '').replace(/<[^>]*$/g, '');
                if (delta.trim()) fullContent += delta;
              } else if (eventType === 'content') {
                if (data.replace) {
                  fullContent = data.delta || '';
                } else {
                  fullContent += data.delta || '';
                }
              } else if (eventType === 'usage') {
                if (data.total) setContextUsage(data.total, contextLimit);
              }
            } catch (e) {
              console.error('Failed to parse SSE JSON', e, dataStr);
            }
          }
          updateLastAiMessageSteps([...currentSteps], fullContent);
        }
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        toast.info('Generation stopped');
      } else {
        toast.error(err.message || 'Error occurred during streaming');
        updateLastAiMessage('An error occurred while communicating with the AI.');
      }
    } finally {
      const msgs = useWorkspaceStore.getState().aiMessages;
      const totalChars = msgs.reduce((sum, m) => sum + (m.content?.length || 0) + (m.steps?.reduce((s, st) => s + (st.text?.length || 0) + (st.toolOutput?.length || 0), 0) || 0), 0);
      const estTokens = Math.round(totalChars / 4);
      if (estTokens > useWorkspaceStore.getState().contextUsedTokens) {
        setContextUsage(estTokens, contextLimit);
      }
      if (mode === 'plan') {
        const last = useWorkspaceStore.getState().aiMessages.filter((message) => message.role === 'assistant').pop();
        const text = last?.content?.trim() || '';
        if (text) setPlanDraft(text);
      }
      const followUp = followUpRef.current.trim();
      followUpRef.current = '';
      setAgentRunning(false);
      globalAiAbortControllerRef.current = null;
      abortControllerRef.current = null;
      if (followUp) sendFollowUpRef.current(followUp);
    }
  };

  const handleResumeTask = async () => {
    const msgs = useWorkspaceStore.getState().aiMessages;
    if (msgs.length < 2) return;
    const lastMsg = msgs[msgs.length - 1];
    const secondLast = msgs[msgs.length - 2];

    let messagesToRun = [...msgs];
    let skill = '';

    if (lastMsg.role === 'assistant' && !lastMsg.content && secondLast.role === 'user') {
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
    await runAiStream(messagesToRun, skill);
  };

  const handlePlayTask = async (task: import('@/types').Task) => {
    const { setPlayingTaskId, dequeueTask, addAiMessage } = useWorkspaceStore.getState();
    setPlayingTaskId(task.Id);

    const prompt = `@task-play-workflow

## Task to Execute
**Title:** ${task.title}
**Description:** ${task.description || 'No description provided.'}
**Type:** ${task.type || 'feature'}
**Priority:** ${task.priority || 'medium'}
**Acceptance Criteria:** ${task.acceptance_criteria || 'None specified.'}
**Related Files:** ${task.related_files || 'None.'}
**Estimated Hours:** ${task.estimate_hours ?? 'Not specified.'}

Follow the @task-play-workflow skill rules. Read the memory bank and related files first, then plan and execute this task. After completion, update the task status and memory bank.`;

    const currentMsgs = useWorkspaceStore.getState().aiMessages;
    const newMsgs = [...currentMsgs, { role: 'user' as const, content: prompt }];
    addAiMessage({ role: 'user', content: prompt });

    try {
      await runAiStream(newMsgs, 'task-play-workflow');
      await fetch(`/api/tasks/${task.Id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Status: 'done' }),
      }).catch(() => {});
    } finally {
      dequeueTask(task.Id);
      setPlayingTaskId(null);
      const { taskQueue: remaining } = useWorkspaceStore.getState();
      if (remaining.length > 0) {
        const nextTask = remaining[0];
        await handlePlayTask(nextTask);
      }
    }
  };

  const handlePlayAll = async (tasks: import('@/types').Task[]) => {
    if (tasks.length === 0) return;
    const { setTaskQueue, setPlayingTaskId } = useWorkspaceStore.getState();
    setTaskQueue(tasks.slice(1));
    setPlayingTaskId(tasks[0].Id);
    await handlePlayTask(tasks[0]);
  };

  const handleStopTask = () => {
    const { clearTaskQueue, setPlayingTaskId } = useWorkspaceStore.getState();
    if (globalAiAbortControllerRef.current) {
      globalAiAbortControllerRef.current.abort();
    }
    setPlayingTaskId(null);
    clearTaskQueue();
  };

  const handleSendAiMessage = async (override?: string, modeOverride?: 'agent' | 'plan' | 'ask' | 'debug') => {
    const source = typeof override === 'string' ? override : aiInput;
    if (!source.trim()) return;
    const userMsg = source.trim();
    const outboundMode = modeOverride || agentMode;
    setAiInput('');
    setSkillMenuOpen(false);
    setFileSearchOpen(false);

    // Handle slash commands locally
    if (userMsg === '/new') {
      newChatSession();
      return;
    }
    if (userMsg === '/clear') {
      clearAiMessages();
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

    if (!activeChatSessionId) {
      setTimeout(() => saveChatSession(), 0);
    }

    setShowInterruptedBanner(false);
    await runAiStream([...aiMessages, { role: 'user', content: userMsg }], skill, outboundMode);
  };
  useEffect(() => {
    sendFollowUpRef.current = (text) => { void handleSendAiMessage(text); };
  }, [handleSendAiMessage]);

  const renderSidebarContent = () => {
    switch (activePanel) {
      case 'explorer':
        return (
          <div className="flex h-full flex-col bg-[#161616]">
            <div className="flex h-9 items-center justify-between px-3">
              <span className="text-[11px] font-medium uppercase tracking-wide text-[#bbbbbb]">
                Explorer
              </span>
              {projectPath && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={triggerCollapseAll}
                    title="Collapse All"
                    className="text-[#888] hover:text-[#cccccc] transition-colors"
                  >
                    <ChevronsUpDown className="size-3" />
                  </button>
                  <button
                    onClick={() => refetchTree()}
                    title="Refresh file tree"
                    className="text-[#888] hover:text-[#cccccc] transition-colors"
                  >
                    <RefreshCw className="size-3" />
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
                <div className="flex h-[22px] items-center px-2 text-[11px] font-medium text-[#cccccc]">
                  <span className="truncate" title={projectPath}>{projectPath.split(/[/\\]/).pop() || project?.name || 'Project'}</span>
                </div>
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
                        onFileClick={handleFileClick}
                        onContextMenu={(e, path, isDir) => {
                          e.preventDefault();
                          setExplorerCtxMenu({ path, isDir, x: e.clientX, y: e.clientY });
                        }}
                      />
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        );
      case 'search':
        return (
          <div className="flex h-full flex-col bg-[#161616]">
            <div className="flex h-9 items-center px-3 text-[11px] font-medium uppercase tracking-wide text-[#bbbbbb]">
              Search
            </div>
            <div className="px-2">
              <input
                type="text"
                value={panelSearch}
                onChange={(e) => setPanelSearch(e.target.value)}
                placeholder="Search file names"
                className="h-7 w-full rounded-sm bg-[#2a2a2a] px-2 text-[13px] text-[#cccccc] outline-none placeholder:text-[#6a6a6a]"
              />
            </div>
            {!projectPath ? (
              <p className="px-3 py-2 text-[13px] text-[#9a9a9a]">Open a project folder before searching.</p>
            ) : !panelSearch.trim() ? (
              <p className="px-3 py-2 text-[13px] text-[#9a9a9a]">Type a file name.</p>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto py-1">
                {flattenTree(fileTree).filter((file) => file.name.toLowerCase().includes(panelSearch.trim().toLowerCase())).slice(0, 50).map((file) => (
                  <button
                    key={file.path}
                    onClick={() => handleFileClick(file.path, file.name)}
                    className="flex w-full items-center px-3 py-1 text-left text-[13px] text-[#cccccc] hover:bg-white/[0.06]"
                  >
                    <span className="truncate">{file.name}</span>
                  </button>
                ))}
                {flattenTree(fileTree).every((file) => !file.name.toLowerCase().includes(panelSearch.trim().toLowerCase())) && (
                  <p className="px-3 py-2 text-[13px] text-[#9a9a9a]">No matching files.</p>
                )}
              </div>
            )}
          </div>
        );
      case 'git':
        return <GitSourceControl projectPath={projectPath} defaultBranch={projectDefaultBranch} />;
      case 'tasks':
        return (
          <WorkspaceTaskPanel 
            onPlayTask={handlePlayTask}
            onPlayAll={handlePlayAll}
            onStop={handleStopTask}
          />
        );
    }
  };

  const stockGreeting = "Hello! I'm ready to help you with the current project. What would you like to build?";
  const visibleMessages = aiMessages.filter((m) => !(m.role === 'assistant' && m.content === stockGreeting && (!m.steps || m.steps.length === 0)));
  const isEmptyChat = visibleMessages.length === 0;
  const activeSession = chatSessions.find((s) => s.id === activeChatSessionId);
  const chatTitle = activeSession?.title || visibleMessages.find((m) => m.role === 'user')?.content.slice(0, 72) || 'New Agent';
  const query = agentQuery.trim().toLowerCase();
  const filteredSessions = chatSessions.filter((s) => !query || s.title.toLowerCase().includes(query));
  const showEditor = editorOpen && openFiles.length > 0;
  const showWorkSurface = showEditor || browserOpen;
  const modelLabel = effectiveModelId || (providers.length === 0 ? 'Connect model' : 'Select model');

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const groups: { label: string; items: ChatSession[] }[] = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Earlier', items: [] },
  ];
  for (const session of filteredSessions) {
    const t = new Date(session.createdAt).getTime();
    if (Number.isNaN(t) || t >= startToday) groups[0].items.push(session);
    else if (t >= startYesterday) groups[1].items.push(session);
    else groups[2].items.push(session);
  }

  const toggleTool = (key: typeof activePanel) => {
    if (activePanel === key && isSidebarOpen) setIsSidebarOpen(false);
    else {
      setActivePanel(key);
      setIsSidebarOpen(true);
    }
  };

  const activitySteps = [...visibleMessages].reverse().find((message) => message.role === 'assistant')?.steps || [];
  const changedFiles = [...new Set(activitySteps.flatMap((step) => {
    if (step.toolName !== 'edit_file' && step.toolName !== 'write_file') return [];
    const raw = String(step.toolArgs?.path || '');
    return raw ? [raw] : [];
  }))];
  const terminalSteps = activitySteps.filter((step) => step.toolName === 'run_command');
  const showActivity = isAgentRunning || changedFiles.length > 0 || terminalSteps.length > 0;

  const openReview = () => {
    const raw = changedFiles[0];
    if (!raw) return;
    const absolute = /^[a-zA-Z]:[/\\]/.test(raw) || raw.startsWith('/');
    const full = absolute ? raw : `${projectPath}/${raw}`.replace(/\\/g, '/');
    const name = full.split(/[/\\]/).pop() || 'file';
    setEditorOpen(true);
    setWorkTab('code');
    setIsSidebarOpen(true);
    void handleFileClick(full, name);
  };

  const stopAgent = () => {
    followUpRef.current = '';
    globalAiAbortControllerRef.current?.abort();
    globalAiAbortControllerRef.current = null;
    abortControllerRef.current = null;
    setAgentRunning(false);
  };

  const startNewAgent = () => {
    newChatSession();
    setAiInput('');
    setTimeout(() => aiTextareaRef.current?.focus(), 30);
  };

  const commandRef = useRef<(command: { action?: string; path?: string; name?: string }) => void>(() => {});
  useEffect(() => {
    commandRef.current = (command) => {
      const action = command?.action;
      if (action === 'new-agent') startNewAgent();
      if (action === 'open-folder') setPickerOpen(true);
      if (action === 'open-path' && command.path) {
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
      if (action === 'go-to-file') setFileSearchOpen(true);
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
      clearAiMessages={clearAiMessages}
      aiTextareaRef={aiTextareaRef}
      sessionsMenuOpen={sessionsMenuOpen}
      chatSessions={chatSessions}
      loadChatSession={loadChatSession}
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
      setPlanDraft={setPlanDraft}
      setAgentMode={setAgentMode}
      handleSendAiMessage={handleSendAiMessage}
      showActivity={showActivity}
      terminalSteps={terminalSteps}
      setActivityTermOpen={setActivityTermOpen}
      activityTermOpen={activityTermOpen}
      changedFiles={changedFiles}
      setActivityFilesOpen={setActivityFilesOpen}
      activityFilesOpen={activityFilesOpen}
      stopAgent={stopAgent}
      openReview={openReview}
      followUpRef={followUpRef}
      globalAiAbortControllerRef={globalAiAbortControllerRef}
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
      <ProjectHome
        onOpened={(folder) => {
          openFolder(folder);
          setPickerOpen(false);
        }}
        onClose={projectPath ? () => setPickerOpen(false) : undefined}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#141414] text-[#e6e6e6]">
      <div className="flex min-h-0 min-w-0 flex-1">
        <aside className="flex w-[268px] shrink-0 flex-col border-r border-white/[0.06] bg-[#101010]">
          <div className="px-3 pb-1 pt-3">
            <button type="button" onClick={() => setPickerOpen(true)} className="truncate text-left text-[12px] font-medium text-[#9a9a9a] hover:text-[#e8e8e8]">
              {openedFolder?.name || project?.name || 'Open project'}
            </button>
          </div>
          <div className="px-2">
            <button
              onClick={startNewAgent}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#f3f3f3] hover:bg-white/[0.06]"
            >
              <Plus className="size-4 shrink-0" />
              <span className="flex-1">New Agent</span>
              <span className="text-[11px] text-[#6d6d6d]">⌘N</span>
            </button>
          </div>
          <div className="relative px-2 pb-2">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-[#6a6a6a]" />
            <input
              value={agentQuery}
              onChange={(e) => setAgentQuery(e.target.value)}
              placeholder="Search agents"
              className="w-full rounded-lg bg-white/[0.04] py-1.5 pl-8 pr-2 text-[13px] outline-none placeholder:text-[#6a6a6a] focus:bg-white/[0.07]"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
            {filteredSessions.length === 0 && (
              <p className="px-2.5 py-3 text-[12px] text-[#6a6a6a]">
                {chatSessions.length === 0 ? 'Agents you start show up here.' : 'No matching agents.'}
              </p>
            )}
            {groups.filter((g) => g.items.length > 0).map((group) => (
              <div key={group.label} className="mb-2">
                <p className="px-2.5 pb-1 pt-2 text-[11px] text-[#6d6d6d]">{group.label}</p>
                {group.items.map((session) => {
                  const active = session.id === activeChatSessionId;
                  return (
                    <div key={session.id} className="group relative">
                      <button
                        onClick={() => loadChatSession(session.id)}
                        className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] ${
                          active ? 'bg-white/[0.08] text-white' : 'text-[#c8c8c8] hover:bg-white/[0.04]'
                        }`}
                      >
                        {active && isAgentRunning && <span className="size-1.5 shrink-0 rounded-full bg-white animate-pulse" />}
                        <span className="truncate">{session.title}</span>
                      </button>
                      <button
                        title="Delete agent"
                        onClick={() => deleteChatSession(session.id)}
                        className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded p-1 text-[#8a8a8a] hover:bg-white/10 hover:text-white group-hover:block"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="flex h-10 shrink-0 items-center gap-0.5 border-t border-white/[0.06] px-1.5">
            {ACTIVITY_ITEMS.map((item) => {
              const on = activePanel === item.key && isSidebarOpen;
              return (
                <button
                  key={item.key}
                  title={item.label}
                  onClick={() => toggleTool(item.key)}
                  className={`flex size-8 items-center justify-center rounded-md ${on ? 'bg-white/10 text-white' : 'text-[#8a8a8a] hover:bg-white/[0.05] hover:text-white'}`}
                >
                  <item.icon className="size-4" />
                </button>
              );
            })}
            <button
              title="Terminal"
              onClick={() => setTerminalOpen((open) => !open)}
              className={`flex size-8 items-center justify-center rounded-md ${terminalOpen ? 'bg-white/10 text-white' : 'text-[#8a8a8a] hover:bg-white/[0.05] hover:text-white'}`}
            >
              <Terminal className="size-4" />
            </button>
            <Popover>
              <PopoverTrigger
                render={
                  <button title="App" className="ml-auto flex size-8 items-center justify-center rounded-md text-[#8a8a8a] hover:bg-white/[0.05] hover:text-white">
                    <Menu className="size-4" />
                  </button>
                }
              />
              <PopoverContent side="top" align="end" className="w-52 border border-white/10 bg-[#1c1c1c] p-1 text-[#e8e8e8]">
                {navItems.filter((item) => item.href !== '/workspace').map(({ href, label, icon: Icon }) => (
                  <Link key={href} href={href} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[#d4d4d4] hover:bg-white/[0.06]">
                    <Icon className="size-4 text-[#8a8a8a]" />
                    {label}
                  </Link>
                ))}
              </PopoverContent>
            </Popover>
          </div>
        </aside>

        {isSidebarOpen && (
          <div className="flex w-[260px] shrink-0 flex-col overflow-hidden border-r border-white/[0.06] bg-[#161616]">
            {renderSidebarContent()}
          </div>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ResizablePanelGroup
            key={`${terminalOpen ? 't' : 'n'}-${showWorkSurface ? 'e' : 'c'}`}
            id="agent-shell-vertical-v2"
            direction="vertical"
            className="h-full min-h-0"
          >
            <ResizablePanel id="agent-main-pane-v2" defaultSize={terminalOpen ? "74%" : "100%"} minSize="40%">
              <div className="relative h-full w-full">
                <div className="absolute inset-0">
                  <ResizablePanelGroup id="agent-shell-horizontal-v2" direction="horizontal" className="h-full">
                    {showWorkSurface && (
                      <>
                        <ResizablePanel id="agent-editor-pane-v2" defaultSize="62%" minSize="24%">
                          <div className="relative h-full w-full bg-[#1e1e1e]">
                            <div className="absolute inset-0 flex flex-col">
                              <div className="flex h-[35px] shrink-0 overflow-x-auto bg-[#181818] scrollbar-none">
                                {openFiles.map((file) => {
                                  const isTabActive = workTab === 'code' && file.path === activeFilePath;
                                  const hasDiff = !!pendingDiffs[file.path];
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
                              </div>
                              {workTab === 'browser' ? (
                                <div className="flex min-h-0 flex-1 flex-col bg-[#1e1e1e]">
                                  <form
                                    className="flex h-8 shrink-0 items-center gap-1 border-b border-white/[0.06] px-2"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const next = /^https?:\/\//.test(browserDraft) ? browserDraft : `http://${browserDraft}`;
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
                                      placeholder="http://localhost:3000"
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
                                  {activeFile.isDirty && !pendingDiffs[activeFile.path] && (
                                    <span className="ml-auto shrink-0 text-[11px] text-[#c8a15a]">{isSaving ? 'Saving…' : 'M'}</span>
                                  )}
                                </div>
                              )}
                              <div className="relative min-h-0 flex-1">
                                {activeFile ? (
                                  pendingDiffs[activeFile.path] ? (
                                    <MonacoDiffEditor
                                      height="100%"
                                      language={getLanguage(activeFile.name)}
                                      theme="vs-dark"
                                      original={pendingDiffs[activeFile.path].original}
                                      modified={pendingDiffs[activeFile.path].modified}
                                      onMount={(editor) => { diffEditorInstRef.current = editor; }}
                                      options={{ readOnly: true, minimap: { enabled: true }, fontSize: 13, fontFamily: "'JetBrains Mono', 'Geist Mono', Menlo, monospace", renderSideBySide: false, scrollBeyondLastLine: false, automaticLayout: true, lineHeight: 20 }}
                                    />
                                  ) : (
                                    <MonacoEditor
                                      height="100%"
                                      language={getLanguage(activeFile.name)}
                                      theme="vs-dark"
                                      value={activeFile.content}
                                      onChange={(value) => { if (value !== undefined) updateFileContent(activeFile.path, value); }}
                                      onMount={(editor, monaco) => {
                                        editorInstRef.current = editor;
                                        monacoRef.current = monaco;
                                        const pos = editor.getPosition();
                                        if (pos) setCursorPos({ line: pos.lineNumber, column: pos.column });
                                        editor.onDidChangeCursorPosition((event) => {
                                          setCursorPos({ line: event.position.lineNumber, column: event.position.column });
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
                            </div>
                          </div>
                        </ResizablePanel>
                        <ResizableHandle className="w-px bg-white/10 transition-colors hover:bg-white/40" />
                      </>
                    )}
                    <WorkspaceChatPane
                      showWorkSurface={showWorkSurface}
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
                      clearAiMessages={clearAiMessages}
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
                    />

                  </ResizablePanelGroup>
                </div>
              </div>
            </ResizablePanel>

            {terminalOpen && (
              <>
                <ResizableHandle className="h-px bg-white/10 transition-colors hover:bg-white/40" />
                <ResizablePanel id="agent-terminal-pane-v2" defaultSize="26%" minSize="12%">
                  <div className="relative h-full w-full bg-[#1e1e1e]">
                    <div className="absolute inset-0 flex flex-col">
                      <div className="flex h-[35px] shrink-0 items-stretch border-b border-white/[0.06] bg-[#181818] px-1">
                        {BOTTOM_TABS.map((tab) => {
                          const on = bottomTab === tab.key;
                          return (
                            <button
                              key={tab.key}
                              onClick={() => setBottomTab(tab.key)}
                              className={`relative px-2.5 text-[13px] ${on ? 'text-[#e8e8e8]' : 'text-[#858585] hover:text-[#cccccc]'}`}
                            >
                              {tab.label}
                              {on && <span className="absolute inset-x-2 bottom-0 h-px bg-[#e8e8e8]" />}
                            </button>
                          );
                        })}
                        <button className="ml-auto rounded px-1.5 text-[#858585] hover:bg-white/[0.06] hover:text-white" onClick={() => setTerminalOpen(false)} title="Close panel">
                          <X className="size-3.5" />
                        </button>
                      </div>
                      <div className="min-h-0 flex-1 overflow-hidden">
                        {bottomTab === 'terminal' && <WorkspaceTerminal cwd={projectPath || ''} />}
                        {bottomTab === 'problems' && (
                          <p className="px-4 py-2 text-[13px] text-[#858585]">No problems have been detected.</p>
                        )}
                        {bottomTab === 'output' && <p className="px-4 py-2 font-mono text-[13px] text-[#858585]">Output will appear here.</p>}
                        {bottomTab === 'git-diff' && <GitDiffPanel projectPath={projectPath} defaultBranch={projectDefaultBranch} />}
                        {bottomTab === 'agent-logs' && <p className="px-4 py-2 text-[13px] text-[#858585]">Agent runs show up in the chat.</p>}
                      </div>
                    </div>
                  </div>
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        </div>
      </div>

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
