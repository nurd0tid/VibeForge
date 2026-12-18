"use client";

import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { useEffect, type ComponentProps } from "react";

type DesktopTheme = { setNativeTheme?: (theme: "light" | "dark" | "system") => Promise<unknown> };

/** Keeps the desktop's native menus, tray menu and dialogs in the app's theme instead of the OS appearance. */
function NativeThemeSync() {
  const { theme } = useTheme();
  useEffect(() => {
    const desktop = (window as unknown as { vibeforgeDesktop?: DesktopTheme }).vibeforgeDesktop;
    if (theme === "light" || theme === "dark" || theme === "system") void desktop?.setNativeTheme?.(theme);
  }, [theme]);
  return null;
}

export function ThemeProvider({
  children,
  ...props
}: ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <NativeThemeSync />
      {children}
    </NextThemesProvider>
  );
}
