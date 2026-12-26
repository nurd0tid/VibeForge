import { z } from "zod";
import type { ToolOutcome, ToolRunContext } from "./registry";

export const designExportImagesInput = z.object({
  pageId: z.string().max(80).optional(),
  frameName: z.string().trim().min(1).max(160).optional(),
  nodeIds: z.array(z.string().max(80)).max(500).optional(),
  root: z.string().trim().max(4096).optional(),
  folder: z.string().trim().min(1).max(240).optional(),
});

export type DesignExportImagesInput = z.infer<typeof designExportImagesInput>;
type DesignImageExporter = (
  input: DesignExportImagesInput,
  context: ToolRunContext,
) => Promise<ToolOutcome>;

let activeExporter: DesignImageExporter | undefined;

/** Keep the open document's consent-gated exporter available after a route handoff unmounts Design Studio. */
export function registerDesignImageExporter(
  exporter: DesignImageExporter | undefined,
) {
  activeExporter = exporter;
}

export function hasDesignImageExporter() {
  return Boolean(activeExporter);
}

export async function exportActiveDesignImages(
  input: DesignExportImagesInput,
  context: ToolRunContext,
): Promise<ToolOutcome> {
  if (!activeExporter)
    throw new Error(
      "No Figma design is available to export. Open the design in Design Studio, then try again.",
    );
  return activeExporter(input, context);
}
