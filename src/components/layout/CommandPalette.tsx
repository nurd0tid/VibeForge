"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { menuViews, navItems } from "./Sidebar";
import { useUiStore } from "@/stores/ui.store";
import { FolderOpen, LayoutPanelLeft, MessageSquarePlus, MonitorPlay, Search, Smartphone, SunMoon, Terminal } from "lucide-react";
import { useAppCommand } from "./AppCommandRouter";

const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
// The same commands as the desktop menu; each works from any page (see AppCommandRouter).
const actions = [
  { action: "new-agent", label: "New Agent", icon: MessageSquarePlus, shortcut: `${mod}N` },
  { action: "open-folder", label: "Open Folder…", icon: FolderOpen, shortcut: `${mod}O` },
  { action: "go-to-file", label: "Go to File…", icon: Search, shortcut: `${mod}P` },
  { action: "show-terminal", label: "Show Terminal", icon: Terminal, shortcut: `${mod}J` },
  { action: "toggle-theme", label: "Toggle Light/Dark Theme", icon: SunMoon },
];

// Former top-level pages, now surfaces inside Flutter Builder.
const flutterSurfaces = [
  { href: "/flutter-builder?surface=web", label: "Flutter Builder: Web preview", icon: MonitorPlay },
  { href: "/flutter-builder?surface=devices", label: "Flutter Builder: Devices & SDK", icon: Smartphone },
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const runAppCommand = useAppCommand();
  const setMenuView = useUiStore((state) => state.setMenuView);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "p" && e.shiftKey && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    const desktop = (window as Window & {
      vibeforgeDesktop?: { onCommand?: (listener: (command: { action?: string }) => void) => () => void };
    }).vibeforgeDesktop;
    const unsubscribe = desktop?.onCommand?.((command) => {
      if (command.action === "command-palette") setOpen(true);
    });
    return () => {
      document.removeEventListener("keydown", down);
      unsubscribe?.();
    };
  }, []);

  const runCommand = (command: () => void) => {
    setOpen(false);
    command();
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Type a command or search..." />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Navigation">
          {navItems.map((item) => (
            <CommandItem
              key={item.href}
              value={item.label}
              onSelect={() => runCommand(() => router.push(item.href))}
            >
              <item.icon className="mr-2 size-4" />
              <span>{item.label}</span>
            </CommandItem>
          ))}
          {flutterSurfaces.map((item) => (
            <CommandItem key={item.href} value={item.label} onSelect={() => runCommand(() => router.push(item.href))}>
              <item.icon className="mr-2 size-4" />
              <span>{item.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Actions">
          {actions.map((item) => (
            <CommandItem key={item.action} value={item.label} onSelect={() => runCommand(() => runAppCommand({ action: item.action }))}>
              <item.icon className="mr-2 size-4" />
              <span>{item.label}</span>
              {item.shortcut && <CommandShortcut>{item.shortcut}</CommandShortcut>}
            </CommandItem>
          ))}
          {menuViews.map((view) => (
            <CommandItem key={view.id} value={`Menu view: ${view.label}`} onSelect={() => runCommand(() => setMenuView(view.id))}>
              <LayoutPanelLeft className="mr-2 size-4" />
              <span>Menu view: {view.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
