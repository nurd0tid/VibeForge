"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  // The resolved theme, so toasts always match the app even when it follows the system setting.
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={(resolvedTheme === "light" ? "light" : "dark") as ToasterProps["theme"]}
      className="toaster group"
      // Keep feedback above the desktop status bar so it never obscures the shell/header controls on Windows,
      // where there is no native title-bar spacer.
      position="bottom-center"
      offset={{ bottom: 40 }}
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          "--width": "min(560px, 60vw)",
          WebkitAppRegion: "no-drag",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast px-3! py-2!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
