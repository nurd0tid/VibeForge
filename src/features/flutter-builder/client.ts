import type { BuilderDocument } from '@/lib/flutter-builder/model';
import type { GeneratedFile } from '@/lib/flutter-builder/dart';
import type { StateManagement } from '@/lib/flutter-builder/state-management';

export type StateManagementDetection = { detected?: StateManagement; candidates?: StateManagement[]; conflict?: { document: StateManagement; detected: StateManagement } };
export type BuilderView = { document: BuilderDocument | null; history: { canUndo: boolean; canRedo: boolean }; stateManagement?: StateManagementDetection };
/** A settled run of lines (`skipped` of them left out in the middle), or a place a person and the Builder both changed. */
export type MergePiece = { lines: string[]; skipped?: number } | { lines?: undefined; base: string[]; mine: string[]; next: string[] };
export type MergeChoice = 'mine' | 'next' | 'both';
/** `pieces` is there when the hand edits could be merged except for some places; `token` names these exact versions. */
export type GenerateConflict = { path: string; reason: 'modified' | 'unmanaged' | 'modifiedStale' | 'unmanagedStale'; current: string; next: string | null; token?: string; pieces?: MergePiece[]; broken?: string };
export type MergeResolutions = Record<string, { token: string; choices: MergeChoice[] }>;
export type GenerateResult = {
  written: string[]; unchanged: string[]; removed: string[]; conflicts: GenerateConflict[]; formatted: boolean; pending?: string[];
  /** Packages generated code imports that pubspec.yaml does not declare; nothing is written until they are added. */
  missingDependencies?: string[];
  /** With `dryRun`: the Dart of every file that would change, before and after. */
  changes?: { path: string; current: string | null; next: string | null; merged?: true }[];
  /** Files whose hand edits stayed because the app did not change them, and files where both were merged. */
  kept?: string[];
  merged?: { path: string; edits: number }[];
};

type BuilderRequest =
  | { action: 'open'; projectPath: string }
  | { action: 'create'; projectPath: string; document: BuilderDocument }
  | { action: 'save'; projectPath: string; revision: number; document: BuilderDocument }
  | { action: 'undo' | 'redo'; projectPath: string; revision: number }
  | { action: 'generate'; projectPath: string; files: GeneratedFile[]; overwrite?: string[]; resolutions?: MergeResolutions; languages?: string[]; network?: boolean; dryRun?: true }
  | { action: 'settings'; projectPath: string; change?: SettingsChange; dryRun?: true; digest?: string }
  | { action: 'findSymbols'; projectPath: string; names: string[] }
  | { action: 'undoGenerate'; projectPath: string }
  | { action: 'writePreview'; projectPath: string; files: GeneratedFile[] }
  | { action: 'buildTargets' | 'buildStatus' | 'cancelBuild'; projectPath: string }
  | { action: 'startBuild'; projectPath: string; target: string; environment?: string }
  | { action: 'showBuild'; projectPath: string; target: string }
  /** Which private environment values this computer has, after an optional change. The values themselves are never returned. */
  | { action: 'privateValues'; projectPath: string; set?: { environment: string; name: string; value: string | null }; renames?: Record<string, string> }
  | { action: 'useEntry'; projectPath: string; content: string }
  | { action: 'runTests'; projectPath: string; files: string[] }
  | { action: 'testStatus' | 'cancelTests' | 'analyze' | 'gitReview'; projectPath: string }
  | { action: 'findSource'; projectPath: string; id: string; files: GeneratedFile[] }
  /** A local commit of exactly these files, and a commit that takes the last one back. Nothing is pushed. */
  | { action: 'gitCommit'; projectPath: string; files: string[]; message: string }
  | { action: 'gitRevert'; projectPath: string; hash: string }
  | { action: 'versions'; projectPath: string }
  | { action: 'readVersion' | 'mergeSource'; projectPath: string; id: string }
  | VersionChange & { projectPath: string; revision: number }
  | { action: 'addDependency'; projectPath: string; name: string }
  | { action: 'putAsset'; projectPath: string; mediaType: string; data: string; sha256?: string }
  | { action: 'readAsset'; projectPath: string; path: string }
  | { action: 'putFont'; projectPath: string; family: string; weight: number; italic: boolean; data: string; license?: string }
  | { action: 'packages'; projectPath: string }
  | { action: 'previewPackage' | 'changePackage'; projectPath: string; change: PackageChange }
  | { action: 'createCustomFile'; projectPath: string; file: string; content: string }
  | { action: 'customStatus'; projectPath: string; widgets: { name: string; file: string; params: string[]; kind?: 'function' | 'pure' }[] };
