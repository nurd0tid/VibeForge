import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveSessionTitle,
  isPlaceholderSessionTitle,
  sessionTitleForPrompt,
} from "./agent-session-title.ts";

test("session title summarizes the first request instead of copying its conversational filler", () => {
  assert.equal(
    deriveSessionTitle(
      "Coba pahami keseluruhan design ini ada pages apa saja dan setiap page tentang apa",
    ),
    "Memahami design pages",
  );
});

test("session title keeps the task intent for build and debugging requests", () => {
  assert.equal(
    deriveSessionTitle("Tolong buat landing page company profile modern"),
    "Membuat landing page company profile modern",
  );
  assert.match(
    deriveSessionTitle("Kenapa browser putih setelah membuka file lokal"),
    /^Mencari penyebab browser putih setelah membuka file/,
  );
});

test("generic Workspace and New Agent labels are replaced with the first prompt title", () => {
  assert.equal(isPlaceholderSessionTitle("Workspace"), true);
  assert.equal(isPlaceholderSessionTitle("New Agent"), true);
  assert.equal(
    sessionTitleForPrompt(
      "Workspace",
      "Buat homepage Foodieland dari desain Figma",
    ),
    "Membuat homepage Foodieland desain Figma",
  );
  assert.equal(
    sessionTitleForPrompt("Project Review", "Buat homepage Foodieland", true),
    "Project Review",
  );
});
