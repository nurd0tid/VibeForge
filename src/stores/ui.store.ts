import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface OpenedFolder {
  path: string;
  name: string;
  projectId?: string;
}

/** Which destinations the menu puts first. Only the menu changes: project, data, terminals and open files are the same. */
export type MenuView = 'all' | 'creator' | 'developer';

interface UiState {
  menuView: MenuView;
  setMenuView: (view: MenuView) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  openedFolder: OpenedFolder | null;
  /** Folders attached to this Workspace window, with openedFolder as the active root. */
  workspaceFolders: OpenedFolder[];
  recentFolders: OpenedFolder[];
  dockerContext: string | null;
  setDockerContext: (name: string) => void;
  openFolder: (folder: OpenedFolder) => void;
  addWorkspaceFolder: (folder: OpenedFolder) => void;
  removeWorkspaceFolder: (path: string) => void;
  closeFolder: () => void;
  appNavigationOpen: boolean;
  setAppNavigationOpen: (open: boolean) => void;
  /** An editor (an open design) owns the whole window; the app navigation shows only on request. Not persisted. */
  immersive: boolean;
  setImmersive: (immersive: boolean) => void;
  isTaskDrawerOpen: boolean;
  activeTaskId: string | null;
  openTaskDrawer: (id?: string) => void;
  closeTaskDrawer: () => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      menuView: 'all',
      setMenuView: (menuView) => set({ menuView }),
      activeProjectId: null,
      setActiveProjectId: (id) => set({ activeProjectId: id }),
      openedFolder: null,
      workspaceFolders: [],
      recentFolders: [],
      dockerContext: null,
      setDockerContext: (name) => set({ dockerContext: name }),
      appNavigationOpen: false,
      setAppNavigationOpen: (open) => set({ appNavigationOpen: open }),
      immersive: false,
      setImmersive: (immersive) => set((state) => ({ immersive, appNavigationOpen: immersive === state.immersive ? state.appNavigationOpen : false })),
      openFolder: (folder) => set((state) => ({
        openedFolder: folder,
        workspaceFolders: [folder, ...(state.workspaceFolders || []).filter((item) => item.path !== folder.path)],
        recentFolders: [folder, ...(state.recentFolders || []).filter((item) => item.path !== folder.path)].slice(0, 12),
      })),
      addWorkspaceFolder: (folder) => set((state) => ({
        workspaceFolders: [...(state.workspaceFolders || []).filter((item) => item.path !== folder.path), folder],
        recentFolders: [folder, ...(state.recentFolders || []).filter((item) => item.path !== folder.path)].slice(0, 12),
      })),
      removeWorkspaceFolder: (path) => set((state) => {
        const remaining = (state.workspaceFolders || []).filter((item) => item.path !== path);
        const openedFolder = state.openedFolder?.path === path ? remaining[0] ?? null : state.openedFolder;
        return { workspaceFolders: remaining, openedFolder };
      }),
      closeFolder: () => set((state) => {
        const remaining = (state.workspaceFolders || []).filter((item) => item.path !== state.openedFolder?.path);
        return { workspaceFolders: remaining, openedFolder: remaining[0] ?? null };
      }),
      isTaskDrawerOpen: false,
      activeTaskId: null,
      openTaskDrawer: (id) => set({ isTaskDrawerOpen: true, activeTaskId: id || null }),
      closeTaskDrawer: () => set({ isTaskDrawerOpen: false, activeTaskId: null }),
    }),
    {
      name: 'vibeforge-ui-storage',
      storage: createJSONStorage(() => ({
        getItem: (name) => {
          const own = sessionStorage.getItem(name);
          if (own && own !== '[object Object]') return own;
          const shared = localStorage.getItem(name);
          if (shared && shared !== '[object Object]') {
            sessionStorage.setItem(name, shared);
            return shared;
          }
          return null;
        },
        setItem: (name, value) => {
          sessionStorage.setItem(name, value);
          localStorage.setItem(name, value);
        },
        removeItem: (name) => {
          sessionStorage.removeItem(name);
          localStorage.removeItem(name);
        },
      })),
      partialize: (state) => ({
        activeProjectId: state.activeProjectId,
        openedFolder: state.openedFolder,
        workspaceFolders: state.workspaceFolders,
        recentFolders: state.recentFolders,
        dockerContext: state.dockerContext,
        menuView: state.menuView,
      }),
    }
  )
);
