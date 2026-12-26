import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AgentTodoList, TodoStatus, Task } from '@/types';
import { saveSessionsToIDB, deleteSessionFromIDB } from '@/lib/session-storage';
import type { AgentFileChange } from '@/lib/agent-changes';
import { deriveSessionTitle } from '@/lib/agent-session-title';

export interface OpenFile {
  path: string;
  name: string;
  content: string;
  /** Binary files are represented by a file preview state, never decoded into Monaco source text. */
  isBinary?: boolean;
  isDirty: boolean;
  isDeleted?: boolean;
  tag?: 'created' | 'edited';
  /** Pinned tabs stay first and survive Close Others / Close All. */
  pinned?: boolean;
}

export type AgentToolFileChange = AgentFileChange & { id: string; root: string };

/** The second editor group (side by side). Its tabs share the open file buffers of the first group. */
export type SplitGroup = { paths: string[]; active: string | null };

export type EditorTheme = 'app' | 'vs' | 'vs-dark' | 'hc-black' | 'hc-light';
export type EditorSettings = {
  tabSize: number;
  insertSpaces: boolean;
  fontSize: number;
  formatOnSave: boolean;
  /** 'app' follows the app's light or dark theme. */
  theme: EditorTheme;
  wordWrap: boolean;
  minimap: boolean;
  inlayHints: boolean;
};
export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  tabSize: 2, insertSpaces: true, fontSize: 13, formatOnSave: true, theme: 'app', wordWrap: true, minimap: true, inlayHints: true,
};
const SETTING_LIMITS = { tabSize: [1, 8], fontSize: [8, 32] } as const;

/** User settings with the project's own overrides on top. */
export function resolveEditorSettings(settings: { user: Partial<EditorSettings>; projects: Record<string, Partial<EditorSettings>> }, project: string): EditorSettings {
  return { ...DEFAULT_EDITOR_SETTINGS, ...settings.user, ...(project ? settings.projects[project] : undefined) };
}

/** What the transcript keeps of an attached file: its name, type and (for images) a small thumbnail, never its bytes. */
export type AiAttachmentMeta = { id: string; name: string; mimeType: string; kind: 'image' | 'document' | 'text'; size: number; thumbnail?: string };

export interface AgentStep {
  type: 'thought' | 'tool_call' | 'tool_result' | 'content';
  text?: string;
  toolId?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolOutput?: string;
  isError?: boolean;
  needsApproval?: boolean;
  approvalId?: string;
  skipped?: boolean;
  fileChange?: AgentFileChange;
  reviewStatus?: 'kept' | 'reverted';
}

export interface AiMessage {
  id?: string;
  workspacePath?: string;
  startedAt?: string;
  mode?: 'agent' | 'plan' | 'ask' | 'debug';
  status?: 'running' | 'stopped' | 'completed' | 'failed';
  role: 'user' | 'assistant' | 'system';
  content: string;
  steps?: AgentStep[];
  model?: string;
  provider?: string;
  attachments?: AiAttachmentMeta[];
  /** Internal cross-workbench continuation; render as a status notice, never as user-authored text. */
  handoff?: { from: string; to: string };
}

export interface ChatSession {
  id: string;
  title: string;
  messages: AiMessage[];
  createdAt: string;
  planDraft?: string;
}

export type SidePanel = 'explorer' | 'search' | 'git' | 'debug' | 'tests' | 'tasks';
export type BottomTab = 'problems' | 'output' | 'debug' | 'terminal' | 'ports' | 'git-diff' | 'agent-logs';

interface WorkspaceState {
  openFiles: OpenFile[];
  activeFilePath: string | null;
  agentToolChanges: AgentToolFileChange[];
  activePanel: SidePanel;
  bottomTab: BottomTab;
  aiMessages: AiMessage[];
  collapseAllTrigger: number;
  chatSessions: ChatSession[];
  activeChatSessionId: string | null;
  planDraft: string;
  isAgentRunning: boolean;
  agentStatusText: string;
  activeTodoList: AgentTodoList | null;
  approvalMode: 'manual' | 'auto';
  contextUsedTokens: number;
  contextLimit: number;
  isAutoCompactEnabled: boolean;
  isAiPanelOpen: boolean;
  expandedFolders: Record<string, boolean>;

