export type PreviewState = {
  state: 'idle' | 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';
  projectPath?: string;
  url?: string;
  message?: string;
  /** The project file that runs instead of lib/main.dart. */
  entry?: string;
  /** Plugins of the project with no web implementation. */
  pluginsWithoutWeb?: string[];
  logs: string[];
};

type PreviewRequest = { action: 'start'; projectPath: string; entry?: string } | { action: 'status' | 'stop' };
type PreviewResponse = { data: PreviewState } | { error: string };

export function previewBridge() {
  return (window as Window & {
    vibeforgeDesktop?: {
      openFolder?: () => Promise<string | null>;
      flutterWebPreview?: (request: PreviewRequest) => Promise<PreviewResponse>;
    };
  }).vibeforgeDesktop;
}

export async function previewRequest(request: PreviewRequest) {
  const requestPreview = previewBridge()?.flutterWebPreview;
  if (!requestPreview) throw new Error('Open Flutter Web Preview in VibeForge Desktop.');
  const result = await requestPreview(request);
  if ('error' in result) throw new Error(result.error);
  return result.data;
}