/** Where a widget's Dart is now. `outdated`: the app changed since it was generated; `removed`: its key is gone from the file. */
export type WidgetSource = { state: 'current' | 'outdated' | 'notGenerated' | 'removed'; places: { file: string; path: string; line: number; column: number; endLine: number }[] };
/** A message of the Dart analyzer, with the widget whose code it is in when there is one. */
export type CodeProblem = { severity: 'error' | 'warning' | 'info'; code: string; file: string; path: string; line: number; column: number; message: string; widget?: string };
export type TestResult = { name: string; passed: boolean; milliseconds: number; ranAt: number; message?: string };
export type TestRun = { state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'; message?: string; files: string[]; logs: string[]; results: Record<string, TestResult> };
/** Changes in the project's Git repository; `generated` files come from the Builder. Text is missing for binary and very large files. */
export type GitReview = { repository: false } | {
  repository: true; branch: string; files: { path: string; generated: boolean; conflicted?: true; binary?: true; before?: string | null; after?: string | null }[];
  last?: { hash: string; short: string; subject: string; date: string; newest: boolean };
};
/** Saving, restoring and merging whole versions of the app; each returns the app as it is afterwards. */
export type VersionChange =
  | { action: 'saveVersion' | 'createBranch'; name: string }
  | { action: 'restoreVersion' | 'deleteVersion' | 'switchBranch' | 'deleteBranch'; id: string }
  | { action: 'applyMerge'; id: string; theirsDigest: string; document: BuilderDocument; summary: string[] };
/** A kept copy of the app. An automatic one is made before a restore or merge and gives way when the list is full. */
export type SavedVersion = { id: string; name: string; auto: boolean; created: number; branch: string; pages?: number; widgets?: number; damaged?: true; merge?: { from: string; summary: string[] } };
export type Branch = { id: string; name: string; from?: string; created?: number };
export type VersionList = { versions: SavedVersion[]; current: string; branches: Branch[] };
export type MergeSource = { base: BuilderDocument; theirs: BuilderDocument; theirsDigest: string; name: string };
/** Settings in the platform folders: the name people see and the app ID per platform, the version, and network access. */
export type ProjectSettings = { name: Record<string, string>; id: Record<string, string>; version: string | null; network: Record<string, boolean> };
export type SettingsChange = { name?: string; id?: string; version?: string; network?: boolean };
export type SettingsReview = { settings: ProjectSettings; digest: string; changes: { path: string; current: string; next: string }[] };
/** A line of the developer's own Dart that uses a name. */
export type SymbolUse = { path: string; line: number; text: string };
/** A direct dependency in pubspec.yaml: its section and its version constraint or kind (`sdk: flutter`, `path`, `git`). */
export type PackageDependency = { name: string; section: 'dependencies' | 'dev_dependencies'; source: string };
/** Adding a package, optionally at a version and as a development dependency, or removing one. */
export type PackageChange = { op: 'add'; name: string; constraint?: string; dev?: boolean } | { op: 'remove'; name: string };
export type PackagePreview = { command: string; output: string; declared: PackageDependency | null };
/** A custom widget checked against the developer's file. */
export type CustomStatus = { name: string; path: string; state: 'ok' | 'missing' | 'noClass' | 'missingParams'; missingParams?: string[] };

/** A finished release build kept under build/vibeforge, with the processors its program runs on. */
export type BuildArtifact = {
  target: string; path: string; bytes: number; architectures: string[]; program?: string; signed: boolean; builtAt: string; environment?: string;
  /** Android only, read from the built file: who signed it, and what its manifest says. */
  signing?: { state: 'debug' | 'own' | 'unsigned' | 'unknown'; subject?: string; problem?: string };
  app?: { package?: string; versionCode?: string; versionName?: string; minSdk?: string; targetSdk?: string };
};
export type BuildTarget = { target: string; label: string; ready: boolean; reason?: string; artifact?: BuildArtifact };
export type BuildStatus = { state: 'idle' | 'building' | 'done' | 'failed' | 'cancelled'; target?: string; message?: string; logs: string[]; artifact?: BuildArtifact; startedAt?: number; finishedAt?: number };

type Bridge = { flutterBuilder?: (request: BuilderRequest) => Promise<{ data: unknown } | { error: string }> };

export const builderBridge = () => (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop?.flutterBuilder;

export async function builderRequest<T>(request: BuilderRequest): Promise<T> {
  const bridge = builderBridge();
  if (!bridge) throw new Error('Open the Flutter Builder in VibeForge Desktop.');
  const result = await bridge(request);
  if ('error' in result) throw new Error(result.error);
  return result.data as T;
}

export type CaptureResult = { path?: string; canceled?: boolean; copied?: boolean; width?: number; height?: number; error?: string };
type CaptureBridge = { captureRegion?: (request: { rect: { x: number; y: number; width: number; height: number }; mode: 'save' | 'copy'; name?: string }) => Promise<CaptureResult> };

/** Capture a rectangle of the window (CSS pixels of the page) as PNG, saved through a dialog or copied to the clipboard. */
export async function captureRegion(element: Element, mode: 'save' | 'copy', name?: string): Promise<CaptureResult> {
  const bridge = (window as Window & { vibeforgeDesktop?: CaptureBridge }).vibeforgeDesktop?.captureRegion;
  if (!bridge) return { error: 'Screenshots need VibeForge Desktop.' };
  const box = element.getBoundingClientRect();
  return bridge({ rect: { x: box.x, y: box.y, width: box.width, height: box.height }, mode, name });
}
