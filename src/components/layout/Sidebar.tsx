"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  Blocks,
  LayoutDashboard,
  FolderKanban,
  CheckSquare,
  CalendarRange,
  CalendarClock,
  Briefcase,
  Bot,
  Plug,
  ScrollText,
  BookOpen,
  Settings,
  Menu,
  ChevronLeft,
  ChevronRight,
  Server,
  Database,
  Container,
  Layers,
  Braces,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useUiStore, type MenuView } from "@/stores/ui.store";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, group: "Work" },
  { href: "/projects", label: "Projects", icon: FolderKanban, group: "Work" },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, group: "Work" },
  { href: "/planner", label: "Planner", icon: CalendarRange, group: "Work" },
  { href: "/schedule", label: "Schedule", icon: CalendarClock, group: "Work" },
  { href: "/workspace", label: "Workspace", icon: Briefcase, group: "Work" },
  { href: "/design", label: "Design Studio", icon: Layers, group: "Design & Build" },
  // Flutter Devices and Flutter Web Preview are surfaces of Flutter Builder; /flutter and /flutter-preview redirect there.
  { href: "/flutter-builder", label: "Flutter Builder", icon: Blocks, group: "Design & Build" },
  { href: "/api-workbench", label: "API Workbench", icon: Braces, group: "Developer Tools" },
  { href: "/docker", label: "Docker", icon: Container, group: "Infrastructure" },
  { href: "/database", label: "Database", icon: Database, group: "Infrastructure" },
  { href: "/vps", label: "VPS", icon: Server, group: "Infrastructure" },
  { href: "/agents", label: "Agents", icon: Bot, group: "AI" },
  { href: "/providers", label: "Providers", icon: Plug, group: "AI" },
  { href: "/logs", label: "Logs", icon: ScrollText, group: "Library" },
  { href: "/docs", label: "Docs", icon: BookOpen, group: "Library" },
  { href: "/setup", label: "Setup", icon: Wrench, group: "System" },
  { href: "/settings", label: "Settings", icon: Settings, group: "System" },
];

const groups = ["Work", "Design & Build", "Developer Tools", "Infrastructure", "AI", "Library", "System"] as const;

export const menuViews: { id: MenuView; label: string; hint: string }[] = [
  { id: "all", label: "All", hint: "Every workbench, in groups" },
  { id: "creator", label: "Creator", hint: "Design, build and preview first; the rest under More" },
  { id: "developer", label: "Developer", hint: "Code, API, containers, data and servers first; the rest under More" },
];
/** What each view moves under More. Nothing is removed, and the command palette always lists everything. */
const underMore: Record<MenuView, string[]> = {
  all: [],
  creator: ["/schedule", "/workspace", "/api-workbench", "/docker", "/database", "/vps", "/logs"],
  developer: ["/planner", "/schedule", "/design", "/docs"],
};

export function Sidebar({ onDismiss }: { onDismiss?: () => void }) {
  const pathname = usePathname();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const { menuView, setMenuView } = useUiStore();
  const [moreOpen, setMoreOpen] = useState(false);
  const visible = navItems.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  // A search looks through everything; the page on screen is always visible in the menu.
  const later = query.trim() ? [] : visible.filter((item) => underMore[menuView]?.includes(item.href));
  const showLater = moreOpen || later.some((item) => isActive(item.href));
  const sections = [
    ...groups.map((group) => ({ group: group as string, items: visible.filter((item) => item.group === group && !later.includes(item)) })),
    { group: "More", items: later },
  ];

  return (
    <aside 
      className={cn(
        "flex h-full flex-col border-r border-sidebar-border bg-sidebar transition-all duration-300 ease-in-out shrink-0",
        isCollapsed ? "w-14" : "w-60"
      )}
    >
      <div className={cn(
        "flex h-14 items-center border-b border-sidebar-border px-3",
        isCollapsed ? "justify-center" : "justify-between"
      )}>
        <div className="flex items-center gap-2 overflow-hidden">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-transparent">
            <Image src="/icon.png" alt="VibeForge Logo" width={32} height={32} className="object-contain" />
          </div>
          {!isCollapsed && (
            <span className="text-base font-semibold tracking-tight text-sidebar-foreground truncate">
              VibeForge
            </span>
          )}
        </div>
        {!isCollapsed && (
          <button 
            aria-label="Close navigation"
            onClick={onDismiss || (() => setIsCollapsed(true))}
            className="p-1 rounded-md text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent shrink-0"
          >
            <ChevronLeft className="size-4" />
          </button>
        )}
      </div>

      {!isCollapsed && (
        <div className="shrink-0 space-y-2 px-2 py-2">
          <input aria-label="Filter menu" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search menu" className="h-7 w-full rounded-md border border-sidebar-border bg-background px-2 text-[13px] outline-none placeholder:text-sidebar-foreground/40 focus:border-sidebar-foreground/30" />
          <div role="group" aria-label="Menu view" className="flex rounded-md border border-sidebar-border p-0.5">
            {menuViews.map((view) => (
              <button key={view.id} type="button" title={view.hint} aria-pressed={menuView === view.id} onClick={() => setMenuView(view.id)}
                className={cn("h-6 flex-auto rounded px-1 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50", menuView === view.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/60 hover:text-sidebar-foreground")}>
                {view.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <nav aria-label="Main menu" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-3 scrollbar-none">
        {isCollapsed && (
          <button
            aria-label="Open navigation"
            title="Open navigation"
            onClick={() => setIsCollapsed(false)}
            className="flex items-center justify-center w-full mb-2 p-2 text-sidebar-foreground/50 hover:text-sidebar-foreground"
          >
            <Menu className="size-4" />
          </button>
        )}
        {!visible.length && <p className="px-2 text-[12px] text-sidebar-foreground/50">No matching menu.</p>}
        {sections.map(({ group, items }) => {
          if (!items.length) return null;
          return (
            <div key={group} className="flex flex-col gap-0.5">
              {!isCollapsed && (group === "More" ? (
                <button type="button" aria-expanded={showLater} onClick={() => setMoreOpen(!showLater)} className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium uppercase tracking-wide text-sidebar-foreground/45 hover:text-sidebar-foreground">
                  More <ChevronRight className={cn("size-3", showLater && "rotate-90")} />
                </button>
              ) : <p className="px-2 pt-1 text-[11px] font-medium uppercase tracking-wide text-sidebar-foreground/45">{group}</p>)}
              {(group !== "More" || isCollapsed || showLater) && items.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          
          const content = (
            <Link
              href={href}
              prefetch={false}
              onClick={onDismiss}
              aria-current={active ? 'page' : undefined}
              aria-label={isCollapsed ? label : undefined}
              className={cn(
                "flex items-center gap-2 rounded-md transition-colors h-7 text-[13px]",
                isCollapsed ? "justify-center px-0" : "px-2",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <Icon className="size-4 shrink-0" />
              {!isCollapsed && <span className="truncate">{label}</span>}
            </Link>
          );

          if (isCollapsed) {
            return (
              <Tooltip key={href}>
                <TooltipTrigger render={content} />
                <TooltipContent side="right" sideOffset={10}>
                  {label}
                </TooltipContent>
              </Tooltip>
            );
          }

          return <div key={href}>{content}</div>;
              })}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