  taskQueue: Task[];
  playingTaskId: number | null;

  /** Recently closed tabs, newest last (Reopen Closed Editor). */
  closedFiles: { path: string; name: string }[];
  split: SplitGroup | null;
  editorSettings: { user: Partial<EditorSettings>; projects: Record<string, Partial<EditorSettings>> };
  togglePinFile: (path: string) => void;
  takeClosedFile: () => { path: string; name: string } | undefined;
  openInSplit: (path: string) => void;
  moveFileToSplit: (path: string) => void;
  setSplitActive: (path: string) => void;
  closeInSplit: (path: string) => void;
  closeSplit: () => void;
  setEditorSetting: <K extends keyof EditorSettings>(scope: 'user' | string, key: K, value: EditorSettings[K] | undefined) => void;

  openFile: (path: string, name: string, content: string, isBinary?: boolean) => void;
  recordAgentToolChange: (change: AgentToolFileChange) => void;
  closeFile: (path: string) => void;
  closeAllFiles: () => void;
  /** Keeps each project's editor tabs apart: saves the current tabs (unsaved edits included) under `from` and shows `to`'s. */
  switchProjectFiles: (from: string, to: string) => void;
  filesByProject: Record<string, { openFiles: OpenFile[]; activeFilePath: string | null; split?: SplitGroup | null }>;
  closeOtherFiles: (path: string) => void;
  setActiveFile: (path: string) => void;
  updateFileContent: (path: string, content: string) => void;
  markFileSaved: (path: string) => void;
  markFileDeleted: (path: string, deleted: boolean) => void;
  markFileTag: (path: string, tag: 'created' | 'edited' | null) => void;
  setActivePanel: (panel: SidePanel) => void;
  setBottomTab: (tab: BottomTab) => void;
  setAiPanelOpen: (isOpen: boolean) => void;
  addAiMessage: (msg: AiMessage) => void;
  updateAiMessage: (id: string, update: Partial<Pick<AiMessage, 'content' | 'steps' | 'status'>>) => void;
  markAgentChanges: (sessionId: string | null, changes: Set<AgentFileChange>, status: 'kept' | 'reverted') => void;
  clearAiMessages: () => void;
  setPlanDraft: (draft: string) => void;
  triggerCollapseAll: () => void;
  saveChatSession: () => void;
  loadChatSession: (id: string) => void;
  deleteChatSession: (id: string) => void;
  clearChatHistory: () => void;
  newChatSession: () => void;
  setAgentRunning: (running: boolean, status?: string) => void;
  setAgentStatusText: (text: string) => void;
  setActiveTodoList: (list: AgentTodoList | null) => void;
  updateTodoItemStatus: (itemId: string, status: TodoStatus) => void;
  dismissTodoList: () => void;
  setApprovalMode: (mode: 'manual' | 'auto') => void;
  setContextUsage: (used: number, limit: number) => void;
  setAutoCompactEnabled: (enabled: boolean) => void;
  toggleFolder: (path: string, expanded: boolean) => void;
  collapseAllFolders: () => void;
  setTaskQueue: (tasks: Task[]) => void;
  setPlayingTaskId: (id: number | null) => void;
  dequeueTask: (id: number) => void;
  clearTaskQueue: () => void;
}

function remember(list: { path: string; name: string }[], closed: OpenFile[]) {
  const paths = new Set(closed.map((f) => f.path));
  return [...list.filter((entry) => !paths.has(entry.path)), ...closed.map((f) => ({ path: f.path, name: f.name }))].slice(-20);
}

function withoutSplitPaths(split: SplitGroup | null, paths: string[]): SplitGroup | null {
  if (!split) return null;
  const gone = new Set(paths);
  const remaining = split.paths.filter((p) => !gone.has(p));
  if (!remaining.length) return null;
  const index = split.active ? split.paths.indexOf(split.active) : 0;
  return { paths: remaining, active: split.active && !gone.has(split.active) ? split.active : remaining[Math.min(Math.max(0, index), remaining.length - 1)] };
}

