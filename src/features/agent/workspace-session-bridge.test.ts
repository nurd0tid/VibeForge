import test from "node:test";
import assert from "node:assert/strict";
import {
  dockSessionToWorkspace,
  workspaceSessionToDock,
} from "./workspace-session-bridge.ts";

test("internal workbench handoff survives the Workspace transcript bridge", () => {
  const source = {
    id: "shared-session",
    title: "Build Foodieland home",
    createdAt: "2026-12-25T00:00:00.000Z",
    messages: [
      {
        id: "handoff-message",
        role: "user" as const,
        content: "Create the homepage using the inspected design.",
        handoff: { from: "Design Studio", to: "Code Workspace" },
      },
    ],
  };

  const dock = workspaceSessionToDock(source);
  assert.deepEqual(dock.messages[0].handoff, {
    from: "Design Studio",
    to: "Code Workspace",
  });

  const workspace = dockSessionToWorkspace(source.id, dock);
  assert.deepEqual(workspace.messages[0].handoff, {
    from: "Design Studio",
    to: "Code Workspace",
  });
  assert.equal(workspace.messages[0].content, source.messages[0].content);
});

test("legacy Workspace labels are derived from the first user prompt during migration", () => {
  const dock = workspaceSessionToDock({
    id: "legacy-workspace-session",
    title: "Workspace",
    createdAt: "2026-12-25T00:00:00.000Z",
    messages: [
      {
        id: "first-prompt",
        role: "user",
        content: "Buat homepage Foodieland dari desain Figma",
      },
    ],
  });
  assert.equal(dock.title, "Membuat homepage Foodieland desain Figma");
  assert.equal(dock.titleSource, "auto");
});
