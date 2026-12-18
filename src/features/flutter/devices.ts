export type FlutterTarget = {
  id: string;
  name: string;
  platform: string;
  sdk: string;
  emulator: boolean;
  supported: boolean;
  hotReload: boolean;
  hotRestart: boolean;
};

export type VirtualDevice = {
  id: string;
  name: string;
  platform: 'android' | 'ios';
  runtime: string;
  state: string;
};

type SdkSource = 'automatic' | 'selected' | 'project' | 'fvm';

export type FlutterInventory = {
  sdk: { flutter: string; dart: string; channel: string; root: string; source: SdkSource } | null;
  unavailable?: SdkSource;
  project: string;
  host: string;
  devices: FlutterTarget[];
  emulators: VirtualDevice[];
  warnings: string[];
};

export type FlutterDoctorResult = { output: string; code: number | null };

export type FlutterRequest = {
  projectRoot: string | null;
} & (
  | { action: 'discover' | 'doctor' }
  | { action: 'choose-sdk' | 'reset-sdk'; scope: 'project' | 'default' }
  | { action: 'start-emulator'; platform: 'android' | 'ios'; target: string }
  | { action: 'create-project'; name: string; org: string; platforms: FlutterPlatform[] }
);

export const flutterPlatforms = ['android', 'ios', 'web', 'macos', 'windows', 'linux'] as const;
export type FlutterPlatform = typeof flutterPlatforms[number];

type RequestWithId = (FlutterRequest & { id: string }) | { action: 'cancel'; id: string };
type Bridge = {
  flutterDevices?: (request: RequestWithId) => Promise<{ data: unknown } | { error: string }>;
};

export function flutterBridge() {
  return (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop?.flutterDevices;
}

export async function flutterRequest<T>(request: FlutterRequest, signal?: AbortSignal): Promise<T> {
  const invoke = flutterBridge();
  if (!invoke) throw new Error('Open VibeForge Desktop to use your local Flutter SDK.');
  signal?.throwIfAborted();
  const id = crypto.randomUUID();
  const cancel = () => { void invoke({ action: 'cancel', id }).catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await invoke({ ...request, id });
    signal?.throwIfAborted();
    if ('error' in result) throw new Error(result.error);
    return result.data as T;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
