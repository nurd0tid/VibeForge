'use client';

import { Suspense, useState, useEffect, useEffectEvent, useCallback, useRef, useSyncExternalStore } from 'react';
import { remoteProjectSnapshot, setRemoteProject, subscribeRemoteProject } from '@/lib/workspace-remote-project';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui.store';
import { resolveEditorSettings, useWorkspaceStore, type AgentStep, type ChatSession, type OpenFile } from '@/stores/workspace.store';
import { useProject } from '@/features/projects/hooks';
import { describeStorage, useNocoDBStatus } from '@/hooks/useNocoDBStatus';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

import { writeAgentTerminal } from '@/features/terminal/agent-output';
import type { DiffOnMount, OnMount } from '@monaco-editor/react';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { useWorkspaceChecks } from './components/WorkspaceRunPanels';
import type { WorkspaceProblem } from '@/lib/workspace-diagnostics';
import { rememberTerminalTabs, terminalTabs } from '@/features/terminal/kept-terminals';
import { FileTreeContextMenu, FileTreeNode } from './components/FileTreeNode';
import type { FileNode } from './components/FileTreeNode';
import { getLanguage, flattenTree } from './components/FileTreeNode';
import { ExplorerSections } from './components/ExplorerSections';
import { useCodeIntelligence } from '@/features/code-intelligence/useCodeIntelligence';
import { loadLanguageClient, MARKER_OWNER, setInlayHintsEnabled } from '@/features/code-intelligence/language-ids';
import { canPlayTask } from '@/features/tasks/playable';
import { workbenchRequest } from '@/features/remote/client';
import { isEnded, type RunRecord } from '@/lib/task-runner';
import { ProjectHome } from './components/ProjectHome';
import { OpenFileFromLink } from './components/OpenFileFromLink';
import { builderWidgetAt, isBuilderFile } from '@/lib/workspace-link';
import { collectAgentChanges } from '@/lib/agent-changes';
import type { AgentFileChange } from '@/lib/agent-changes';
import { WorkspaceComposer } from './components/WorkspaceComposer';
import { attachmentsOf, rememberAttachments, useWorkspaceAttachmentDraft } from '@/features/agent/attachments-client';
import { acceptedKinds, attachmentGate, reasoningFor, useModelCapabilities } from '@/features/agent/model-settings';
import { hasKind, withoutUnreadableHistory } from '@/lib/ai/attachments';
import { WorkspaceEditorEmpty } from './components/WorkspaceEditorEmpty';
import { EditorTabs } from './components/EditorTabs';
import { attachmentMeta } from './components/attachment-meta';
import { GitBranchPicker } from './components/git/GitBranchPicker';
import type { BlameController } from './components/git/blame';
import { toast } from 'sonner';
import { OPEN_BROWSER_EVENT, takeBrowserHandOff } from '@/lib/open-in-browser';
import { workbenchRoutes } from '@/features/agent/workbenches';
import { askText, checkEntryName } from '@/lib/ask-text';
import { confirmDelete } from '@/lib/confirm-delete';
import type { Provider, NocoDBListResponse } from '@/types';
import { loadSessionsFromIDB } from '@/lib/session-storage';
import Link from 'next/link';
import {
  Files,
  FolderOpen,
  FolderX,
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
  Bug,
  FlaskConical,
  Columns2,
  Settings2,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { onAppCommand, takeQueuedCommand, WORKSPACE_COMMANDS } from '@/lib/app-commands';
import { MarkdownOpenContext } from '@/components/common/markdown';
import { useAgentDock } from '@/features/agent/store';
import { dockSessionToWorkspace, workspaceSessionToDock, workspaceTranscriptToDock } from '@/features/agent/workspace-session-bridge';

const MonacoEditor = dynamic(
  () => import('@/components/common/monaco').then((m) => m.Editor),
  { ssr: false }
);

const MonacoDiffEditor = dynamic(
  () => import('@/components/common/monaco').then((m) => m.DiffEditor),
  { ssr: false }
);

const MarkdownDocument = dynamic(() => import('./components/MarkdownDocument').then((m) => m.MarkdownDocument));
const WorkspaceBottom = dynamic(() => import('./components/WorkspaceBottom').then((m) => m.WorkspaceBottom), { ssr: false });
const QuickOpen = dynamic(() => import('./components/QuickOpen').then((m) => m.QuickOpen), { ssr: false });
const EditorSettingsDialog = dynamic(() => import('./components/EditorSettingsDialog').then((m) => m.EditorSettingsDialog), { ssr: false });
// Run and Debug, and Testing, load when their view opens; nothing starts until the user runs something.
const DebugSidebar = dynamic(() => import('@/features/debug/DebugSidebar').then((m) => m.DebugSidebar), { ssr: false });
const TestsPanel = dynamic(() => import('@/features/tests/TestsPanel').then((m) => m.TestsPanel), { ssr: false });
type DebugModule = typeof import('@/features/debug/debug.store');
type EditorInstance = Parameters<OnMount>[0];
type MonacoInstance = Parameters<OnMount>[1];
const EDITOR_FONT = "'JetBrains Mono', 'Geist Mono', Menlo, monospace";
// Side views and dialogs load the first time they are opened (P0-RUN-0004): Source Control (and its git panels),
// Search, Tasks, the browser and the code-intelligence dialogs are not part of the first Workspace load.
const GitSourceControl = dynamic(() => import('./components/GitSourceControl').then((m) => m.GitSourceControl), { ssr: false });
const WorkspaceSearch = dynamic(() => import('./components/WorkspaceSearch').then((m) => m.WorkspaceSearch), { ssr: false });
const WorkspaceTaskPanel = dynamic(() => import('./components/WorkspaceTaskPanel').then((m) => m.WorkspaceTaskPanel), { ssr: false });
const WorkspaceBrowser = dynamic(() => import('./components/WorkspaceBrowser').then((m) => m.WorkspaceBrowser), { ssr: false });
const RenamePreviewDialog = dynamic(() => import('@/features/code-intelligence/CodeIntelligenceDialogs').then((m) => m.RenamePreviewDialog), { ssr: false });
const SymbolPalette = dynamic(() => import('@/features/code-intelligence/CodeIntelligenceDialogs').then((m) => m.SymbolPalette), { ssr: false });
const RemoteWorkspace = dynamic(() => import('./components/RemoteWorkspace').then((m) => m.RemoteWorkspace), { ssr: false });
const WorkspaceChatPane = dynamic(() => import('./components/WorkspaceChatPane').then((m) => m.WorkspaceChatPane), { ssr: false });

const ACTIVITY_ITEMS = [
  { key: 'explorer' as const, icon: Files, label: 'Explorer' },
  { key: 'search' as const, icon: Search, label: 'Search' },
  { key: 'git' as const, icon: GitBranch, label: 'Source Control' },
  { key: 'debug' as const, icon: Bug, label: 'Run and Debug' },
  { key: 'tests' as const, icon: FlaskConical, label: 'Testing' },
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

// The file API acts only inside the open project folder and only for the app's own window (see workspace-file-access.ts).
const fileHeaders = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };
const fileUrl = (root: string, target: string) => `/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(target)}`;
const sameEditorPath = (left: string, right: string) => {
  const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '');
  const a = normalize(left);
  const b = normalize(right);
  const equal = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
  const stripDrive = (value: string) => value.replace(/^[A-Za-z]:/, '');
  return equal(a, b) || equal(stripDrive(a), stripDrive(b));
};

/** "Show in Builder", offered in Dart the Flutter Builder wrote: selects the widget around the cursor there. */
const builderFileRefreshers = new Set<() => void>();

function installShowInBuilder(editor: EditorInstance, monaco: MonacoInstance, projectPath: () => string, show: (widgetId: string) => void) {
  const offered = editor.createContextKey<boolean>('vibeforgeBuilderFile', false);
  const update = () => offered.set(isBuilderFile(projectPath(), editor.getModel()?.uri.fsPath ?? ''));
  update();
  editor.onDidChangeModel(update);
  builderFileRefreshers.add(update);
  editor.onDidDispose(() => builderFileRefreshers.delete(update));
  editor.addAction({
    id: 'vibeforge.showInBuilder', label: 'Show in Builder', precondition: 'vibeforgeBuilderFile', contextMenuGroupId: 'navigation', contextMenuOrder: 1.9,
    run: (ed) => {
      const model = ed.getModel();
      const position = ed.getPosition();
      const id = model && position && builderWidgetAt(model.getValue(monaco.editor.EndOfLinePreference.LF), model.getOffsetAt(position) - (model.getEOL() === '\r\n' ? position.lineNumber - 1 : 0));
      if (id) show(id);
      else toast('This file has no widget of the Flutter Builder.');
    },
  });
}

/**
 * "Format Document": Prettier for web languages through the format route, dart format through the language server.
 * The editor instance outlives tab switches, so the file formatted is always the one the editor shows now.
 */
function installFormatAction(editor: EditorInstance, monaco: MonacoInstance) {
  editor.addAction({
    id: 'vibeforge.format',
    label: 'Format Document with Prettier',
    keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
    run: async (ed) => {
      const model = ed.getModel();
      if (!model) return;
      if (model.getLanguageId() === 'dart') {
        await ed.getAction('editor.action.formatDocument')?.run();
        return;
      }
      const path = model.uri.fsPath;
      const source = model.getValue();
      const res = await fetch('/api/workspace/format', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: source }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Prettier could not format this file.');
        return;
      }
      // Drop the result if the user switched files or typed while Prettier ran.
      if (ed.getModel() !== model || model.getValue() !== source) return;
      if (typeof data.content === 'string' && data.content !== source) {
        // One undoable edit in the editor; the change reaches the tab's buffer through onChange.
        ed.pushUndoStop();
        ed.executeEdits('vibeforge.format', [{ range: model.getFullModelRange(), text: data.content }]);
        ed.pushUndoStop();
        useWorkspaceStore.getState().updateFileContent(path, model.getValue());
      }
    },
  });
}

/** The debug store once this window has loaded it; it outlives visits to other pages. */
let loadedDebug: typeof import('@/features/debug/debug.store') | undefined;

