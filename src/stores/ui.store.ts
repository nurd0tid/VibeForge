import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface OpenedFolder {
  path: string;
  name: string;
  projectId?: string;
}

interface UiState {
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  openedFolder: OpenedFolder | null;
  recentFolders: OpenedFolder[];
  openFolder: (folder: OpenedFolder) => void;
  closeFolder: () => void;
  appNavigationOpen: boolean;
  setAppNavigationOpen: (open: boolean) => void;
  isTaskDrawerOpen: boolean;
  activeTaskId: string | null;
  openTaskDrawer: (id?: string) => void;
  closeTaskDrawer: () => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      activeProjectId: null,
      setActiveProjectId: (id) => set({ activeProjectId: id }),
      openedFolder: null,
      recentFolders: [],
      appNavigationOpen: false,
      setAppNavigationOpen: (open) => set({ appNavigationOpen: open }),
      openFolder: (folder) => set((state) => ({
        openedFolder: folder,
        recentFolders: [folder, ...(state.recentFolders || []).filter((item) => item.path !== folder.path)].slice(0, 12),
      })),
      closeFolder: () => set({ openedFolder: null }),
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
        recentFolders: state.recentFolders,
      }),
    }
  )
);
