"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Sidebar } from "@/components/layout/Sidebar";
import { StatusBar } from "@/components/layout/StatusBar";
import { TaskDrawer } from "@/features/tasks/components/TaskDrawer";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { DesktopTitlebar } from "@/components/layout/DesktopTitlebar";
import { UpdateNotice } from "@/components/layout/UpdateNotice";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isWorkspace = pathname === "/workspace" || pathname.startsWith("/workspace/");
  const { data: nocodbStatus } = useQuery<{ reachable: boolean; configured: boolean }>({
    queryKey: ['nocodb-status'],
    queryFn: async () => {
      const res = await fetch('/api/system/nocodb');
      if (!res.ok) throw new Error('status');
      return res.json();
    },
    staleTime: 15000,
  });
  const showSetup = pathname !== '/settings' && !isWorkspace && nocodbStatus && !nocodbStatus.reachable;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <DesktopTitlebar />
      <UpdateNotice />
      {showSetup && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-b border-white/10 bg-[#1c1c1c] px-4 text-[13px] text-[#d0d0d0]">
          <span className="min-w-0 flex-1 truncate">NocoDB is not connected, so Dashboard, Projects, Tasks, Planner, Schedule, Logs, and Agents have nothing to show yet.</span>
          <Link href="/settings" className="shrink-0 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-black">Open Settings</Link>
        </div>
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!isWorkspace && <Sidebar />}
        <main className={`flex min-h-0 min-w-0 flex-1 flex-col ${isWorkspace ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {children}
        </main>
      </div>
      {!isWorkspace && <div className="shrink-0"><StatusBar /></div>}
      <TaskDrawer />
      <CommandPalette />
    </div>
  );
}
