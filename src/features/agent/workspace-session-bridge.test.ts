import test from "node:test";
import assert from "node:assert/strict";
import { sendable } from "../../lib/agent-history.ts";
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
  assert.deepEqual(sendable(dock.wire, "provider", true).map((message) => message.content), [source.messages[0].content]);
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

test("legacy Workspace attachment metadata survives into the shared chat and provider wire", () => {
  const image = {
    id: "legacy-image",
    name: "design-reference.png",
    mimeType: "image/png",
    kind: "image" as const,
    size: 2048,
    thumbnail: "data:image/png;base64,c21hbGw=",
  };
  const dock = workspaceSessionToDock({
    id: "legacy-attachment-session",
    title: "Review design",
    createdAt: "2026-12-25T00:00:00.000Z",
    messages: [{ role: "user", content: "Look at this reference", attachments: [image] }],
  });

  assert.deepEqual(dock.messages[0].attachments, [{
    id: image.id,
    kind: image.kind,
    name: image.name,
    mimeType: image.mimeType,
    size: image.size,
    source: "upload",
    preview: image.thumbnail,
  }]);
  assert.deepEqual(sendable(dock.wire, "provider", true)[0].attachments, [{
    id: image.id,
    kind: image.kind,
    name: image.name,
    mimeType: image.mimeType,
    size: image.size,
    source: "upload",
  }]);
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
