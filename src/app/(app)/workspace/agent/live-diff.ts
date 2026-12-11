import type { MutableRefObject } from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';

export function startLiveDiffAnimation(
  path: string,
  toolName: string,
  args: Record<string, unknown>,
  cancelRef: MutableRefObject<(() => void) | null>
) {
  if (cancelRef.current) { cancelRef.current(); cancelRef.current = null; }
  const store = useWorkspaceStore.getState();
  let cancelled = false;

  if (toolName === 'edit_file') {
    const oldStr = String(args.old_string || '');
    const newStr = String(args.new_string || '');
    const currentContent = store.openFiles.find(f => f.path === path)?.content || '';
    if (!currentContent.includes(oldStr)) return;
    const insertPos = currentContent.indexOf(oldStr);
    const prefix = currentContent.substring(0, insertPos);
    const suffix = currentContent.substring(insertPos + oldStr.length);
    const finalModified = prefix + newStr + suffix;
    const lines = newStr.split('\n');
    let lineIdx = 0;
    store.setPendingDiff(path, currentContent, prefix + suffix);
    const tick = () => {
      if (cancelled) return;
      lineIdx = Math.min(lineIdx + 1, lines.length);
      const partial = lines.slice(0, lineIdx).join('\n');
      store.setPendingDiff(path, currentContent, prefix + partial + (lineIdx < lines.length ? '' : '') + suffix);
      if (lineIdx < lines.length) {
        setTimeout(tick, Math.max(20, Math.min(80, 800 / lines.length)));
      } else {
        store.setPendingDiff(path, currentContent, finalModified);
        cancelRef.current = null;
      }
    };
    setTimeout(tick, 50);
    cancelRef.current = () => { cancelled = true; store.setPendingDiff(path, currentContent, finalModified); };
  } else if (toolName === 'write_file') {
    const content = String(args.content || '');
    const lines = content.split('\n');
    let lineIdx = 0;
    store.setPendingDiff(path, '', '');
    const tick = () => {
      if (cancelled) return;
      lineIdx = Math.min(lineIdx + 1, lines.length);
      const partial = lines.slice(0, lineIdx).join('\n');
      store.setPendingDiff(path, '', partial);
      if (lineIdx < lines.length) {
        setTimeout(tick, Math.max(15, Math.min(60, 600 / lines.length)));
      } else {
        cancelRef.current = null;
      }
    };
    setTimeout(tick, 50);
    cancelRef.current = () => { cancelled = true; store.setPendingDiff(path, '', content); };
  }
}