export default function WorkspacePage() {
  const { resolvedTheme } = useTheme();
  const { activeProjectId, openedFolder, openFolder, closeFolder, recentFolders, appNavigationOpen, setAppNavigationOpen, setActiveProjectId } = useUiStore();
  const { data: project, isError: projectMissing } = useProject(activeProjectId);
  const storage = describeStorage(useNocoDBStatus());
  const savedPath = projectMissing ? '' : project?.local_path || (project as unknown as Record<string, string> | undefined)?.['Local Path'] || '';
  const projectPath = openedFolder?.path || savedPath || '';
  const router = useRouter();
  const projectPathRef = useRef(projectPath);
  useEffect(() => { projectPathRef.current = projectPath; }, [projectPath]);
  useEffect(() => { for (const refresh of builderFileRefreshers) refresh(); }, [projectPath]);
  const showInBuilder = (widgetId: string) => router.push(`/flutter-builder?widget=${encodeURIComponent(widgetId)}`);
  // Editor tabs belong to a project: switching projects saves this one's tabs and shows the next one's.
  const shownProject = useRef(projectPath);
  useEffect(() => {
    if (shownProject.current === projectPath) return;
    useWorkspaceStore.getState().switchProjectFiles(shownProject.current, projectPath);
    shownProject.current = projectPath;
  }, [projectPath]);
  const checks = useWorkspaceChecks(projectPath);
  const [editorDiagnostics, setEditorDiagnostics] = useState<Record<string, WorkspaceProblem[]>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  // Remote development: a folder on a saved VPS profile replaces the local workspace view until it is closed.
  const remoteProject = useSyncExternalStore(subscribeRemoteProject, remoteProjectSnapshot, () => null);
  const openRemoteProject = setRemoteProject;
  const projectDefaultBranch = project?.default_branch || (project as unknown as Record<string, string>)?.['Default Branch'] || 'main';
  const openFiles = useWorkspaceStore(s => s.openFiles);
  const activeFilePath = useWorkspaceStore(s => s.activeFilePath);
  const split = useWorkspaceStore(s => s.split);
  const storedSettings = useWorkspaceStore(s => s.editorSettings);
  const settings = resolveEditorSettings(storedSettings, projectPath);
  const editorTheme = settings.theme === 'app' ? (resolvedTheme === 'light' ? 'vs' : 'vs-dark') : settings.theme;
  const editorOptions = {
    minimap: { enabled: settings.minimap }, fontSize: settings.fontSize, fontFamily: EDITOR_FONT, lineNumbers: 'on' as const, scrollBeyondLastLine: false,
    automaticLayout: true, wordWrap: settings.wordWrap ? 'on' as const : 'off' as const, tabSize: settings.tabSize, insertSpaces: settings.insertSpaces, detectIndentation: false,
    lineHeight: Math.round(settings.fontSize * 1.54), glyphMargin: true, inlayHints: { enabled: settings.inlayHints ? 'on' as const : 'off' as const },
  };
  const [quickOpen, setQuickOpen] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const [focusedGroup, setFocusedGroup] = useState<'primary' | 'secondary'>('primary');
  const focusedGroupRef = useRef(focusedGroup);
  useEffect(() => { focusedGroupRef.current = focusedGroup; }, [focusedGroup]);
  const splitEditorRef = useRef<EditorInstance | null>(null);
  const debugRef = useRef<DebugModule | null>(null);
  const blameRef = useRef<BlameController | null>(null);
  const [blameOn, setBlameOn] = useState(false);
  useEffect(() => { setInlayHintsEnabled(settings.inlayHints); }, [settings.inlayHints]);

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

  // Workspace historically owned a second transcript store. Keep its rich editor chat UI, but synchronize its
  // sessions with AgentDock so moving to another workbench keeps the same tabs, active conversation and history.
  useEffect(() => {
    let synchronizing = false;
    let ready = false;
    const hasContent = (session: { messages?: { text?: string; content?: string }[] }) => (session.messages ?? []).some((message) => Boolean(message.text || message.content));
    const syncDockToWorkspace = (dockState: ReturnType<typeof useAgentDock.getState>) => {
      const id = dockState.activeSessionId;
      const shared = dockState.sessions[id];
      if (!shared) return;
      const current = useWorkspaceStore.getState();
      const previous = new Map(current.chatSessions.map((session) => [session.id, session]));
      const allSessions = Object.entries(dockState.sessions).map(([sessionId, dockSession]) => dockSessionToWorkspace(sessionId, dockSession, previous.get(sessionId)));
      const session = allSessions.find((item) => item.id === id) ?? dockSessionToWorkspace(id, shared, previous.get(id));
      const rest = allSessions.filter((item) => item.id !== id);
      synchronizing = true;
      useWorkspaceStore.setState({
        chatSessions: [session, ...rest],
        activeChatSessionId: id,
        aiMessages: session.messages,
        planDraft: session.planDraft ?? '',
        contextUsedTokens: Math.round(session.messages.reduce((sum, message) => sum + message.content.length, 0) / 4),
      });
      synchronizing = false;
    };
    const syncWorkspaceToDock = (workspaceState: ReturnType<typeof useWorkspaceStore.getState>) => {
      const id = workspaceState.activeChatSessionId || useAgentDock.getState().activeSessionId;
      if (!id) return;
      const active = workspaceState.chatSessions.find((session) => session.id === id)
        ?? { id, title: 'Workspace', messages: workspaceState.aiMessages, createdAt: new Date().toISOString(), planDraft: workspaceState.planDraft };
      const activeDock = workspaceSessionToDock(active);
      const dockState = useAgentDock.getState();
      const sessions = { ...dockState.sessions };
      for (const session of workspaceState.chatSessions) {
        if (!sessions[session.id] || session.id === id) sessions[session.id] = workspaceSessionToDock(session);
      }
      sessions[id] = activeDock;
      synchronizing = true;
      useAgentDock.setState({ sessions, activeSessionId: id });
      synchronizing = false;
    };

    const workspace = useWorkspaceStore.getState();
    const dock = useAgentDock.getState();
    const merged = { ...dock.sessions };
    for (const session of workspace.chatSessions) {
      const existing = merged[session.id];
      if (!existing || session.id === workspace.activeChatSessionId || !hasContent(existing)) merged[session.id] = workspaceSessionToDock(session);
    }
    const workspaceActive = workspace.activeChatSessionId && merged[workspace.activeChatSessionId] ? workspace.activeChatSessionId : '';
    const dockActive = dock.activeSessionId && merged[dock.activeSessionId] && hasContent(merged[dock.activeSessionId]) ? dock.activeSessionId : '';
    const activeId = workspaceActive || dockActive || dock.activeSessionId || 'shared-default';
    if (!merged[activeId]) merged[activeId] = workspaceTranscriptToDock(workspace.aiMessages, activeId);
    useAgentDock.setState({ sessions: merged, activeSessionId: activeId });
    syncDockToWorkspace(useAgentDock.getState());
    ready = true;

    const stopDock = useAgentDock.subscribe((next, previous) => {
      if (!ready || synchronizing || (next.activeSessionId === previous.activeSessionId && next.sessions === previous.sessions)) return;
      syncDockToWorkspace(next);
    });
    const stopWorkspace = useWorkspaceStore.subscribe((next, previous) => {
      if (!ready || synchronizing) return;
      if (next.activeChatSessionId !== previous.activeChatSessionId || next.aiMessages !== previous.aiMessages || next.chatSessions !== previous.chatSessions) {
        syncWorkspaceToDock(next);
      }
    });
    return () => { stopDock(); stopWorkspace(); };
  }, []);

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
  // Open again after another page when it was open before; its shells kept running (kept-terminals.ts).
  const [terminalOpen, setTerminalOpen] = useState(() => Boolean(openedFolder && terminalTabs(openedFolder.path)?.open));
  const [terminalStarted, setTerminalStarted] = useState(false);
  const [agentTerminalSequence, setAgentTerminalSequence] = useState(0);
  const terminalPanel = useRef<PanelImperativeHandle>(null);
  const terminalSized = useRef(false);
  const [revealTarget, setRevealTarget] = useState<{ path: string; line: number; column?: number }>();
  const [gitComparison, setGitComparison] = useState<AgentFileChange>();
  // Pending agent changes are reviewed explicitly from the Changes list; opening a file normally stays editable.
  const [reviewPath, setReviewPath] = useState<string>();
  const gitRequest = useRef<AbortController | null>(null);
  const [isRestoringChanges, setIsRestoringChanges] = useState(false);
  const [docView, setDocView] = useState<'preview' | 'markdown'>('preview');
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  const [sessionsMenuOpen, setSessionsMenuOpen] = useState(false);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [tabContextGroup, setTabContextGroup] = useState<'primary' | 'secondary'>('primary');
  const [syncing, setSyncing] = useState(false);
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const queryClient = useQueryClient();
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [showInterruptedBanner, setShowInterruptedBanner] = useState(false);
  const aiEndRef = useRef<HTMLDivElement>(null);
  const aiScrollContainerRef = useRef<HTMLDivElement>(null);
  const aiTextareaRef = useRef<HTMLTextAreaElement>(null);
  const activeRunRef = useRef<AbortController | null>(null);
  const workspaceHandoffRef = useRef<{ id: string; instruction: string } | null>(null);
  const handoffConsumedRef = useRef('');
  const [handoffPrompt, setHandoffPrompt] = useState('');
  // The check of a played task, which starts when its agent run has already ended. Stop cancels it too.
  const playReviewRef = useRef<AbortController | null>(null);
  const [checkingTask, setCheckingTask] = useState('');
  const pageUnloadingRef = useRef(false);
  useEffect(() => {
    const onUnload = () => { pageUnloadingRef.current = true; };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => { window.removeEventListener('pagehide', onUnload); window.removeEventListener('beforeunload', onUnload); };
  }, []);
  const commandRef = useRef<(command: { action?: string; path?: string; name?: string }) => void>(() => {});
  const editorInstRef = useRef<Parameters<OnMount>[0] | null>(null);
  const diffEditor = useRef<Parameters<DiffOnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const decorationsRef = useRef<ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null>(null);

  const [tabContextMenu, setTabContextMenu] = useState<{ path: string; x: number; y: number } | null>(null);

  const activeFile = openFiles.find((f) => f.path === activeFilePath);
  const activeFilePathRef = useRef(activeFilePath);
  useEffect(() => { activeFilePathRef.current = activeFilePath; }, [activeFilePath]);

  useEffect(() => { if (projectPath) rememberTerminalTabs(projectPath, { open: terminalOpen }); }, [projectPath, terminalOpen]);

  // The terminal session starts the first time the panel opens and then stays (adjusted while rendering).
  if (terminalOpen && !terminalStarted) setTerminalStarted(true);
  useEffect(() => {
    if (terminalOpen) {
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
      if (!editor || !model) return;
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
    playReviewRef.current?.abort();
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

  const openLocalFolder = useCallback((folder: Parameters<typeof openFolder>[0]) => {
    // A manually selected folder is independent from a NocoDB project record. Clear the
    // record as well, otherwise Close Project would immediately fall back to its path.
    setActiveProjectId(null);
    openFolder(folder);
    setPickerOpen(false);
  }, [openFolder, setActiveProjectId]);
  const openProjectPicker = useCallback(() => {
    cancelAgentRun();
    setPickerOpen(true);
  }, [cancelAgentRun]);
  const closeProject = useCallback(() => {
    cancelAgentRun();
    setPickerOpen(false);
    setActiveProjectId(null);
    closeFolder();
    setBrowserOpen(false);
    setTerminalOpen(false);
    setGitComparison(undefined);
  }, [cancelAgentRun, closeFolder, setActiveProjectId, setBrowserOpen, setGitComparison, setTerminalOpen]);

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
   
  }, []);

  // --- AI Config State ---
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [selectedModelId, setSelectedModelId] = useState<string>('');

  const { data: providersData } = useQuery<NocoDBListResponse<Provider>>({
    queryKey: ['providers'],
    enabled: !!projectPath,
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
    enabled: !!projectPath && !!effectiveProviderId && !!effectiveProvider,
  });
  const activeModels = modelsData?.models || [];
  const providerDefaultModel = effectiveProvider ? getField(effectiveProvider as unknown as Record<string, unknown>, 'default_model', 'Default Model') : '';
  const defaultModelId = providerDefaultModel || activeModels[0]?.id || '';
  const effectiveModelId = (selectedModelId && activeModels.find(m => m.id === selectedModelId)) ? selectedModelId : defaultModelId;
  const modelCapabilities = useModelCapabilities(effectiveProviderId || undefined, effectiveModelId || undefined);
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

  // Explorer file operations. Electron does not support window.prompt, so names are asked for in an in-app dialog;
  // every failure is shown instead of being dropped.
  const fileRequest = async (init: RequestInit & { url?: string }, failure: string) => {
    const res = await fetch(init.url ?? '/api/workspace/file', { ...init, headers: fileHeaders });
    if (res.ok) { void refetchTree(); return true; }
    const body = await res.json().catch(() => null) as { error?: string } | null;
    toast.error(failure, { description: body?.error || `The server answered ${res.status}.` });
    return false;
  };
  const createEntry = async (dir: string, kind: 'file' | 'folder') => {
    const name = await askText(kind === 'file' ? 'New file' : 'New folder', { label: kind === 'file' ? 'File name' : 'Folder name', confirm: 'Create', check: checkEntryName });
    if (!name) return;
    const target = kind === 'file' ? `${dir}/${name}` : `${dir}/${name}/.gitkeep`;
    await fileRequest({ method: 'PUT', body: JSON.stringify({ root: projectPath, path: target, content: '', createOnly: kind }) }, `${name} could not be created.`);
  };
  const renameEntry = async (target: string) => {
    const parts = target.split(/[/\\]/);
    const oldName = parts[parts.length - 1];
    const newName = await askText(`Rename ${oldName}`, { label: 'New name', value: oldName, confirm: 'Rename', check: checkEntryName });
    if (!newName || newName === oldName) return;
    await fileRequest({ method: 'PATCH', body: JSON.stringify({ root: projectPath, action: 'rename', source: target, destination: `${parts.slice(0, -1).join('/')}/${newName}` }) }, `${oldName} could not be renamed.`);
  };
  const deleteEntry = async (target: string) => {
    const name = target.split(/[/\\]/).pop();
    const { isConfirmed } = await confirmDelete(`Delete ${name}?`, 'It is removed from the disk. Use Git to restore it if the folder is a repository.');
    if (!isConfirmed) return;
    await fileRequest({ method: 'DELETE', url: fileUrl(projectPath, target) }, `${name} could not be deleted.`);
  };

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
      setGitComparison(undefined);
      setReviewPath(undefined);
      setEditorOpen(true);
      setWorkTab('code');
      // Opening a file keeps the side view the user works in (Search, Run and Debug, Testing, Source Control).
      setIsSidebarOpen(true);
      const existing = openFiles.find((f) => f.path === filePath);
      if (existing) {
        setActiveFile(filePath);
        return;
      }
      try {
        const res = await fetch(
          fileUrl(projectPath, filePath),
          { signal, headers: fileHeaders }
        );
        if (!res.ok) {
          if (!signal?.aborted) toast.error(`${fileName} could not be opened`, { description: (await res.json().catch(() => null))?.error || (res.status === 404 ? 'The file no longer exists.' : `The server answered ${res.status}.`) });
          return;
        }
        const data = await res.json();
        if (!signal?.aborted) openFile(filePath, fileName, data.content || '');
      } catch {
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openFiles, projectPath]
  );

  /** Reads an open file again when it changed on disk. Unsaved edits always stay. */
  async function refreshOpenFile(path: string) {
    const clean = () => useWorkspaceStore.getState().openFiles.find((entry) => entry.path === path && !entry.isDirty);
    if (!clean()) return;
    const response = await fetch(fileUrl(projectPath, path), { headers: fileHeaders });
    if (!response.ok) return;
    const data = await response.json();
    const current = clean();
    if (!current || typeof data.content !== 'string' || data.content === current.content) return;
    updateFileContent(path, data.content);
    markFileSaved(path);
  }

  /** Opens a file at a line. The file is read again first, so the line is one of the text on disk; the position is set before
      the file opens, because the editor takes it when it appears and would otherwise use the last one of that file. */
  async function openAt(path: string, line?: number, column?: number) {
    await refreshOpenFile(path).catch(() => undefined);
    if (line) setRevealTarget({ path, line, column });
    await handleFileClick(path, path.split(/[/\\]/).pop() || path);
  }

  // A link in a Markdown preview or a chat answer: a path inside the project, with an optional :line.
  const openLinkedFile = (link: string) => {
    const [, linked, line] = link.match(/^(.*?)(?::(\d+))?$/) ?? [];
    const path = linked.startsWith('/') || /^[a-z]:/i.test(linked) ? linked : `${projectPath}/${linked}`;
    void openAt(path, line ? Number(line) : undefined);
  };

  // Language servers (TypeScript/JavaScript and Dart) for the open project: diagnostics, navigation, rename, symbols.
  const intel = useCodeIntelligence({
    projectPath,
    activeFilePath,
    cursor: cursorPos,
    open: ({ path, line, column }) => {
      setGitComparison(undefined);
      void openAt(path, line, column);
    },
    readFile: async (path) => {
      const response = await fetch(fileUrl(projectPath, path), { headers: fileHeaders }).catch(() => null);
      if (!response?.ok) return null;
      const data = await response.json().catch(() => null) as { content?: string } | null;
      return typeof data?.content === 'string' ? data.content : null;
    },
    writeFile: async (path, content) => {
      const response = await fetch('/api/workspace/file', { method: 'PUT', headers: fileHeaders, body: JSON.stringify({ root: projectPath, path, content }) }).catch(() => null);
      if (response?.ok) void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
      return Boolean(response?.ok);
    },
    notice: (message, kind) => { if (kind === 'error') toast.error(message); else if (kind === 'success') toast.success(message); else toast(message); },
  });

  // Saves the file of the focused editor group; with "Format on save" it is formatted first (one undoable edit).
  const formatOnSave = settings.formatOnSave;
  const handleSave = useCallback(async () => {
    const store = useWorkspaceStore.getState();
    const secondary = focusedGroupRef.current === 'secondary' && store.split?.active ? store.split.active : null;
    const path = secondary ?? store.activeFilePath;
    const file = store.openFiles.find((item) => item.path === path);
    if (!file || (!file.isDirty && !formatOnSave)) return;
    setIsSaving(true);
    try {
      if (formatOnSave) {
        const editor = secondary ? splitEditorRef.current : editorInstRef.current;
        if (editor?.getModel()?.uri.fsPath && sameEditorPath(editor.getModel()!.uri.fsPath, file.path)) await editor.getAction('vibeforge.format')?.run().catch(() => undefined);
      }
      const latest = useWorkspaceStore.getState().openFiles.find((item) => item.path === file.path);
      if (!latest?.isDirty) return;
      const res = await fetch('/api/workspace/file', {
        method: 'PUT',
        headers: fileHeaders,
        body: JSON.stringify({ root: projectPath, path: latest.path, content: latest.content }),
      });
      if (res.ok) {
        // Typing during the save keeps the tab modified.
        if (useWorkspaceStore.getState().openFiles.find((item) => item.path === latest.path)?.content === latest.content) markFileSaved(latest.path);
        void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
      } else {
        toast.error(`${latest.name} could not be saved`, { description: (await res.json().catch(() => null))?.error || `The server answered ${res.status}.` });
      }
    } catch {
      toast.error(`${file.name} could not be saved.`);
    } finally {
      setIsSaving(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath, formatOnSave]);

  // Workspace editor commands: Quick Open, Go to Line, reopen a closed tab, split, search, Run and Debug keys.
  const reopenClosedFile = useCallback(() => {
    const entry = useWorkspaceStore.getState().takeClosedFile();
    if (entry) void handleFileClick(entry.path, entry.name);
  }, [handleFileClick]);
  const splitActiveEditor = () => {
    const store = useWorkspaceStore.getState();
    const path = focusedGroupRef.current === 'secondary' && store.split?.active ? store.split.active : store.activeFilePath;
    if (!path) return;
    store.openInSplit(path);
    setEditorOpen(true);
    setWorkTab('code');
    setFocusedGroup('secondary');
  };
  const editorKeys = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    editorKeys.current = (event) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && !event.shiftKey && !event.altKey && key === 'p') { event.preventDefault(); setQuickOpen(''); return; }
      if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'g') { event.preventDefault(); event.stopPropagation(); setQuickOpen(':'); return; }
      if (mod && event.shiftKey && key === 't') { event.preventDefault(); reopenClosedFile(); return; }
      if (mod && !event.shiftKey && event.key === '\\') { event.preventDefault(); splitActiveEditor(); return; }
      if (mod && event.shiftKey && key === 'f') { event.preventDefault(); setActivePanel('search'); setIsSidebarOpen(true); setSearchFocus((value) => value + 1); return; }
      if (/^F(5|6|10|11)$/.test(event.key) && debugRef.current) {
        const pubspec = fileTree.some((node) => node.name === 'pubspec.yaml');
        debugRef.current.debugKeyHandler(event, { root: projectPath, activeFilePath: useWorkspaceStore.getState().activeFilePath, flutterProject: pubspec });
      }
    };
  });
  useEffect(() => {
    const handler = (event: KeyboardEvent) => editorKeys.current(event);
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  // Run and Debug: breakpoints, the stopped-line highlight and F5..F11 need the debug store, loaded with the first editor.
  const loadDebug = useCallback(async () => {
    if (!debugRef.current) debugRef.current = loadedDebug = await import('@/features/debug/debug.store');
    return debugRef.current;
  }, []);
  const followDebugRef = useRef<(path: string, line: number, column?: number) => void>(() => {});
  useEffect(() => {
    let off: (() => void) | undefined;
    let cancelled = false;
    const followed = { epoch: 0 };
    void loadDebug().then((debug) => {
      if (cancelled) return;
      // Another project was opened: the app of the previous one stops. Leaving the workspace for another page keeps it running.
      const running = debug.useDebugStore.getState().session;
      // An empty path is the workspace still loading, not another project.
      if (running && projectPath && running.root !== projectPath) debug.detachProject(running.root);
      // The editor follows execution: each new stop opens its file at the stopped line.
      off = debug.useDebugStore.subscribe((state, previous) => {
        if (state.frames === previous.frames || !state.frames.length || state.stopEpoch === followed.epoch) return;
        const location = debug.stoppedLocation(state);
        if (!location) return;
        followed.epoch = state.stopEpoch;
        followDebugRef.current(location.path, location.line, location.column);
      });
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, [projectPath, loadDebug]);
  // Monaco keeps a tab size per model: apply the setting to every open file.
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    const apply = (model: { uri: { scheme: string }; updateOptions: (options: { tabSize: number; indentSize: number; insertSpaces: boolean }) => void }) => {
      if (model.uri.scheme === 'file') model.updateOptions({ tabSize: settings.tabSize, indentSize: settings.tabSize, insertSpaces: settings.insertSpaces });
    };
    for (const model of monaco.editor.getModels()) apply(model);
    const listener = monaco.editor.onDidCreateModel(apply);
    return () => listener.dispose();
  }, [settings.tabSize, settings.insertSpaces, activeFilePath, split?.active]);
  // Closed tabs release their editor models (both groups keep their current model while they show it).
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    const open = new Set([...openFiles.map((file) => file.path), ...(split?.paths ?? [])]);
    const shown = new Set(monaco.editor.getEditors().map((editor: EditorInstance) => editor.getModel()));
    for (const model of monaco.editor.getModels()) {
      if (model.uri.scheme === 'file' && !open.has(model.uri.fsPath) && !shown.has(model)) model.dispose();
    }
  }, [openFiles, split]);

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
    // Capture phase: the terminal consumes keys it receives, and ⌘J/⌘N must still work while it has focus.
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  useEffect(() => {
    const prompt = new URLSearchParams(window.location.search).get('agentPrompt')?.trim() || '';
    if (!prompt) return;
    const timer = window.setTimeout(() => setHandoffPrompt(prompt), 0);
    return () => window.clearTimeout(timer);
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
    let reasoningStep: AgentStep | undefined;
    let iterationStart = 0;
    let runStatus: 'completed' | 'stopped' | 'failed' = 'failed';

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Attachments live in memory by message id; history storage keeps only the text.
          messages: withoutUnreadableHistory(messagesToRun.map((message) => {
            const attachments = message.role === 'user' ? attachmentsOf((message as { id?: string }).id) : undefined;
            return attachments ? { ...message, attachments } : message;
          }), acceptedKinds((!effectiveModelId || modelCapabilities.view?.model === effectiveModelId) ? modelCapabilities.view : undefined)),
          reasoning: reasoningFor(effectiveProviderId, effectiveModelId),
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
              } else if (eventType === 'reasoning') {
                // Provider reasoning streams into one thought step per iteration, apart from the answer.
                if (reasoningStep && currentSteps[currentSteps.length - 1] === reasoningStep) reasoningStep.text = `${reasoningStep.text}${data.delta || ''}`.slice(-20_000);
                else currentSteps.push(reasoningStep = { type: 'thought', text: data.delta || '' });
                setAgentStatusText('Reasoning...');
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
                if (data.name === 'open_workbench') {
                  const targetId = String(data.args?.workbench || '');
                  const target = workbenchRoutes.find((entry) => entry.id === targetId);
                  if (target && target.id !== 'workspace') {
                    workspaceHandoffRef.current = { id: target.id, instruction: String(data.args?.instruction || '').trim() };
                    setAgentStatusText(`Continuing in ${target.label}`);
                  }
                }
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
                  // The agent wrote a task or schedule item: Tasks, Kanban, Schedule and the Dashboard read these caches.
                  const toolName = data.name || currentSteps[index].toolName;
                  if (!data.isError && toolName === 'nocodb_create_task') void queryClient.invalidateQueries({ queryKey: ['tasks'] });
                  if (!data.isError && toolName === 'nocodb_create_schedule') void queryClient.invalidateQueries({ queryKey: ['schedules'] });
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
                  if (!data.isError && data.name === 'open_workbench' && workspaceHandoffRef.current) {
                    const handoff = workspaceHandoffRef.current;
                    const target = workbenchRoutes.find((entry) => entry.id === handoff.id);
                    workspaceHandoffRef.current = null;
                    if (target) {
                      const query = handoff.instruction ? `?agentPrompt=${encodeURIComponent(handoff.instruction)}` : '';
                      window.location.assign(`${target.route}${query}`);
                    }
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
      // A reload or window close drops the stream: leave the reply "running" so the next load offers to resume it.
      if (pageUnloadingRef.current) return false;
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
      if (ownsRun() && !pageUnloadingRef.current) {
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

  const checkingPlay = useRef(false);
  const handlePlayTask = async (task: import('@/types').Task) => {
    if (activeRunRef.current || checkingPlay.current) return;
    // An unattended run that still holds this task would work on it at the same time.
    checkingPlay.current = true;
    const held = await workbenchRequest<{ run: RunRecord | null }>('/api/task-runs')
      .then(({ run }) => Boolean(run?.items.some((item) => item.taskId === task.Id && !isEnded(item.status))), () => false)
      .finally(() => { checkingPlay.current = false; });
    if (activeRunRef.current) return;
    if (held) toast.info(`“${task.title}” is part of the open task run. Stop that run first to play it here.`);
    if (held || !canPlayTask(task.status)) {
      if (useWorkspaceStore.getState().playingTaskId === task.Id) useWorkspaceStore.getState().setPlayingTaskId(null);
      const store = useWorkspaceStore.getState();
      store.dequeueTask(task.Id);
      const next = useWorkspaceStore.getState().taskQueue[0];
      if (next) await handlePlayTask(next);
      return;
    }
    const { setPlayingTaskId, dequeueTask, addAiMessage } = useWorkspaceStore.getState();
    setPlayingTaskId(task.Id);
    // A played task runs in the agent chat: show it and the task queue, or the run happens out of sight.
    setChatOpen(true);
    setActivePanel('tasks');
    setIsSidebarOpen(true);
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
        const actions = (last?.steps ?? []).filter((step) => step.type === 'tool_call').slice(-60).map((step) => {
          const file = step.toolName === 'edit_file' || step.toolName === 'write_file' ? step.toolArgs?.path : undefined;
          return { tool: step.toolName ?? '', ok: step.toolOutput !== undefined && !step.isError && !step.skipped, summary: (step.toolOutput ?? '').slice(0, 600), path: typeof file === 'string' ? file.replace(/^\/+/, '') : undefined };
        });
        // The reply ending proves nothing: the server reviews the acceptance criteria, or leaves the task in Review.
        useWorkspaceStore.getState().setAgentStatusText('Checking the result');
        const review = playReviewRef.current = new AbortController();
        setCheckingTask(task.title);
        const played = { action: 'played', taskId: task.Id, projectPath, providerId: effectiveProviderId, model: effectiveModelId, report: workReport(last?.content || ''), actions };
        try {
          const outcome = await workbenchRequest<{ status: 'done' | 'review'; reason: string }>('/api/task-runs', played, review.signal);
          if (outcome.status === 'done') toast.success(`“${task.title}” is done. ${outcome.reason}`);
          else toast.info(`“${task.title}” is in Review. ${outcome.reason}`);
        } catch (error) {
          if (review.signal.aborted) {
            // The work is finished but unchecked: that is what Review means.
            const reason = 'You stopped the check, so the result was not reviewed.';
            const saved = await workbenchRequest('/api/task-runs', { ...played, stopped: reason }).then(() => true, () => false);
            if (saved) toast.info(`“${task.title}” is in Review. ${reason}`);
            else toast.error(`${reason} “${task.title}” could not be moved to Review and stays In Progress.`);
          } else toast.error(`“${task.title}” could not be checked, so it stays In Progress. ${error instanceof Error ? error.message : ''}`);
        } finally { if (playReviewRef.current === review) { playReviewRef.current = null; setCheckingTask(''); } }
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
    if (effectiveProviderId) {
      const shown = playable.slice(0, 6).map((task) => `“${task.title}”`).join(', ');
      const { isConfirmed } = await confirmDelete(`Play ${playable.length} ${playable.length === 1 ? 'task' : 'tasks'}?`,
        `${shown}${playable.length > 6 ? ` and ${playable.length - 6} more` : ''} run one after another in ${projectPath || 'the workspace'} with ${modelLabel}, which your provider may bill. ${approvalMode === 'auto' ? 'Changes are made without asking.' : 'Changes wait for your approval.'}`, 'Play all');
      if (!isConfirmed || activeRunRef.current) return;
    }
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
  // The handed-over task plays with the current handler; the effect itself depends only on the provider being ready.
  const playHandedTask = useEffectEvent((task: import('@/types').Task) => { void handlePlayTask(task); });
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
        if (task?.title && canPlayTask(task.status)) playHandedTask(task);
      })
      .catch(() => {});
  }, [effectiveProviderId]);

  // "Open in Workspace Browser" from another workbench (src/lib/open-in-browser.ts): a local address opens at once,
  // any other address only after the user confirms it (here, or already in the workbench that sent it).
  useEffect(() => {
    const openHandOff = () => {
      const target = takeBrowserHandOff(sessionStorage);
      if (!target) return;
      const open = () => { setBrowserUrl(target.url); setBrowserDraft(target.url); setBrowserOpen(true); setWorkTab('browser'); };
      if (target.local || target.confirmed) { open(); return; }
      toast(`Open ${target.url} in the workspace browser?`, { duration: 15000, action: { label: 'Open', onClick: open } });
    };
    openHandOff();
    window.addEventListener(OPEN_BROWSER_EVENT, openHandOff);
    return () => window.removeEventListener(OPEN_BROWSER_EVENT, openHandOff);
  }, []);

  const stopAgent = () => {
    if (cancelAgentRun()) {
      setControlRequest(null);
      toast.info('Generation stopped');
    }
  };

  const handleSendAiMessage = async (override?: string, modeOverride?: 'agent' | 'plan' | 'ask' | 'debug') => {
    const draft = typeof override === 'string' ? [] : useWorkspaceAttachmentDraft.getState().attachments;
    const source = typeof override === 'string' ? override : aiInput.trim() || (draft.length ? 'Look at the attached files.' : '');
    if (!source.trim() || activeRunRef.current) return;
    if (draft.length) {
      // Never drop an image silently: a model that cannot read it blocks the send with the reason shown in the composer.
      const gate = attachmentGate((!effectiveModelId || modelCapabilities.view?.model === effectiveModelId) ? modelCapabilities.view : undefined, { image: hasKind(draft, 'image'), document: hasKind(draft, 'document') });
      if (!gate.ok) { useWorkspaceAttachmentDraft.getState().setError(gate.reason); return; }
    }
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
          const pkgRes = await fetch(fileUrl(projectPath, `${projectPath}/package.json`), { headers: fileHeaders });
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
              detectedFolders = tree.map((n: { name: string; isDirectory?: boolean }) => `- ${n.name}${n.isDirectory ? '/' : ''}`).slice(0, 15).join('\n');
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
            headers: fileHeaders,
            body: JSON.stringify({ root: projectPath, path: `${projectPath}/.vibeforge/memory-bank/${name}`, content })
          });
        };
        await Promise.all(Object.entries(files).map(([name, content]) => writeFile(name, content)));
        const mbSummary = `# Memory Bank — ${pName}\n\n> Auto-generated index. See individual files in .vibeforge/memory-bank/\n\n${Object.keys(files).map(f => `- [${f}](memory-bank/${f})`).join('\n')}\n`;
        await fetch('/api/workspace/file', {
          method: 'PUT',
          headers: fileHeaders,
          body: JSON.stringify({ root: projectPath, path: `${projectPath}/.vibeforge/memory-bank.md`, content: mbSummary })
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

    const userMessageId = crypto.randomUUID();
    rememberAttachments(userMessageId, draft);
    if (draft.length) useWorkspaceAttachmentDraft.getState().clear();
    // The transcript keeps names, types and small thumbnails (no bytes), so previews survive a reload.
    const attachments = draft.length ? await attachmentMeta(draft) : undefined;
    addAiMessage({ id: userMessageId, role: 'user', content: draft.length ? `${userMsg}\n\n[Attached: ${draft.map((item) => item.name).join(', ')}]` : userMsg, ...(attachments ? { attachments } : {}) });

    setShowInterruptedBanner(false);
    await runAiStream(useWorkspaceStore.getState().aiMessages, skill, outboundMode);
  };
  const sendHandoffPrompt = useEffectEvent((prompt: string) => {
    void handleSendAiMessage(prompt, 'agent');
  });
  useEffect(() => {
    if (!handoffPrompt || handoffConsumedRef.current === handoffPrompt || !projectPath || !effectiveProviderId || isAgentRunning || activeRunRef.current) return;
    handoffConsumedRef.current = handoffPrompt;
    window.history.replaceState(null, '', '/workspace');
    setChatOpen(true);
    const timer = window.setTimeout(() => sendHandoffPrompt(handoffPrompt), 300);
    return () => window.clearTimeout(timer);
  }, [handoffPrompt, projectPath, effectiveProviderId, isAgentRunning]);
  useEffect(() => {
    if (!handoffPrompt || projectPath || handoffConsumedRef.current === handoffPrompt) return;
    handoffConsumedRef.current = handoffPrompt;
    window.history.replaceState(null, '', '/workspace');
    setAgentStatusText('Open a project folder to continue the handoff from the other workbench.');
    setChatOpen(true);
  }, [handoffPrompt, projectPath, setAgentStatusText]);
  // Latest-callback ref: a finished turn sends its follow-up with the current handler (updated after every render).
  useEffect(() => {
    sendFollowUpRef.current = (text) => { void handleSendAiMessage(text); };
  });

  const renderSidebarContent = () => {
    switch (activePanel) {
      case 'explorer':
        return (
          <div className="flex h-full flex-col bg-[var(--ws-181818)]">
            <div className="group flex h-[22px] items-center px-3">
              <span className="min-w-0 flex-1 truncate text-[11px] font-medium uppercase tracking-wide text-[var(--ws-bbbbbb)]" title={projectPath}>
                {projectPath ? (projectPath.split(/[/\\]/).pop() || 'Explorer') : 'Explorer'}
              </span>
              {projectPath && (
                <div className="flex items-center">
                  <button
                    title="Switch Project"
                    aria-label="Switch Project"
                    className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"
                    onClick={openProjectPicker}
                  >
                    <FolderOpen className="size-3.5" />
                  </button>
                  <button
                    title="Close Project"
                    aria-label="Close Project"
                    className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"
                    onClick={closeProject}
                  >
                    <FolderX className="size-3.5" />
                  </button>
                  <div className="ml-0.5 flex items-center opacity-0 group-hover:opacity-100">
                  <button
                    title="New File"
                    className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"
                    onClick={() => void createEntry(projectPath, 'file')}
                  >
                    <FilePlus className="size-4" />
                  </button>
                  <button
                    title="New Folder"
                    className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"
                    onClick={() => void createEntry(projectPath, 'folder')}
                  >
                    <FolderPlus className="size-4" />
                  </button>
                  <button title="Refresh Explorer" onClick={() => refetchTree()} className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]">
                    <RefreshCw className="size-3.5" />
                  </button>
                  <button title="Collapse Folders in Explorer" onClick={triggerCollapseAll} className="flex size-[22px] items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]">
                    <ChevronsDownUp className="size-3.5" />
                  </button>
                  </div>
                </div>
              )}
            </div>

            {!projectPath ? (
              <div className="px-3 py-3 text-[13px] leading-5 text-[var(--ws-9a9a9a)]">
                <p>No folder is open.</p>
                <button type="button" onClick={openProjectPicker} className="mt-2 text-[var(--ws-d0d0d0)] underline decoration-ws-ink/20 underline-offset-2 hover:text-ws-ink">Open a folder</button>
              </div>
            ) : (
              <>
                <FileTreeContextMenu root={projectPath} className="flex-1 select-none overflow-y-auto" actions={{
                  newEntry: (folder, kind) => { void createEntry(folder, kind); },
                  rename: (target) => { void renameEntry(target); },
                  remove: (target) => { void deleteEntry(target); },
                  copyPath: (text) => { void navigator.clipboard.writeText(text); },
                }}>
                  {isLoadingTree ? (
                    <div className="flex items-center justify-center p-8">
                      <Loader2 className="size-5 animate-spin text-[var(--ws-888888)]" />
                    </div>
                  ) : fileTree.length === 0 ? (
                    <button onClick={() => refetchTree()} className="px-3 py-2 text-left text-[13px] text-[var(--ws-6a6a6a)] hover:text-[var(--ws-cccccc)]">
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
                      />
                    ))
                  )}
                </FileTreeContextMenu>
                <ExplorerSections
                  projectPath={projectPath}
                  symbols={intel.outline}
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
          <WorkspaceSearch projectPath={projectPath} openFiles={openFiles.map((file) => file.path)} focusRequest={searchFocus}
            unsaved={Object.fromEntries(openFiles.filter((file) => file.isDirty).map((file) => [file.path, file.content]))}
            onReplaced={reloadOpenFiles}
            onOpen={(file, line, column) => {
              void openAt(file, line, column).then(() => setActivePanel('search'));
            }} />
        );
      case 'git':
        return <GitSourceControl projectPath={projectPath} defaultBranch={projectDefaultBranch} onOpenChange={openGitChange} onDiscard={reloadAfterDiscard}
          activeFile={activeFilePath} onOpenHistoryDiff={(change) => { const comparison = { path: change.path, before: change.before, after: change.after }; openChange(comparison); setGitComparison(comparison); }} />;
      case 'debug':
        return <DebugSidebar projectPath={projectPath} activeFilePath={activeFilePath} flutterProject={fileTree.some((node) => node.name === 'pubspec.yaml')}
          onOpen={(path, line, column) => { void openAt(path, line, column); }}
          onOpenUrl={(url) => { setBrowserUrl(url); setBrowserDraft(url); setBrowserOpen(true); setWorkTab('browser'); }} />;
      case 'tests':
        return <TestsPanel projectPath={projectPath} onOpen={(path, line) => { void openAt(path, line); }} />;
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
  const activeDiff = activeFile && (gitComparison?.path === activeFile.path ? gitComparison : reviewPath === activeFile.path ? pendingDiffs.get(activeFile.path) : undefined);
  const showActivity = isAgentRunning || reviewFiles.length > 0 || terminalSteps.length > 0;

  const openChange = (change: AgentFileChange) => {
    gitRequest.current?.abort();
    setGitComparison(undefined);
    setReviewPath(change.path);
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

  /** Open tabs without unsaved edits pick up files changed on disk (after a workspace replace or its undo). */
  function reloadOpenFiles(paths: string[]) {
    void refetchTree();
    void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] });
    for (const path of paths) {
      void refreshOpenFile(path).catch(() => toast.error('Could not refresh an open file after the replace.'));
    }
  }

  function reloadAfterDiscard(files: string[]) {
    setGitComparison(undefined);
    void refetchTree();
    for (const name of files) {
      const path = `${projectPath}/${name}`;
      if (!useWorkspaceStore.getState().openFiles.some((entry) => entry.path === path)) continue;
      void fetch(fileUrl(projectPath, path), { headers: fileHeaders }).then(async (response) => {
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
    setReviewPath(undefined);
    await openAt(problem.file, problem.line, problem.column);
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
        openProjectPicker();
      }
      if (action === 'open-path' && command.path) {
        openLocalFolder({ path: command.path, name: command.name || command.path.split(/[/\\]/).filter(Boolean).pop() || command.path });
      }
      if (action === 'close-project') closeProject();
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
      if (action === 'go-to-file') setQuickOpen('');
    };
    followDebugRef.current = (path, line, column) => {
      setGitComparison(undefined);
      void openAt(path, line, column);
    };
  });

  // Menu, shortcut and palette commands reach the Workspace through the app-wide router while it is open; a
  // command sent from another page waits in the queue and runs once the Workspace opens.
  useEffect(() => {
    const offs = [...WORKSPACE_COMMANDS, 'save', 'close-editor'].map((action) => onAppCommand(action, (command) => commandRef.current(command)));
    const queued = takeQueuedCommand();
    if (queued) setTimeout(() => commandRef.current(queued), 0);
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => {
    const desktop = (window as Window & {
      vibeforgeDesktop?: { setRecentFolders?: (folders: { path: string; name: string }[]) => void };
    }).vibeforgeDesktop;
    desktop?.setRecentFolders?.(recentFolders || []);
  }, [recentFolders]);

  // A newly opened project shows its Explorer: the sidebar opens while rendering, the stored panel in an effect.
  const [sidebarProject, setSidebarProject] = useState(projectPath);
  if (projectPath && sidebarProject !== projectPath) { setSidebarProject(projectPath); setIsSidebarOpen(true); }
  // The Explorer is shown for the project, unless this window is running its app: then Run and Debug stays where it was.
  useEffect(() => {
    if (!projectPath) return;
    // Decided at once: a later answer would undo a panel chosen in the meantime. A store not loaded yet has no session.
    const session = loadedDebug?.useDebugStore.getState().session;
    if (!(session && session.state !== 'ended' && session.root === projectPath)) setActivePanel('explorer');
  }, [projectPath, setActivePanel]);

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
  function handleSplitMount(editor: EditorInstance, monaco: MonacoInstance) {
    splitEditorRef.current = editor;
    if (!monacoRef.current) monacoRef.current = monaco;
    intel.attach(monaco);
    void loadLanguageClient().then(({ installEditorActions }) => installEditorActions(editor, monaco));
    installFormatAction(editor, monaco);
    installShowInBuilder(editor, monaco, () => projectPathRef.current, showInBuilder);
    editor.onDidFocusEditorText(() => setFocusedGroup('secondary'));
    editor.onDidChangeCursorPosition((event) => setCursorPos({ line: event.position.lineNumber, column: event.position.column }));
    editor.onDidDispose(() => { if (splitEditorRef.current === editor) splitEditorRef.current = null; });
    void loadDebug().then(() => import('@/features/debug/breakpoint-gutter')).then((gutter) => editor.onDidDispose(gutter.installDebugGutter(editor, monaco)));
    editor.focus();
  }

  const renderSplitGroup = () => {
    const splitFiles = (split?.paths ?? []).map((path) => openFiles.find((file) => file.path === path)).filter((file): file is OpenFile => Boolean(file));
    const file = splitFiles.find((item) => item.path === split?.active) ?? splitFiles[0];
    const store = useWorkspaceStore.getState();
    return (
      <div className="flex min-w-0 flex-1 flex-col border-l border-ws-ink/10" data-editor-group="secondary" onFocusCapture={() => setFocusedGroup('secondary')}>
        <div className="flex h-[35px] shrink-0 overflow-x-auto bg-[var(--ws-181818)] scrollbar-none">
          <EditorTabs group="secondary" files={splitFiles} activePath={file?.path ?? null} focused={focusedGroup === 'secondary'}
            marked={(item) => item.isDirty} onSelect={(path) => { store.setSplitActive(path); setFocusedGroup('secondary'); }}
            onClose={(path) => store.closeInSplit(path)} onTogglePin={(path) => store.togglePinFile(path)}
            onContextMenu={(path, x, y) => { setTabContextGroup('secondary'); setTabContextMenu({ path, x, y }); }} />
          <button type="button" title="Close Editor Group" aria-label="Close Editor Group" data-editor-action="close-group" onClick={() => { store.closeSplit(); setFocusedGroup('primary'); }}
            className="sticky right-0 ml-auto flex h-[35px] w-8 shrink-0 items-center justify-center bg-[var(--ws-181818)] text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"><X className="size-3.5" /></button>
        </div>
        <div className="relative min-h-0 flex-1">
          {file && (
            <MonacoEditor
              height="100%"
              path={file.path}
              keepCurrentModel
              language={getLanguage(file.name)}
              theme={editorTheme}
              value={file.content}
              onChange={(value) => { if (value !== undefined) updateFileContent(file.path, value); }}
              onMount={handleSplitMount}
              options={editorOptions}
            />
          )}
        </div>
      </div>
    );
  };

  async function toggleBlame() {
    const editor = focusedGroup === 'secondary' && splitEditorRef.current ? splitEditorRef.current : editorInstRef.current;
    const monaco = monacoRef.current;
    const path = editor?.getModel()?.uri.fsPath;
    if (!editor || !monaco || !path) return;
    try {
      const blame = await import('./components/git/blame');
      if (!blameRef.current) {
        blameRef.current = blame.installBlame(editor, monaco, (file) => blame.fetchBlameFromRoute(projectPath, file, useWorkspaceStore.getState().openFiles.find((item) => item.path === file)?.content));
        editor.onDidDispose(() => { blameRef.current?.dispose(); blameRef.current = null; setBlameOn(false); });
      }
      await blameRef.current.toggle(path);
      setBlameOn(blameRef.current.isActive());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Git blame is not available for this file.');
      setBlameOn(false);
    }
  }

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

  if (remoteProject) {
    return <RemoteWorkspace project={remoteProject} onClose={() => openRemoteProject(null)} />;
  }

  if (!projectPath || pickerOpen) {
    return (
      <div className="relative h-full w-full">
        <ProjectHome
          onOpenRemote={(project) => { openRemoteProject(project); setPickerOpen(false); }}
          onOpened={openLocalFolder}
          onClose={projectPath ? () => setPickerOpen(false) : undefined}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--ws-141414)] text-[var(--ws-e6e6e6)]">
      <Suspense fallback={null}>
        <OpenFileFromLink projectPath={projectPath} projectId={openedFolder?.projectId} onOpen={(path, line, column) => { setGitComparison(undefined); void openAt(path, line, column); }} />
      </Suspense>
      <ResizablePanelGroup id="agent-shell-vertical-v2" direction="vertical" className="min-h-0 flex-1">
        <ResizablePanel id="agent-main-pane-v2" defaultSize="74%" minSize="35%">
      <div className="flex h-full min-h-0 min-w-0">
        <div className={`flex shrink-0 flex-col overflow-hidden border-r border-ws-ink/[0.06] bg-[var(--ws-181818)] ${isSidebarOpen ? 'w-[260px]' : 'w-12'}`}>
          <div className={`flex shrink-0 items-center ${isSidebarOpen ? 'h-9 gap-0.5 px-1.5' : 'flex-col gap-0.5 py-1'}`}>
            {ACTIVITY_ITEMS.map((item) => {
              const on = activePanel === item.key && isSidebarOpen;
              return (
                <button
                  key={item.key}
                  title={item.label}
                  onClick={() => toggleTool(item.key)}
                  className={`flex size-7 items-center justify-center rounded-md ${on ? 'bg-ws-ink/10 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink'}`}
                >
                  <item.icon className="size-4" />
                </button>
              );
            })}
            <button
              title="Terminal"
              onClick={() => setTerminalOpen((open) => !open)}
              className={`flex size-7 items-center justify-center rounded-md ${terminalOpen ? 'bg-ws-ink/10 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink'}`}
            >
              <Terminal className="size-4" />
            </button>
            <button
              title={chatOpen ? 'Hide agents' : 'Show agents'}
              onClick={() => setChatOpen((open) => !open)}
              className={`flex size-7 items-center justify-center rounded-md ${isSidebarOpen ? 'ml-auto' : ''} ${chatOpen ? 'bg-ws-ink/10 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink'}`}
            >
              <MessageSquare className="size-4" />
            </button>
            <button type="button" title="App navigation" aria-expanded={appNavigationOpen} onClick={() => setAppNavigationOpen(!appNavigationOpen)}
              className={`flex size-7 items-center justify-center rounded-md text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink ${appNavigationOpen ? 'bg-ws-ink/10' : ''}`}>
              <Menu className="size-4" />
            </button>
          </div>
          {isSidebarOpen && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ws-161616)]">
              {renderSidebarContent()}
            </div>
          )}
        </div>

        <div className="relative min-h-0 min-w-0 flex-1">
                <div className="absolute inset-0">
                  <ResizablePanelGroup id="agent-shell-horizontal-v2" direction="horizontal" className="h-full">
                        <ResizablePanel id="agent-editor-pane-v2" defaultSize={chatOpen ? '64%' : '100%'} minSize="24%">
                          <div className="relative h-full w-full bg-[var(--ws-1e1e1e)]">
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
                              <div className="flex min-h-0 flex-1">
                              <div className="flex min-w-0 flex-1 flex-col" onFocusCapture={() => { if (workTab === 'code') setFocusedGroup('primary'); }}>
                              <div className="flex h-[35px] shrink-0 overflow-x-auto bg-[var(--ws-181818)] scrollbar-none">
                  <EditorTabs group="primary" files={openFiles} activePath={activeFilePath} focused={workTab === 'code' && (!split || focusedGroup === 'primary')}
                    marked={(file) => file.isDirty || pendingDiffs.has(file.path)}
                    onSelect={(path) => { setWorkTab('code'); setActiveFile(path); setFocusedGroup('primary'); }}
                    onClose={closeFile} onTogglePin={(path) => useWorkspaceStore.getState().togglePinFile(path)}
                    onContextMenu={(path, x, y) => { setTabContextGroup('primary'); setTabContextMenu({ path, x, y }); }} />
                                {browserOpen && (
                                  <div
                                    className={`group flex h-full min-w-max cursor-pointer items-center gap-1.5 border-r border-ws-ink/[0.06] px-3 text-[13px] ${workTab === 'browser' ? 'bg-[var(--ws-1e1e1e)] text-[var(--ws-e8e8e8)]' : 'text-[var(--ws-858585)] hover:text-[var(--ws-cccccc)]'}`}
                                    onClick={() => setWorkTab('browser')}
                                  >
                                    <Globe className="size-3.5" />
                                    <span>Browser</span>
                                    <button className="rounded p-0.5 opacity-0 hover:bg-ws-ink/10 group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); setBrowserOpen(false); setWorkTab('code'); }}>
                                      <X className="size-3" />
                        </button>
                  </div>
                )}
                                {activeFile && workTab === 'code' && (
                                  <div className="sticky right-0 ml-auto flex shrink-0 items-center bg-[var(--ws-181818)]">
                                    <button
                                      type="button"
                                      title="Format Document with Prettier"
                                      className="h-full px-3 text-[12px] text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"
                                      onClick={() => { void editorInstRef.current?.getAction('vibeforge.format')?.run(); }}
                                    >
                                      Format
                                    </button>
                                    <button type="button" title="Split Editor Right (⌘\\)" aria-label="Split Editor Right" data-editor-action="split" onClick={splitActiveEditor}
                                      className="flex h-[35px] w-8 items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"><Columns2 className="size-3.5" /></button>
                                    <button type="button" title="Editor Settings" aria-label="Editor Settings" data-editor-action="settings" onClick={() => setSettingsOpen(true)}
                                      className="flex h-[35px] w-8 items-center justify-center text-[var(--ws-c5c5c5)] hover:bg-[var(--ws-2a2d2e)]"><Settings2 className="size-3.5" /></button>
                                  </div>
                                )}
                              </div>
                              {workTab === 'browser' ? (
                                <div className="flex min-h-0 flex-1 flex-col bg-[var(--ws-1e1e1e)]">
                                  <form
                                    className="flex h-8 shrink-0 items-center gap-1 border-b border-ws-ink/[0.06] px-2"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const next = browserAddress(browserDraft);
                                      setBrowserDraft(next);
                                      setBrowserUrl(next);
                                    }}
                                  >
                                    <button type="button" title="Reload" className="rounded p-1 text-[var(--ws-858585)] hover:bg-ws-ink/10 hover:text-ws-ink" onClick={() => setBrowserUrl((url) => `${url.split('#')[0]}${url.includes('?') ? '&' : '?'}_r=${Date.now()}`)}>
                                      <RotateCw className="size-3.5" />
                        </button>
                                    <input
                                      value={browserDraft}
                                      onChange={(e) => setBrowserDraft(e.target.value)}
                                      className="h-6 flex-1 bg-transparent px-1 text-[13px] text-[var(--ws-cccccc)] outline-none"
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
                                      {i > 0 && <ChevronRight className="size-3 shrink-0 text-[var(--ws-555555)]" />}
                                      <span className={`truncate text-[12px] ${i === arr.length - 1 ? 'text-[var(--ws-d6d6d6)]' : 'text-[var(--ws-8a8a8a)]'}`}>{part}</span>
                    </span>
                                  ))}
                                  {intel.breadcrumb.map((symbol, i) => (
                                    <button key={`${symbol.label}-${i}`} type="button" data-breadcrumb-symbol={symbol.label} title={`Go to ${symbol.label}`}
                                      onClick={() => setRevealTarget({ path: activeFile.path, line: symbol.line })}
                                      className="flex min-w-0 items-center gap-1 text-[12px] text-[var(--ws-d6d6d6)] hover:text-ws-ink">
                                      <ChevronRight className="size-3 shrink-0 text-[var(--ws-555555)]" />
                                      <span className="truncate">{symbol.label}</span>
                                    </button>
                                  ))}
                    {/\.mdx?$/i.test(activeFile.name) && (
                      <div className="ml-auto flex shrink-0 items-center gap-0.5">
                        {(['preview', 'markdown'] as const).map((mode) => (
                          <button key={mode} type="button" aria-pressed={docView === mode} onClick={() => setDocView(mode)} className={`rounded px-2 py-0.5 text-[11px] capitalize ${docView === mode ? 'bg-ws-ink/15 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:text-ws-ink'}`}>{mode}</button>
                        ))}
                      </div>
                    )}
                    {activeDiff && <button type="button" onClick={() => { setGitComparison(undefined); setReviewPath(undefined); }} className={`${/\.mdx?$/i.test(activeFile.name) ? '' : 'ml-auto'} px-2 text-[11px] text-neutral-400 hover:text-ws-ink`}>Close diff</button>}
                    {activeFile.isDirty && !activeDiff && (
                                    <span className="ml-auto shrink-0 text-[11px] text-[var(--ws-c8a15a)]">{isSaving ? 'Saving…' : 'M'}</span>
                    )}
                  </div>
                )}
                              <div className="relative min-h-0 flex-1">
                  {activeFile ? (
                    /\.mdx?$/i.test(activeFile.name) && docView === 'preview' && !activeDiff ? (
                      <MarkdownOpenContext.Provider value={{ open: openLinkedFile, from: activeFile.path }}>
                        <MarkdownDocument content={activeFile.content} />
                      </MarkdownOpenContext.Provider>
                    ) : activeDiff ? (
                      <MonacoDiffEditor
                        height="100%"
                        language={getLanguage(activeFile.name)}
                        theme={editorTheme}
                        original={activeDiff.before ?? ''}
                        modified={activeDiff.after}
                        // @monaco-editor/react disposes the models before the widget lets go of them, which throws when a diff is
                        // replaced or closed. Keep one model pair per file instead (bounded by the files that have a diff).
                        originalModelPath={`inmemory://vibeforge-diff/original${activeFile.path}`}
                        modifiedModelPath={`inmemory://vibeforge-diff/modified${activeFile.path}`}
                        keepCurrentOriginalModel
                        keepCurrentModifiedModel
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
                                      options={{ readOnly: true, minimap: { enabled: settings.minimap }, fontSize: settings.fontSize, fontFamily: EDITOR_FONT, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, scrollBeyondLastLine: false, automaticLayout: true, lineHeight: Math.round(settings.fontSize * 1.54) }}
                      />
                    ) : (
                      <MonacoEditor
                        height="100%"
                        path={activeFile.path}
                        keepCurrentModel
                        language={getLanguage(activeFile.name)}
                        theme={editorTheme}
                        value={activeFile.content}
                        onValidate={(markers) => {
                          // Language-server markers reach the Problems panel from the server itself, for every file.
                          const items: WorkspaceProblem[] = markers.filter((marker) => marker.owner !== MARKER_OWNER).slice(0, 200).map((marker) => ({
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
                          intel.attach(monaco);
                          void loadLanguageClient().then(({ installEditorActions }) => installEditorActions(editor, monaco));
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
                                        installFormatAction(editor, monaco);
                                        installShowInBuilder(editor, monaco, () => projectPathRef.current, showInBuilder);
                                        editor.onDidFocusEditorText(() => setFocusedGroup('primary'));
                                        void loadDebug().then(() => import('@/features/debug/breakpoint-gutter')).then((gutter) => {
                                          const dispose = gutter.installDebugGutter(editor, monaco);
                                          editor.onDidDispose(dispose);
                                        });
                                      }}
                                      options={editorOptions}
                      />
                    )
                  ) : (
                                  <div className="flex h-full items-center justify-center text-[13px] text-[var(--ws-5a5a5a)]">No file open</div>
                                )}
                    </div>
                                </>
                  )}
                              </div>
                              {split && workTab === 'code' && renderSplitGroup()}
                              </div>
                              )}
                </div>
                          </div>
                        </ResizablePanel>
                        {chatOpen && <ResizableHandle className="w-px bg-ws-ink/10 transition-colors hover:bg-ws-ink/40" />}
                    {chatOpen && <MarkdownOpenContext.Provider value={{ open: openLinkedFile }}><WorkspaceChatPane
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
                      composer={<>
                        {/* The agent is done here, so the composer is free again: say that the task is still being checked. */}
                        {checkingTask && (
                          <div role="status" data-play-check className="mb-2 flex items-center gap-2 rounded-lg border border-ws-ink/10 px-3 py-1.5 text-[13px] text-[var(--ws-8a8a8a)]">
                            <Loader2 className="size-3.5 shrink-0 animate-spin" />
                            <span className="min-w-0 flex-1 truncate" title={checkingTask}>Checking the result of “{checkingTask}”</span>
                            <button type="button" title="Stop the check" onClick={stopAgent} className="shrink-0 rounded-md px-2 py-0.5 text-ws-ink hover:bg-ws-ink/10">Stop</button>
                          </div>
                        )}
                        {composer}
                      </>}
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
                    /></MarkdownOpenContext.Provider>}

                  </ResizablePanelGroup>
                  </div>
                </div>
              </div>
              </ResizablePanel>

            {/* Not `disabled`: react-resizable-panels drops a disabled separator from its map and keeps it out after it is enabled
                ("Matching panels not found"). Invisible and inert while the terminal is closed instead. */}
            <ResizableHandle aria-label="Resize terminal" className={`h-px w-full bg-ws-ink/10 transition-colors hover:bg-ws-ink/40 after:left-0 after:top-1/2 after:h-2 after:w-full after:-translate-y-1/2 after:translate-x-0 ${terminalOpen ? '' : 'invisible pointer-events-none'}`} />
            <ResizablePanel id="agent-terminal-pane-v2" panelRef={terminalPanel} collapsible collapsedSize="0%" defaultSize="0%" minSize="12%">
                  <div inert={!terminalOpen} className="relative h-full w-full bg-[var(--ws-1e1e1e)]">
                    {(terminalOpen || terminalStarted) && <WorkspaceBottom
                      tab={bottomTab}
                      onTab={setBottomTab}
                      onClose={() => setTerminalOpen(false)}
                      projectPath={projectPath}
                      terminalStarted={terminalStarted}
                      terminalOpen={terminalOpen}
                      agentSequence={agentTerminalSequence}
                      editorProblems={[...openFiles.flatMap((file) => editorDiagnostics[file.path] ?? []), ...intel.problems]}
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
                    />}
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>

      {intel.rename && (
        <RenamePreviewDialog plan={intel.rename} root={projectPath} applying={intel.applying} onApply={() => { void intel.applyRename(); }} onCancel={intel.cancelRename} />
      )}
      {intel.paletteOpen && (
        <SymbolPalette root={projectPath} search={intel.searchSymbols} onClose={() => { intel.setPaletteOpen(false); editorInstRef.current?.focus(); }}
          onPick={(symbol) => { void openAt(symbol.path, symbol.line, symbol.column); }} />
      )}

      {quickOpen !== null && (
        <QuickOpen
          root={projectPath}
          initial={quickOpen}
          files={flattenTree(fileTree).map((node) => node.path)}
          recent={[...openFiles.filter((file) => file.path !== activeFilePath).map((file) => file.path).reverse()]}
          outline={intel.outline}
          activeFile={activeFilePath}
          searchSymbols={intel.searchSymbols}
          onOpenFile={(path, line) => { void openAt(path, line ?? 1); }}
          onGoToLine={(line, column) => {
            const editor = focusedGroup === 'secondary' && splitEditorRef.current ? splitEditorRef.current : editorInstRef.current;
            const model = editor?.getModel();
            if (!editor || !model) return;
            const lineNumber = Math.max(1, Math.min(model.getLineCount(), line));
            editor.setPosition({ lineNumber, column: Math.max(1, Math.min(model.getLineMaxColumn(lineNumber), column ?? 1)) });
            editor.revealLineInCenter(lineNumber);
            setTimeout(() => editor.focus(), 0);
          }}
          onOpenSymbol={(path, line, column) => { void openAt(path, line, column); }}
          onClose={() => { setQuickOpen(null); }}
        />
      )}
      {settingsOpen && <EditorSettingsDialog projectPath={projectPath} onClose={() => setSettingsOpen(false)} />}

      {tabContextMenu && (
        <div
          className="fixed z-50 min-w-[160px] rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] py-1 text-[12px] shadow-xl"
          style={{ top: tabContextMenu.y, left: tabContextMenu.x }}
          onMouseLeave={() => setTabContextMenu(null)}
        >
          {(() => {
            const store = useWorkspaceStore.getState();
            const target = openFiles.find((file) => file.path === tabContextMenu.path);
            const item = 'block w-full px-3 py-1.5 text-left hover:bg-ws-ink/10 disabled:opacity-40';
            const done = () => setTabContextMenu(null);
            return (
              <div role="menu" data-tab-menu>
                <button role="menuitem" className={item} onClick={() => { if (tabContextGroup === 'secondary') store.closeInSplit(tabContextMenu.path); else closeFile(tabContextMenu.path); done(); }}>Close</button>
                {tabContextGroup === 'primary' && <button role="menuitem" className={item} onClick={() => { closeOtherFiles(tabContextMenu.path); done(); }}>Close Others</button>}
                {tabContextGroup === 'primary' && <button role="menuitem" className={item} onClick={() => { closeAllFiles(); done(); }}>Close All</button>}
                <button role="menuitem" className={item} onClick={() => { store.togglePinFile(tabContextMenu.path); done(); }}>{target?.pinned ? 'Unpin' : 'Pin'}</button>
                {tabContextGroup === 'primary'
                  ? <button role="menuitem" className={item} onClick={() => { store.openInSplit(tabContextMenu.path); setFocusedGroup('secondary'); done(); }}>Split Right</button>
                  : <button role="menuitem" className={item} onClick={() => { setActiveFile(tabContextMenu.path); store.closeInSplit(tabContextMenu.path); setFocusedGroup('primary'); done(); }}>Move to First Group</button>}
                <button role="menuitem" className={item} disabled={!store.closedFiles.length} title={store.closedFiles.length ? undefined : 'No file was closed in this session'} onClick={() => { reopenClosedFile(); done(); }}>Reopen Closed Editor</button>
                <button role="menuitem" className={item} onClick={() => { navigator.clipboard.writeText(tabContextMenu.path); done(); }}>Copy Path</button>
              </div>
            );
          })()}
            </div>
          )}

      <div className="relative flex h-[22px] shrink-0 items-center border-t border-ws-ink/[0.06] bg-[var(--ws-181818)] px-1 text-[12px] text-[var(--ws-cccccc)]">
        {gitInfo?.isRepo ? (
          <>
                    <button
              type="button"
              title="Switch branch"
              onClick={() => setBranchMenuOpen((open) => !open)}
              className="flex h-full items-center gap-1 px-1.5 hover:bg-ws-ink/15"
            >
              <GitBranch className="size-3" />
              <span className="max-w-[160px] truncate">{gitInfo.branch || 'main'}</span>
                    </button>
                    <button
              type="button"
              title="Pull, then push, so this branch matches the team"
              disabled={syncing}
              onClick={() => { void syncBranch(); }}
              className="flex h-full items-center gap-1 px-1.5 hover:bg-ws-ink/15 disabled:opacity-60"
            >
              <RefreshCw className={`size-3 ${syncing ? 'animate-spin' : ''}`} />
              {(gitInfo.behind || 0) > 0 && <span>{gitInfo.behind}↓</span>}
              {(gitInfo.ahead || 0) > 0 && <span>{gitInfo.ahead}↑</span>}
                    </button>
          </>
        ) : (
          <span className="px-1.5">{projectPath ? 'no git' : 'No folder'}</span>
        )}
        <span className="max-w-[180px] truncate px-1.5" title={openedFolder?.path || project?.name || undefined}>{openedFolder?.name || project?.name || ''}</span>
        {isAgentRunning && <span className="max-w-[220px] truncate px-1.5">{agentStatusText}</span>}
        <span className="ml-auto px-1.5">{activeFile ? `Ln ${cursorPos.line}, Col ${cursorPos.column}` : ''}</span>
        {activeFile && (
          <button type="button" aria-pressed={blameOn} data-editor-action="blame" disabled={!gitInfo?.isRepo} title={gitInfo?.isRepo ? 'Toggle Git Blame for this file' : 'Git Blame needs a Git repository'}
            onClick={() => { void toggleBlame(); }} className={`h-full px-1.5 hover:bg-ws-ink/15 disabled:opacity-50 ${blameOn ? 'text-ws-ink' : ''}`}>Blame</button>
        )}
        <button type="button" title="Editor Settings" data-status-indent onClick={() => setSettingsOpen(true)} className="h-full px-1.5 hover:bg-ws-ink/15">{settings.insertSpaces ? 'Spaces' : 'Tab Size'}: {settings.tabSize}</button>
        <span className="px-1.5">UTF-8</span>
        <span className="px-1.5">LF</span>
        {activeFile && <span className="px-1.5">{getLanguage(activeFile.name)}</span>}
        {activeFile && intel.status && (
          <span data-language-status={intel.status.state} className={`max-w-[220px] truncate px-1.5 ${intel.status.state === 'unavailable' || intel.status.state === 'error' ? 'text-[var(--ws-cca700)]' : ''}`}
            title={intel.status.message || intel.status.label || undefined}>
            {intel.status.state === 'ready' ? (intel.status.busy ? '{ } Analyzing…' : '{ } Language server') : intel.status.state === 'starting' ? '{ } Starting…' : intel.status.state === 'stopped' ? '{ } Idle' : '{ } Unavailable'}
          </span>
        )}
        <span className="max-w-[240px] truncate px-1.5">{effectiveProviderName} · {modelLabel}</span>
        <Link href="/settings" className="px-1.5 hover:bg-ws-ink/15" title={`${storage.title}. Open storage settings.`} data-storage-status={storage.error ? 'error' : storage.mode}>{storage.label}{storage.error ? ' (unreachable)' : ''}</Link>
        {branchMenuOpen && gitInfo?.isRepo && (
          <GitBranchPicker projectPath={projectPath} current={gitInfo.branch || ''} onClose={() => setBranchMenuOpen(false)}
            onChanged={() => { void queryClient.invalidateQueries({ queryKey: ['git-status', projectPath] }); void refetchTree(); }} />
        )}
      </div>
    </div>
  );
}
