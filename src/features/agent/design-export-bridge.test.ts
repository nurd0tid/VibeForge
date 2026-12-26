import test from "node:test";
import assert from "node:assert/strict";
import {
  exportActiveDesignImages,
  hasDesignImageExporter,
  registerDesignImageExporter,
  type DesignExportImagesInput,
} from "./design-export-bridge.ts";
import type { ToolOutcome, ToolRunContext } from "./registry.ts";

test("the active design exporter remains callable after its workbench unmounts", async () => {
  const expected: ToolOutcome = {
    output: { exportedCount: 2, project: "C:/work/foodieland" },
  };
  const context: ToolRunContext = {
    signal: new AbortController().signal,
    providerId: "provider-1",
  };
  let received: { input?: DesignExportImagesInput; context?: ToolRunContext } =
    {};
  registerDesignImageExporter(async (input, runContext) => {
    received = { input, context: runContext };
    return expected;
  });

  assert.equal(hasDesignImageExporter(), true);
  const input = { pageId: "home-page", folder: "assets" };
  assert.equal(await exportActiveDesignImages(input, context), expected);
  assert.deepEqual(received, { input, context });
});

test("the bridge gives a clear error when no design is open", async () => {
  registerDesignImageExporter(undefined);
  assert.equal(hasDesignImageExporter(), false);
  await assert.rejects(
    exportActiveDesignImages({}, { signal: new AbortController().signal }),
    /No Figma design is available to export/,
  );
});
