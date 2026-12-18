"use client";

import { useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { type AppCommand, queueCommand, runPageCommand, WORKSPACE_COMMANDS } from "@/lib/app-commands";

type DesktopBridge = { onCommand?: (listener: (command: AppCommand) => void) => () => void };

/** Run a command on any page: the open page's handler, else the command's default. */
export function useAppCommand() {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  return useCallback((command: AppCommand) => {
    if (runPageCommand(command)) return;
    const action = command.action;
    if (action === "settings") router.push("/settings");
    else if (action === "docs") router.push("/docs");
    else if (action === "toggle-theme") setTheme(resolvedTheme === "light" ? "dark" : "light");
    else if (action && WORKSPACE_COMMANDS.has(action)) {
      queueCommand(command);
      router.push("/workspace");
    }
  }, [router, resolvedTheme, setTheme]);
}

/** Carries out the desktop menu's commands on every page (the palette handles its own). */
export function AppCommandRouter() {
  const run = useAppCommand();
  useEffect(() => {
    const desktop = (window as Window & { vibeforgeDesktop?: DesktopBridge }).vibeforgeDesktop;
    return desktop?.onCommand?.((command) => {
      if (command?.action !== "command-palette") run(command);
    });
  }, [run]);
  return null;
}
