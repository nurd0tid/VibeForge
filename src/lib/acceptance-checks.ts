// Runs a task's acceptance checks against what is really on disk (AUTO-0001). The window that did the work cannot
// answer for them, except for a workbench's own state, which only exists in the window.
import fs from 'node:fs/promises';
import { runOwnedCommand } from './owned-command.ts';
import { describeCheck, type AcceptanceCheck } from './task-runner.ts';
import { insideProject } from './workspace-file-access.ts';

const MAX_FILE = 4 * 1024 * 1024;
export type CheckResult = { label: string; passed: boolean; detail: string };

export async function runChecks(root: string, checks: readonly AcceptanceCheck[], workbenchState: string, signal: AbortSignal): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of checks) {
    signal.throwIfAborted();
    const label = describeCheck(check);
    const add = (passed: boolean, detail: string) => results.push({ label, passed, detail: detail.slice(0, 1000) });
    try {
      if (check.kind === 'workbench') {
        const found = workbenchState.includes(check.text);
        add(found, found ? 'Found in the workbench after the task.' : 'The workbench does not show this text after the task.');
      } else if (check.kind === 'command') {
        add(true, await runOwnedCommand(check.command, root, signal));
      } else {
        const file = await insideProject(root, check.path);
        const stats = await fs.stat(file).catch(() => null);
        if (!stats) add(false, 'The file does not exist.');
        else if (check.kind === 'file') add(true, stats.isDirectory() ? 'The folder exists.' : `The file exists (${stats.size} bytes).`);
        else if (stats.size > MAX_FILE) add(false, 'The file is larger than 4 MB, so it was not searched.');
        else {
          const found = (await fs.readFile(file, 'utf8')).includes(check.text);
          add(found, found ? 'The text is in the file.' : 'The file does not contain this text.');
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      add(false, error instanceof Error ? error.message : String(error));
    }
  }
  return results;
}

/** Current contents of the files a task changed, for the reviewer: what is on disk, not what the agent says. */
export async function changedFileMaterial(root: string, paths: readonly string[]): Promise<string> {
  const parts: string[] = [];
  for (const name of [...new Set(paths)].slice(0, 8)) {
    try {
      const file = await insideProject(root, name);
      const text = await fs.readFile(file, 'utf8');
      parts.push(`FILE ${name}\n${text.slice(0, 6000)}${text.length > 6000 ? '\n…(shortened)' : ''}`);
    } catch { parts.push(`FILE ${name}\n(could not be read)`); }
  }
  return parts.join('\n\n');
}
