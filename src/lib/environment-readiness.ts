// Track F — Setup / Environment Center: shared readiness types and pure helpers (target requirements, state labels).

export const readinessStates = [
  'not-required', 'not-installed', 'not-detected', 'incompatible', 'missing-dependency',
  'license', 'not-running', 'permission-denied', 'offline', 'broken', 'ready',
] as const;
export type ReadinessState = typeof readinessStates[number];

export const capabilityIds = ['flutter', 'dart', 'android', 'ios', 'docker', 'git', 'node', 'chrome'] as const;
export type Capability = typeof capabilityIds[number];

export type RemediationAction = {
  id: string;
  label: string;
  kind: 'url' | 'job' | 'terminal' | 'set-sdk';
  link?: string;
  confirm?: string;
  provider?: string;
};

export type Remediation = {
  why: string;
  link?: string;
  commands: { text: string; description?: string }[];
  note?: string;
  actions: RemediationAction[];
};

export type ReadinessItem = {
  id: string;
  label: string;
  state: ReadinessState;
  required: boolean;
  detail: string;
  version?: string | null;
  path?: string | null;
  avds?: string[];
  remediation?: Remediation | null;
};

export type ReadinessResult = {
  capability: Capability;
  title: string;
  state: ReadinessState;
  summary: string;
  remediation: Remediation | null;
  version: string | null;
  path: string | null;
  provider: string | null;
  details: { label: string; value: string }[];
  items: ReadinessItem[];
  checkedAt: string;
  durationMs: number;
  host: string;
  isolated: boolean;
};

export type HostInfo = { platform: string; arch: string; release: string; isolated: boolean; isolatedPath: string | null; capabilities: Capability[]; checked: Capability[] };

export type DoctorSection = {
  title: string;
  status: 'ok' | 'partial' | 'missing';
  capability: string;
  state: ReadinessState;
  info: string[];
  issues: { severity: 'error' | 'warning'; text: string; state: ReadinessState; action?: string; link?: string }[];
};
export type DoctorResult = { sections: DoctorSection[]; issueCount: number; noIssues: boolean; exitCode: number | null };

export type SetupJob = {
  id: string;
  key: string;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  code: number | null;
  error: string | null;
  result: DoctorResult | null;
  command: string;
  lines: string[];
  cursor: number;
  startedAt: string;
  finishedAt: string | null;
};

export const stateMeta: Record<ReadinessState, { label: string; tone: 'ok' | 'warn' | 'error' | 'muted' }> = {
  ready: { label: 'Ready', tone: 'ok' },
  'not-required': { label: 'Not required', tone: 'muted' },
  'not-installed': { label: 'Not installed', tone: 'error' },
  'not-detected': { label: 'Installed, not detected', tone: 'warn' },
  incompatible: { label: 'Incompatible version', tone: 'error' },
  'missing-dependency': { label: 'Missing dependency', tone: 'warn' },
  license: { label: 'License not accepted', tone: 'warn' },
  'not-running': { label: 'Not running', tone: 'warn' },
  'permission-denied': { label: 'Permission denied', tone: 'error' },
  offline: { label: 'Offline', tone: 'warn' },
  broken: { label: 'Broken configuration', tone: 'error' },
};

export const capabilityTitles: Record<Capability, string> = {
  flutter: 'Flutter SDK', dart: 'Dart SDK', android: 'Android toolchain', ios: 'Xcode (iOS & macOS)',
  docker: 'Docker', git: 'Git', node: 'Node.js', chrome: 'Chrome (web debugging)',
};

export const targets = ['android', 'ios', 'web', 'desktop'] as const;
export type Target = typeof targets[number];
export const targetLabels: Record<Target, string> = { android: 'Android', ios: 'iOS', web: 'Web', desktop: 'Desktop' };

export type Requirement = { capability: Capability; required: boolean; reason: string };

