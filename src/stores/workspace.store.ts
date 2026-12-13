import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AgentTodoList, TodoStatus, Task } from '@/types';
import { saveSessionsToIDB, deleteSessionFromIDB } from '@/lib/session-storage';
import type { AgentFileChange } from '@/lib/agent-changes';

interface OpenFile {
  path: string;
  name: string;
  content: string;
  isDirty: boolean;
  isDeleted?: boolean;
  tag?: 'created' | 'edited';
}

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
}

export interface ChatSession {
  id: string;
  title: string;
  messages: AiMessage[];
  createdAt: string;
  planDraft?: string;
}

type SidePanel = 'explorer' | 'search' | 'git' | 'tasks';
export type BottomTab = 'problems' | 'output' | 'debug' | 'terminal' | 'ports' | 'git-diff' | 'agent-logs';

interface WorkspaceState {
  openFiles: OpenFile[];
  activeFilePath: string | null;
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

  openFile: (path: string, name: string, content: string) => void;
  closeFile: (path: string) => void;
  closeAllFiles: () => void;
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

const INITIAL_MESSAGES: AiMessage[] = [
  { role: 'assistant', content: 'Hello! I\'m ready to help you with the current project. What would you like to build?' },
];

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      openFiles: [],
      activeFilePath: null,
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

      openFile: (path, name, content) => {
        const existing = get().openFiles.find((f) => f.path === path);
        if (existing) {
          set((state) => ({
            openFiles: state.openFiles.map((f) =>
              f.path === path ? { ...f, isDeleted: false, tag: f.tag } : f
            ),
            activeFilePath: path,
          }));
          return;
        }
        set((state) => ({
          openFiles: [...state.openFiles, { path, name, content, isDirty: false, isDeleted: false }],
          activeFilePath: path,
        }));
      },

      closeFile: (path) => {
        set((state) => {
          const filtered = state.openFiles.filter((f) => f.path !== path);
          let newActive = state.activeFilePath;
          if (state.activeFilePath === path) {
            newActive = filtered.length > 0 ? filtered[filtered.length - 1].path : null;
          }
          return { openFiles: filtered, activeFilePath: newActive };
        });
      },

      closeAllFiles: () => {
        set({ openFiles: [], activeFilePath: null });
      },

      closeOtherFiles: (path) => {
        set((state) => {
          const target = state.openFiles.find((f) => f.path === path);
          if (!target) return {};
          return { openFiles: [target], activeFilePath: path };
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
        const title = firstUser ? firstUser.content.slice(0, 60) : `Session ${new Date().toLocaleTimeString()}`;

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
      }),
    }
  )
);
