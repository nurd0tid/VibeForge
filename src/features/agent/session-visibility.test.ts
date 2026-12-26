import test from "node:test";
import assert from "node:assert/strict";
import { visibleAgentSessionIds } from "./session-visibility.ts";

test("hides the empty bootstrap tab and history item when a real Workspace session exists", () => {
  const sessions = {
    "shared-default": { messages: [], wire: [], actions: [] },
    "workspace-session": {
      messages: [
        { id: "prompt", role: "user" as const, text: "Build Foodieland" },
      ],
      wire: [],
      actions: [],
    },
  };
  assert.deepEqual(
    visibleAgentSessionIds(
      ["shared-default", "workspace-session"],
      sessions,
      "workspace-session",
    ),
    ["workspace-session"],
  );
  assert.deepEqual(
    visibleAgentSessionIds(
      ["workspace-session", "shared-default"],
      sessions,
      "workspace-session",
    ),
    ["workspace-session"],
  );
});

test("keeps the only empty bootstrap session visible for a new conversation", () => {
  const sessions = {
    "shared-default": { messages: [], wire: [], actions: [] },
  };
  assert.deepEqual(
    visibleAgentSessionIds(["shared-default"], sessions, "shared-default"),
    ["shared-default"],
  );
});