/** Whether a target can be built on this host. iOS (and macOS desktop) builds need a Mac. */
export function targetAvailability(target: Target, host: string): { available: boolean; reason: string } {
  if (target === 'ios' && host !== 'darwin') return { available: false, reason: 'iOS apps can only be built on a Mac with Xcode.' };
  if (target === 'desktop') {
    const name = host === 'darwin' ? 'macOS' : host === 'win32' ? 'Windows' : host === 'linux' ? 'Linux' : null;
    return name ? { available: true, reason: `Builds a ${name} desktop app on this computer.` } : { available: false, reason: 'Desktop builds are not supported on this operating system.' };
  }
  const reasons: Record<Exclude<Target, 'desktop'>, string> = {
    android: 'Runs on an Android emulator or a USB device.',
    ios: 'Runs on the iOS Simulator or an iPhone.',
    web: 'Runs in VibeForge’s built-in web preview.',
  };
  return { available: true, reason: reasons[target] };
}

/** The tools a target needs on this host, in the order a beginner should fix them. */
export function requirementsFor(target: Target, host: string): Requirement[] {
  const base: Requirement[] = [
    { capability: 'flutter', required: true, reason: 'Builds and runs your app.' },
    { capability: 'dart', required: true, reason: 'The language Flutter apps are written in; comes with Flutter.' },
  ];
  switch (target) {
    case 'android':
      return [...base, { capability: 'android', required: true, reason: 'Android SDK, licenses, JDK and an emulator or device.' }, { capability: 'git', required: false, reason: 'Recommended for saving versions of your project.' }];
    case 'ios':
      return host === 'darwin' ? [...base, { capability: 'ios', required: true, reason: 'Xcode builds iOS apps and runs the Simulator.' }, { capability: 'git', required: false, reason: 'Recommended for saving versions of your project.' }] : [];
    case 'web':
      return [...base, { capability: 'chrome', required: false, reason: 'Only for flutter run -d chrome; the built-in preview does not need it.' }, { capability: 'git', required: false, reason: 'Recommended for saving versions of your project.' }];
    case 'desktop':
      return host === 'darwin'
        ? [...base, { capability: 'ios', required: true, reason: 'Xcode builds macOS desktop apps.' }, { capability: 'git', required: false, reason: 'Recommended for saving versions of your project.' }]
        : [...base, { capability: 'git', required: false, reason: 'Recommended for saving versions of your project.' }];
  }
}

/** Platform-specific toolchains that only `flutter doctor` checks (no dedicated probe). */
export function doctorOnlyNote(target: Target, host: string): string | null {
  if (target !== 'desktop') return null;
  if (host === 'win32') return 'Windows desktop builds also need Visual Studio with the “Desktop development with C++” workload. Run flutter doctor below to check it.';
  if (host === 'linux') return 'Linux desktop builds also need clang, CMake, Ninja and GTK development headers. Run flutter doctor below to check them.';
  return null;
}

export type Progress = { total: number; ready: number; blocking: Capability[]; unknown: Capability[] };

/** Summarize the required tools for a target from the results checked so far. */
export function progressFor(requirements: Requirement[], results: Partial<Record<Capability, ReadinessResult>>): Progress {
  const required = requirements.filter((requirement) => requirement.required);
  const unknown = required.filter((requirement) => !results[requirement.capability]).map((requirement) => requirement.capability);
  const blocking = required.filter((requirement) => {
    const state = results[requirement.capability]?.state;
    return state && state !== 'ready' && state !== 'not-required';
  }).map((requirement) => requirement.capability);
  return { total: required.length, ready: required.length - unknown.length - blocking.length, blocking, unknown };
}

/** Flutter platforms to create for a target, and where to run it in the Flutter studio. */
export function projectPlatforms(target: Target, host: string): string[] {
  if (target === 'desktop') return [host === 'darwin' ? 'macos' : host === 'win32' ? 'windows' : 'linux'];
  return [target];
}

export function runRoute(target: Target): string {
  return target === 'web' ? '/flutter-builder?surface=web' : '/flutter-builder?surface=devices';
}

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && (capabilityIds as readonly string[]).includes(value);
}
