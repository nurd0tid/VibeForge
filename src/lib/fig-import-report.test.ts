// Track A — .fig import report helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figPhases, fontInstalled, formatBytes, groupIssues, phaseProgress, severityTotals, type FigIssue } from './fig-import-report.ts';

test('fig import report: phases advance the progress bar in order', () => {
  const values = figPhases.map((entry) => phaseProgress(entry.phase).value);
  assert.deepEqual([...values].sort((a, b) => a - b), values);
  assert.ok(values[0] > 0 && values.at(-1)! < 100);
  assert.deepEqual(phaseProgress('nonsense'), { label: 'Starting', value: 0 });
  assert.equal(phaseProgress('mapping').label, 'Building editable layers');
});

test('fig import report: issues group by code with totals, severity order and bounded layer lists', () => {
  const issues: FigIssue[] = [
    { severity: 'approximated', code: 'stroke.align', message: 'Inside stroke drawn centered', nodeId: 'a', name: 'A' },
    { severity: 'approximated', code: 'stroke.align', message: 'Inside stroke drawn centered', nodeId: 'a', name: 'A' },
    { severity: 'approximated', code: 'stroke.align', message: 'Inside stroke drawn centered', nodeId: 'b', name: 'B' },
    { severity: 'unsupported', code: 'text.styleRuns', message: 'Mixed styles', nodeId: 'c', name: 'C' },
  ];
  const groups = groupIssues({ issues, issueTotals: { 'stroke.align': 65, 'text.styleRuns': 2, 'boolean.live': 52 } }, 1);
  assert.deepEqual(groups.map((group) => group.code), ['boolean.live', 'text.styleRuns', 'stroke.align']);
  assert.equal(groups[2].count, 65, 'the importer total is shown, not the truncated list length');
  assert.deepEqual(groups[2].layers, [{ nodeId: 'a', name: 'A' }]);
  assert.deepEqual(severityTotals(groups), { unsupported: 54, approximated: 65, info: 0 });
});

test('fig import report: installed fonts are detected by comparing fallback widths', () => {
  const widths: Record<string, number> = { monospace: 100, serif: 90, 'sans-serif': 80 };
  const missing = (font: string) => widths[font.split(', ').at(-1)!.replace('72px ', '')];
  assert.equal(fontInstalled('Nope', missing), false);
  const installed = (font: string) => (font.includes('"Inter"') ? 85 : missing(font));
  assert.equal(fontInstalled('Inter', installed), true);
});

test('fig import report: byte sizes format', () => {
  assert.equal(formatBytes(null), 'unknown size');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(850_300), '830.4 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
});
