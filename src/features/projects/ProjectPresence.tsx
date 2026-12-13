'use client';

import { useEffect } from 'react';
import { useProjects } from '@/features/projects/hooks';
import { getField } from '@/lib/nocodb-fields';
import { useUiStore } from '@/stores/ui.store';

export function ProjectPresence() {
  const { data, isSuccess } = useProjects();
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const openedFolder = useUiStore((state) => state.openedFolder);
  const setActiveProjectId = useUiStore((state) => state.setActiveProjectId);
  const closeFolder = useUiStore((state) => state.closeFolder);

  useEffect(() => {
    if (!isSuccess) return;
    const list = data?.list ?? [];
    const ids = new Set(list.map((item) => String(item.Id)));
    const paths = new Set(list.map((item) => getField(item as unknown as Record<string, unknown>, 'local_path', 'Local Path')).filter(Boolean));
    const activeMissing = Boolean(activeProjectId) && !ids.has(activeProjectId || '');
    if (activeMissing) setActiveProjectId(null);
    const folderProjectMissing = Boolean(openedFolder?.projectId) && !ids.has(openedFolder?.projectId || '');
    const folderLeftBehind = activeMissing && Boolean(openedFolder) && !paths.has(openedFolder?.path || '');
    if (folderProjectMissing || folderLeftBehind) closeFolder();
  }, [isSuccess, data, activeProjectId, openedFolder, setActiveProjectId, closeFolder]);

  return null;
}