const INITIAL_MESSAGES: AiMessage[] = [
  { role: 'assistant', content: 'Hello! I\'m ready to help you with the current project. What would you like to build?' },
];

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      openFiles: [],
      activeFilePath: null,
      agentToolChanges: [],
      filesByProject: {},
      activePanel: 'explorer',
      bottomTab: 'terminal',
      collapseAllTrigger: 0,
      aiMessages: [...INITIAL_MESSAGES],
      chatSessions: [],
      activeChatSessionId: null,
      planDraft: '',
      isAgentRunning: false,
      agentStatusText: 'Analyzing your request...',
      activeTodoList: null,
      approvalMode: 'auto',
      contextUsedTokens: 0,
      contextLimit: 128000,
      isAutoCompactEnabled: false,
      isAiPanelOpen: true,
      expandedFolders: {},
      taskQueue: [],
      playingTaskId: null,
      closedFiles: [],
      split: null,
      editorSettings: { user: {}, projects: {} },

      openFile: (path, name, content, isBinary = false) => {
        const existing = get().openFiles.find((f) => f.path === path);
        if (existing) {
          set((state) => ({
            openFiles: state.openFiles.map((f) =>
              f.path === path ? { ...f, isDeleted: false, tag: f.tag } : f
            ),
            activeFilePath: path,
            split: withoutSplitPaths(state.split, [path]),
          }));
          return;
        }
        set((state) => ({
          openFiles: [...state.openFiles, { path, name, content, isBinary, isDirty: false, isDeleted: false }],
          activeFilePath: path,
        }));
      },

      recordAgentToolChange: (change) => set((state) => {
        const prior = state.agentToolChanges.find((item) => item.path === change.path);
        const current = state.openFiles.find((file) => file.path === change.path);
        if (current?.isDirty) return state;
        const openFiles = current
          ? state.openFiles.map((file) => file.path === change.path
            ? { ...file, content: change.after, isDirty: false, isDeleted: false, tag: change.before === null ? 'created' as const : 'edited' as const }
            : file)
          : [...state.openFiles, {
            path: change.path,
            name: change.path.split(/[\\/]/).pop() || 'file',
            content: change.after,
            isDirty: false,
            isDeleted: false,
            tag: change.before === null ? 'created' as const : 'edited' as const,
          }];
        return {
          openFiles,
          activeFilePath: change.path,
          agentToolChanges: [...state.agentToolChanges.filter((item) => item.path !== change.path), {
            ...change,
            before: prior ? prior.before : change.before,
          }].slice(-50),
        };
      }),

      closeFile: (path) => {
        set((state) => {
          const index = state.openFiles.findIndex((f) => f.path === path);
          if (index < 0) return {};
          const filtered = state.openFiles.filter((f) => f.path !== path);
          let newActive = state.activeFilePath;
          if (state.activeFilePath === path) {
            // The neighbour of the closed tab becomes active, as in other editors.
            newActive = filtered.length > 0 ? filtered[Math.min(index, filtered.length - 1)].path : null;
          }
          return { openFiles: filtered, activeFilePath: newActive, closedFiles: remember(state.closedFiles, [state.openFiles[index]]), split: withoutSplitPaths(state.split, [path]) };
        });
      },

      closeAllFiles: () => {
        set((state) => {
          const kept = state.openFiles.filter((f) => f.pinned);
          const closed = state.openFiles.filter((f) => !f.pinned);
          return {
            openFiles: kept, activeFilePath: kept.some((f) => f.path === state.activeFilePath) ? state.activeFilePath : kept[0]?.path ?? null,
            closedFiles: remember(state.closedFiles, closed), split: withoutSplitPaths(state.split, closed.map((f) => f.path)),
          };
        });
      },

      togglePinFile: (path) => {
        set((state) => {
          const files = state.openFiles.map((f) => (f.path === path ? { ...f, pinned: !f.pinned } : f));
          // Pinned tabs come first, in the order they were pinned; the others keep their order.
          return { openFiles: [...files.filter((f) => f.pinned), ...files.filter((f) => !f.pinned)] };
        });
      },

      takeClosedFile: () => {
        const state = get();
        const open = new Set(state.openFiles.map((f) => f.path));
        const remaining = [...state.closedFiles];
        let entry: { path: string; name: string } | undefined;
        while (remaining.length && !entry) { const candidate = remaining.pop()!; if (!open.has(candidate.path)) entry = candidate; }
        set({ closedFiles: remaining });
        return entry;
      },

      openInSplit: (path) => {
        set((state) => {
          if (!state.openFiles.some((f) => f.path === path)) return {};
          const paths = state.split?.paths.includes(path) ? state.split.paths : [...(state.split?.paths ?? []), path];
          const nextPrimary = state.openFiles.find((file) => file.path !== path && !paths.includes(file.path));
          return { split: { paths, active: path }, ...(state.activeFilePath === path ? { activeFilePath: nextPrimary?.path ?? null } : {}) };
        });
      },
      moveFileToSplit: (path) => {
        set((state) => {
          if (!state.openFiles.some((file) => file.path === path)) return {};
          const paths = state.split?.paths.includes(path) ? state.split.paths : [...(state.split?.paths ?? []), path];
          const nextPrimary = state.openFiles.find((file) => file.path !== path && !paths.includes(file.path));
          return {
            split: { paths, active: path },
            ...(state.activeFilePath === path ? { activeFilePath: nextPrimary?.path ?? null } : {}),
          };
        });
      },
      setSplitActive: (path) => set((state) => (state.split?.paths.includes(path) ? { split: { ...state.split, active: path } } : {})),
      closeInSplit: (path) => set((state) => ({ split: withoutSplitPaths(state.split, [path]) })),
      closeSplit: () => set({ split: null }),

      setEditorSetting: (scope, key, value) => {
        set((state) => {
          const limits = (SETTING_LIMITS as Record<string, readonly [number, number]>)[key];
          const clean = typeof value === 'number' && limits ? Math.round(Math.min(limits[1], Math.max(limits[0], value))) : value;
          const apply = (current: Partial<EditorSettings> | undefined) => {
            const next = { ...current };
            if (clean === undefined) delete next[key]; else next[key] = clean as EditorSettings[typeof key];
            return next;
          };
          return scope === 'user'
            ? { editorSettings: { ...state.editorSettings, user: apply(state.editorSettings.user) } }
            : { editorSettings: { ...state.editorSettings, projects: { ...state.editorSettings.projects, [scope]: apply(state.editorSettings.projects[scope]) } } };
        });
      },

      switchProjectFiles: (from, to) => {
        // The first project of a session adopts whatever is open; nothing to save yet.
        if (from === to || !from) return;
        set((state) => {
          const filesByProject = { ...state.filesByProject };
          filesByProject[from] = { openFiles: state.openFiles, activeFilePath: state.activeFilePath, split: state.split };
          const next = (to && filesByProject[to]) || { openFiles: [], activeFilePath: null, split: null };
          if (to) delete filesByProject[to];
          return { filesByProject, openFiles: next.openFiles, activeFilePath: next.activeFilePath, split: next.split ?? null, closedFiles: [] };
        });
      },

      closeOtherFiles: (path) => {
        set((state) => {
          const target = state.openFiles.find((f) => f.path === path);
          if (!target) return {};
          const closed = state.openFiles.filter((f) => f.path !== path && !f.pinned);
          return {
            openFiles: state.openFiles.filter((f) => f.path === path || f.pinned), activeFilePath: path,
            closedFiles: remember(state.closedFiles, closed), split: withoutSplitPaths(state.split, closed.map((f) => f.path)),
          };
        });
      },

      setActiveFile: (path) => set({ activeFilePath: path }),

      updateFileContent: (path, content) => {
        set((state) => ({
          openFiles: state.openFiles.map((f) =>
            f.path === path ? { ...f, content, isDirty: true } : f
          ),
        }));
      },

      markFileSaved: (path) => {
        set((state) => ({
          openFiles: state.openFiles.map((f) =>
            f.path === path ? { ...f, isDirty: false } : f
          ),
        }));
      },

      markFileDeleted: (path, deleted) => {
        set((state) => ({
          openFiles: state.openFiles.map((f) =>
            f.path === path ? { ...f, isDeleted: deleted } : f
          ),
        }));
      },

      markFileTag: (path, tag) => {
        set((state) => ({
          openFiles: state.openFiles.map((f) =>
            f.path === path ? { ...f, tag: tag || undefined, isDeleted: false } : f
          ),
        }));
      },

      setActivePanel: (panel) => set({ activePanel: panel }),
      setBottomTab: (tab) => set({ bottomTab: tab }),
      setAiPanelOpen: (isOpen) => set({ isAiPanelOpen: isOpen }),

      addAiMessage: (msg) => {
        set((state) => ({
          aiMessages: [...state.aiMessages, msg],
        }));
      },
      updateAiMessage: (id, update) => {
        set((state) => {
          const index = state.aiMessages.findIndex((message) => message.id === id);
          if (index === -1) return state;
          const aiMessages = [...state.aiMessages];
          aiMessages[index] = { ...aiMessages[index], ...update };
          return { aiMessages };
        });
      },
      markAgentChanges: (sessionId, changes, status) => {
        const update = (messages: AiMessage[]) => messages.map((message) => ({
          ...message,
          steps: message.steps?.map((step) => step.fileChange && changes.has(step.fileChange)
            ? { ...step, reviewStatus: status }
            : step),
        }));
        const state = get();
        const active = state.activeChatSessionId === sessionId;
        const aiMessages = active ? update(state.aiMessages) : state.aiMessages;
        const chatSessions = state.chatSessions.map((session) => session.id === sessionId
          ? { ...session, messages: active ? aiMessages : update(session.messages) }
          : session);
        set({ aiMessages, chatSessions });
        void saveSessionsToIDB(chatSessions);
      },
      clearAiMessages: () => {
        set({
          aiMessages: [...INITIAL_MESSAGES],
          activeChatSessionId: null,
          planDraft: '',
          contextUsedTokens: 0,
        });
      },
      setPlanDraft: (draft) => set({ planDraft: draft }),
      triggerCollapseAll: () => set((state) => ({ collapseAllTrigger: state.collapseAllTrigger + 1 })),

      saveChatSession: () => {
        const { aiMessages, activeChatSessionId, chatSessions, planDraft } = get();
        const nonInitial = aiMessages.filter((m) => m.role !== 'assistant' || m.content !== INITIAL_MESSAGES[0].content);
        if (nonInitial.length === 0) return;

        const firstUser = aiMessages.find((m) => m.role === 'user');
        const title = firstUser ? deriveSessionTitle(firstUser.content) : `Session ${new Date().toLocaleTimeString()}`;

        if (activeChatSessionId) {
          const newSessions = chatSessions.map((s) =>
            s.id === activeChatSessionId
              ? { ...s, messages: [...aiMessages], title, planDraft }
              : s
          );
          set({ chatSessions: newSessions });
          saveSessionsToIDB(newSessions);
        } else {
          const newSession: ChatSession = {
            id: crypto.randomUUID(),
            title,
            messages: [...aiMessages],
            createdAt: new Date().toISOString(),
            planDraft,
          };
          const newSessions = [newSession, ...chatSessions];
          set({
            chatSessions: newSessions,
            activeChatSessionId: newSession.id,
          });
          saveSessionsToIDB(newSessions);
        }
      },

      loadChatSession: (id) => {
        const { chatSessions } = get();
        const session = chatSessions.find((s) => s.id === id);
        if (!session) return;
        const charCount = session.messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
        const estTokens = Math.round(charCount / 4);
        set({
          aiMessages: [...session.messages],
          activeChatSessionId: id,
          planDraft: session.planDraft ?? '',
          contextUsedTokens: estTokens,
        });
      },

      deleteChatSession: (id) => {
        set((state) => {
          const filtered = state.chatSessions.filter((s) => s.id !== id);
          deleteSessionFromIDB(id, state.chatSessions);
          const wasActive = state.activeChatSessionId === id;
          return {
            chatSessions: filtered,
            ...(wasActive ? {
              activeChatSessionId: null,
              planDraft: '',
              aiMessages: [...INITIAL_MESSAGES],
              contextUsedTokens: 0,
            } : {}),
          };
        });
      },

      clearChatHistory: () => {
        set({ chatSessions: [], activeChatSessionId: null, aiMessages: [...INITIAL_MESSAGES], planDraft: '', contextUsedTokens: 0 });
        void saveSessionsToIDB([]);
      },

      newChatSession: () => {
        get().saveChatSession();
        const state = get();
        let sessions = state.chatSessions;
        if (!state.activeChatSessionId) {
          sessions = [{
            id: crypto.randomUUID(),
            title: 'New Agent',
            messages: [...state.aiMessages],
            createdAt: new Date().toISOString(),
            planDraft: state.planDraft,
          }, ...sessions];
        }
        const fresh: ChatSession = {
          id: crypto.randomUUID(),
          title: 'New Agent',
          messages: [...INITIAL_MESSAGES],
          createdAt: new Date().toISOString(),
          planDraft: '',
        };
        sessions = [fresh, ...sessions];
        set({
          chatSessions: sessions,
          aiMessages: [...INITIAL_MESSAGES],
          activeChatSessionId: fresh.id,
          planDraft: '',
          contextUsedTokens: 0,
        });
        void saveSessionsToIDB(sessions);
      },

      setAgentRunning: (running, status) => {
        set({
          isAgentRunning: running,
          ...(status ? { agentStatusText: status } : {}),
        });
      },

      setAgentStatusText: (text) => set({ agentStatusText: text }),

      setActiveTodoList: (list) => set({ activeTodoList: list }),

      updateTodoItemStatus: (itemId, status) => {
        set((state) => {
          const todo = state.activeTodoList;
          if (!todo) return {};
          const items = todo.items.map((item) =>
            item.id === itemId ? { ...item, status, updatedAt: new Date().toISOString() } : item
          );
          const allDone = items.every((i) => i.status === 'done' || i.status === 'skipped');
          return {
            activeTodoList: {
              ...todo,
              items,
              status: allDone ? 'completed' : 'active',
              updatedAt: new Date().toISOString(),
              ...(allDone ? { completedAt: new Date().toISOString() } : {}),
            },
          };
        });
      },

      dismissTodoList: () => {
        set((state) => {
          if (!state.activeTodoList) return {};
          return {
            activeTodoList: {
              ...state.activeTodoList,
              dismissedByUser: true,
              status: 'dismissed',
              updatedAt: new Date().toISOString(),
            },
          };
        });
      },

      setApprovalMode: (mode) => set({ approvalMode: mode }),

      setContextUsage: (used, limit) => set({ contextUsedTokens: used, contextLimit: limit }),

      setAutoCompactEnabled: (enabled) => set({ isAutoCompactEnabled: enabled }),


      toggleFolder: (path, expanded) => {
        set((state) => ({
          expandedFolders: { ...state.expandedFolders, [path]: expanded },
        }));
      },

      collapseAllFolders: () => {
        set({ expandedFolders: {} });
      },

      setTaskQueue: (tasks) => set({ taskQueue: tasks }),

      setPlayingTaskId: (id) => set({ playingTaskId: id }),

      dequeueTask: (id) => {
        set((state) => ({
          taskQueue: state.taskQueue.filter((t) => t.Id !== id),
        }));
      },

      clearTaskQueue: () => set({ taskQueue: [], playingTaskId: null }),
    }),
    {
      name: 'vibeforge-workspace',
      partialize: (state) => ({
        activeChatSessionId: state.activeChatSessionId,
        planDraft: state.planDraft,
        // Full file snapshots live in IndexedDB with the saved chat session.
        aiMessages: state.aiMessages.map((message) => ({
          ...message,
          steps: message.steps?.map((step) => step.fileChange ? { ...step, fileChange: undefined } : step),
        })),
        approvalMode: state.approvalMode,
        contextLimit: state.contextLimit,
        contextUsedTokens: state.contextUsedTokens,
        isAutoCompactEnabled: state.isAutoCompactEnabled,
        isAiPanelOpen: state.isAiPanelOpen,
        expandedFolders: state.expandedFolders,
        editorSettings: state.editorSettings,
      }),
    }
  )
);
