import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface OpenedFolder {
  path: string;
  name: string;
}

interface UiState {
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  openedFolder: OpenedFolder | null;
  recentFolders: OpenedFolder[];
  openFolder: (folder: OpenedFolder) => void;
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
      isTaskDrawerOpen: false,
      activeTaskId: null,
      openTaskDrawer: (id) => set({ isTaskDrawerOpen: true, activeTaskId: id || null }),
      closeTaskDrawer: () => set({ isTaskDrawerOpen: false, activeTaskId: null }),
    }),
    {
      name: 'vibeforge-ui-storage',
      partialize: (state) => ({
        activeProjectId: state.activeProjectId,
        openedFolder: state.openedFolder,
        recentFolders: state.recentFolders,
      }),
    }
  )
);
