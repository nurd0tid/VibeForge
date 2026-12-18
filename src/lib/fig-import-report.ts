// Track A — helpers for the .fig import UI: progress phases, report grouping and installed-font detection.

export type FigIssue = { severity: 'unsupported' | 'approximated' | 'info'; code: string; message: string; nodeId?: string; sourceId?: string; name?: string };
export type FigImportReport = {
  importer: { name: string; version: string };
  source: { fileName: string | null; path: string | null; sha256: string | null; byteLength: number | null; container: string; formatVersion: number; figmaFileName: string | null };
  importedAt: string;
  counts: Record<string, number>;
  issueTotals: Record<string, number>;
  fonts: { family: string; styles: string[]; layers: number }[];
  missingImages: number;
  issues: FigIssue[];
  issuesTruncated?: boolean;
  name?: string;
};

/** Phases reported by the desktop importer, in order, with a share of the progress bar. */
export const figPhases = [
  { phase: 'reading', label: 'Reading the file' },
  { phase: 'unpacking', label: 'Unpacking the archive' },
  { phase: 'decompressing', label: 'Decompressing the document' },
  { phase: 'decoding', label: 'Decoding layers' },
  { phase: 'mapping', label: 'Building editable layers' },
  { phase: 'saving', label: 'Saving the design' },
] as const;

export function phaseProgress(phase: string | undefined): { label: string; value: number } {
  const index = figPhases.findIndex((entry) => entry.phase === phase);
  if (index < 0) return { label: 'Starting', value: 0 };
  return { label: figPhases[index].label, value: Math.round(((index + 0.5) / figPhases.length) * 100) };
}

export type IssueGroup = { code: string; severity: FigIssue['severity']; count: number; message: string; layers: { nodeId?: string; name?: string }[] };

const severityOrder = { unsupported: 0, approximated: 1, info: 2 } as const;

/** One row per issue code: total count from the importer, a representative message and up to `perGroup` layers. */
export function groupIssues(report: Pick<FigImportReport, 'issues' | 'issueTotals'>, perGroup = 20): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const issue of report.issues) {
    let group = groups.get(issue.code);
    if (!group) {
      group = { code: issue.code, severity: issue.severity, count: report.issueTotals[issue.code] ?? 0, message: issue.message, layers: [] };
      groups.set(issue.code, group);
    }
    if (issue.nodeId && group.layers.length < perGroup && !group.layers.some((layer) => layer.nodeId === issue.nodeId)) group.layers.push({ nodeId: issue.nodeId, name: issue.name });
  }
  for (const [code, count] of Object.entries(report.issueTotals)) {
    if (!groups.has(code)) groups.set(code, { code, severity: 'unsupported', count, message: code, layers: [] });
  }
  return [...groups.values()].sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity] || right.count - left.count || left.code.localeCompare(right.code));
}

export function severityTotals(groups: IssueGroup[]) {
  const totals = { unsupported: 0, approximated: 0, info: 0 };
  for (const group of groups) totals[group.severity] += group.count;
  return totals;
}

/**
 * Whether a font family is installed, by measuring text against two different fallbacks: an installed family renders
 * the same width with either fallback. `measure(font)` returns the width of a fixed sample in that CSS font.
 */
export function fontInstalled(family: string, measure: (font: string) => number): boolean {
  const sample = (fallback: string) => measure(`72px "${family.replace(/["\\]/g, '')}", ${fallback}`);
  const base = (fallback: string) => measure(`72px ${fallback}`);
  return ['monospace', 'serif', 'sans-serif'].some((fallback) => sample(fallback) !== base(fallback));
}

export const formatBytes = (bytes: number | null | undefined) => {
  if (!bytes && bytes !== 0) return 'unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
