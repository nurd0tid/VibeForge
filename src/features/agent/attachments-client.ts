'use client';

import { useState } from 'react';
import { create } from 'zustand';
import { attachmentKindOf, attachmentProblem, type AttachmentSource, type ChatAttachment } from '@/lib/ai/attachments';

function base64Of(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/** Read a picked, dropped or pasted file into an attachment. Throws a readable error for an unsupported file. */
export async function readAttachment(file: File, source: AttachmentSource, existing: ChatAttachment[]): Promise<ChatAttachment> {
  const name = file.name || (file.type.startsWith('image/') ? `pasted-image.${file.type.split('/')[1] ?? 'png'}` : 'attachment');
  const problem = attachmentProblem(name, file.type, file.size, existing);
  if (problem) throw new Error(problem);
  const kind = attachmentKindOf(name, file.type)!;
  const base = { id: crypto.randomUUID(), kind, name, mimeType: file.type || 'text/plain', size: file.size, source };
  if (kind === 'text') return { ...base, text: await file.text() };
  return { ...base, data: base64Of(await file.arrayBuffer()) };
}

type DesktopCapture = { captureRegion?: (request: { rect: { x: number; y: number; width: number; height: number }; mode: 'data' }) => Promise<{ dataUrl?: string; error?: string; width?: number }> };

/**
 * A screenshot of the current VibeForge window, taken only when the user presses the screenshot button. In the desktop
 * app it uses the existing capture IPC (webContents.capturePage, window content only); in a browser it asks the
 * browser to share the tab or window, which shows the browser's own permission prompt.
 */
export async function captureWorkbench(existing: ChatAttachment[], label: string): Promise<ChatAttachment> {
  const desktop = (window as Window & { vibeforgeDesktop?: DesktopCapture }).vibeforgeDesktop;
  let dataUrl: string | undefined;
  if (desktop?.captureRegion) {
    const result = await desktop.captureRegion({ rect: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, mode: 'data' });
    if (result.error) throw new Error(result.error);
    dataUrl = result.dataUrl;
    if (!dataUrl) throw new Error('This VibeForge build cannot return screenshots to the agent yet. Update the desktop app.');
  } else if (navigator.mediaDevices?.getDisplayMedia) {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    try {
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')!.drawImage(video, 0, 0);
      dataUrl = canvas.toDataURL('image/png');
    } finally {
      for (const track of stream.getTracks()) track.stop();
    }
  } else {
    throw new Error('Screenshots need VibeForge Desktop or a browser that can share the screen.');
  }
  const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const size = Math.floor(data.length * 3 / 4);
  const name = `${label.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'workbench'}-screenshot.png`;
  const problem = attachmentProblem(name, 'image/png', size, existing);
  if (problem) throw new Error(problem);
  return { id: crypto.randomUUID(), kind: 'image', name, mimeType: 'image/png', size, data, source: 'screenshot' };
}

export type AttachmentDraft = {
  attachments: ChatAttachment[];
  error: string;
  busy: boolean;
  setError: (error: string) => void;
  addFiles: (files: Iterable<File>, source: AttachmentSource) => Promise<void>;
  addScreenshot: (label: string) => Promise<void>;
  /** Adds a prepared attachment (for example a redacted log excerpt), validated like a picked file. */
  addAttachment: (attachment: ChatAttachment) => void;
  remove: (id: string) => void;
  clear: () => void;
};

/** A draft of composer attachments: one per AgentDock, one shared by the Workspace composer and its send handler. */
export function createAttachmentDraftStore() {
  return create<AttachmentDraft>()((set, get) => ({
    attachments: [], error: '', busy: false,
    setError: (error) => set({ error }),
    addFiles: async (files, source) => {
      set({ error: '', busy: true });
      const added: ChatAttachment[] = [];
      let error = '';
      for (const file of files) {
        try {
          added.push(await readAttachment(file, source, [...get().attachments, ...added]));
        } catch (problem) {
          error = problem instanceof Error ? problem.message : String(problem);
        }
      }
      set((state) => ({ attachments: [...state.attachments, ...added], error, busy: false }));
    },
    addScreenshot: async (label) => {
      set({ error: '', busy: true });
      try {
        const shot = await captureWorkbench(get().attachments, label);
        set((state) => ({ attachments: [...state.attachments, shot], busy: false }));
      } catch (problem) {
        const message = problem instanceof Error ? problem.message : String(problem);
        set({ busy: false, error: /denied|NotAllowed|Permission/i.test(message) ? 'Screenshot cancelled: screen sharing was not allowed.' : message });
      }
    },
    addAttachment: (attachment) => {
      const problem = attachmentProblem(attachment.name, attachment.mimeType, attachment.size, get().attachments);
      if (problem) set({ error: problem });
      else set((state) => ({ attachments: [...state.attachments, attachment], error: '' }));
    },
    remove: (id) => set((state) => ({ attachments: state.attachments.filter((item) => item.id !== id) })),
    clear: () => set({ attachments: [], error: '' }),
  }));
}

/** A composer-local draft (AgentDock). */
export function useAttachmentDraft(): AttachmentDraft {
  const [store] = useState(createAttachmentDraftStore);
  return store();
}

/** The Workspace composer's draft; the send handler takes it from here. */
export const useWorkspaceAttachmentDraft = createAttachmentDraftStore();

/** Attachments of sent Workspace messages, by message id. Kept in memory only, never in chat history storage. */
const sentAttachments = new Map<string, ChatAttachment[]>();
export function rememberAttachments(messageId: string, attachments: ChatAttachment[]) {
  if (attachments.length) sentAttachments.set(messageId, attachments);
}
export function attachmentsOf(messageId: string | undefined) {
  return messageId ? sentAttachments.get(messageId) : undefined;
}

/**
 * Attachments another part of a workbench prepared after the user reviewed and approved them (XWB-0004: a redacted
 * container log excerpt), waiting for that workbench's agent dock to put them in its draft. Memory only.
 */
export const useAttachmentHandoff = create<{
  pending: Record<string, ChatAttachment[]>;
  offer: (workbenchId: string, attachment: ChatAttachment) => void;
  take: (workbenchId: string) => ChatAttachment[];
}>()((set, get) => ({
  pending: {},
  offer: (workbenchId, attachment) => set((state) => ({ pending: { ...state.pending, [workbenchId]: [...(state.pending[workbenchId] ?? []), attachment] } })),
  take: (workbenchId) => {
    const taken = get().pending[workbenchId] ?? [];
    if (taken.length) set((state) => ({ pending: { ...state.pending, [workbenchId]: [] } }));
    return taken;
  },
}));
