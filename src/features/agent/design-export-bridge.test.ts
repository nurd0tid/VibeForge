import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  exportActiveDesignImages,
  getActiveDesignContext,
  getActiveDesignTools,
  hasDesignImageExporter,
  registerActiveDesignTools,
  registerActiveDesignContext,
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

test("the active design tools remain available to a destination workbench", async () => {
  const tool = {
    name: "design_inspect_frame",
    description: "Read an open design frame.",
    risk: "read" as const,
    input: z.object({}),
    run: async () => ({ output: { frame: "Home Page", width: 1440 } }),
  };
  registerActiveDesignTools([tool]);

  assert.deepEqual(getActiveDesignTools(), [tool]);
  assert.deepEqual(
    await getActiveDesignTools()[0].run({}, { signal: new AbortController().signal }),
    { output: { frame: "Home Page", width: 1440 } },
  );
  registerActiveDesignTools(undefined);
  assert.deepEqual(getActiveDesignTools(), []);
});

test("the consent-aware active design context remains available after a workbench handoff", () => {
  registerActiveDesignContext((providerId) => ({ design: "Cooking Template", page: "Home Page", providerId }));
  assert.deepEqual(getActiveDesignContext("provider-1"), {
    design: "Cooking Template", page: "Home Page", providerId: "provider-1",
  });
  registerActiveDesignContext(undefined);
  assert.equal(getActiveDesignContext("provider-1"), null);
});
