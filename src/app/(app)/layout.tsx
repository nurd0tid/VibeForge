"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useNocoDBStatus } from "@/hooks/useNocoDBStatus";
import { Sidebar } from "@/components/layout/Sidebar";
import { StatusBar } from "@/components/layout/StatusBar";
import { TaskDrawer } from "@/features/tasks/components/TaskDrawer";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { AppCommandRouter } from "@/components/layout/AppCommandRouter";
import { DesktopTitlebar } from "@/components/layout/DesktopTitlebar";
import { UpdateNotice } from "@/components/layout/UpdateNotice";
import { useUiStore } from "@/stores/ui.store";
import { ConfirmDialog } from "@/lib/confirm-delete";
import { AskTextDialog } from "@/lib/ask-text";
import { ProjectPresence } from "@/features/projects/ProjectPresence";
import { AgentDock } from "@/features/agent/AgentDock";
import dynamic from "next/dynamic";

// Unattended task runs: the bar appears only while a run is open.
const TaskRunHost = dynamic(() => import("@/features/task-runs/TaskRunHost"), { ssr: false });

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isWorkspace = pathname === "/workspace" || pathname.startsWith("/workspace/");
  const openedFolder = useUiStore((state) => state.openedFolder);
  const appNavigationOpen = useUiStore((state) => state.appNavigationOpen);
  const setAppNavigationOpen = useUiStore((state) => state.setAppNavigationOpen);
  const workspaceHome = isWorkspace && !openedFolder;
  // Immersive editors (an open design) take the window like Workspace: navigation on request, no status bar.
  const immersive = useUiStore((state) => state.immersive) && !isWorkspace;
  const fullWindow = isWorkspace || immersive;
  const { data: nocodbStatus } = useNocoDBStatus();
  const showSetup = !['/settings', '/database', '/vps', '/docker', '/design', '/flutter-builder', '/api-workbench', '/setup'].includes(pathname) && !isWorkspace && nocodbStatus && nocodbStatus.storageMode === 'nocodb' && !nocodbStatus.storageReady;

  return (
    <div data-app-shell className="relative flex h-full w-full flex-col overflow-clip" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <DesktopTitlebar />
      <UpdateNotice />
      <TaskRunHost />
      {showSetup && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-b border-border bg-muted px-4 text-[13px] text-foreground">
          <span className="min-w-0 flex-1 truncate">NocoDB is the storage provider for projects and tasks, but it is not reachable. Fix the connection or switch to local storage.</span>
          <Link href="/settings" className="shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground outline-none hover:bg-primary/88 focus-visible:ring-3 focus-visible:ring-ring/50">Open Settings</Link>
        </div>
      )}
      <div data-app-shell className="flex min-h-0 flex-1 overflow-clip">
        {(!fullWindow || workspaceHome || appNavigationOpen) && <Sidebar onDismiss={fullWindow && !workspaceHome ? () => setAppNavigationOpen(false) : undefined} />}
        <main data-app-main className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${fullWindow ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {children}
        </main>
        {/* Track E: the contextual agent dock (a side panel when open, a launcher when collapsed). */}
        <AgentDock />
      </div>
      {!fullWindow && <div className="shrink-0"><StatusBar /></div>}
      <TaskDrawer />
      <CommandPalette />
      <AppCommandRouter />
      <ConfirmDialog />
      <AskTextDialog />
      <ProjectPresence />
    </div>
  );
}
