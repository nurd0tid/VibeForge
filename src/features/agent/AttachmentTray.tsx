'use client';

import { useRef } from 'react';
import { Camera, FileText, ImageIcon, LoaderCircle, Paperclip, X } from 'lucide-react';
import { IMAGE_TYPES, TEXT_EXTENSIONS, type ChatAttachment } from '@/lib/ai/attachments';
import type { AttachmentDraft as Draft } from './attachments-client';

const accept = [...IMAGE_TYPES, 'application/pdf', ...TEXT_EXTENSIONS.map((extension) => `.${extension}`)].join(',');

/** Drop and paste handlers for a composer element: files and pasted images become attachments. */
export function attachmentInputHandlers(draft: Draft) {
  return {
    onPaste: (event: React.ClipboardEvent) => {
      const files = [...event.clipboardData.files];
      if (!files.length) return;
      event.preventDefault();
      void draft.addFiles(files, 'paste');
    },
    onDragOver: (event: React.DragEvent) => {
      if ([...event.dataTransfer.types].includes('Files')) event.preventDefault();
    },
    onDrop: (event: React.DragEvent) => {
      const files = [...event.dataTransfer.files];
      if (!files.length) return;
      event.preventDefault();
      void draft.addFiles(files, 'drop');
    },
  };
}

/** Attach and screenshot buttons for a composer toolbar. */
export function AttachmentButtons({ draft, label, disabled, className = '', parts = 'both', screenshotProps }: {
  draft: Draft; label: string; disabled?: boolean; className?: string;
  /** A narrow toolbar can render the two buttons separately, so the screenshot button can move into an overflow menu. */
  parts?: 'both' | 'attach' | 'screenshot';
  screenshotProps?: Record<string, string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const button = `flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 ${className}`;
  return (
    <>
      {parts !== 'screenshot' && <input ref={input} type="file" multiple accept={accept} className="hidden" data-attachment-input aria-label="Attach files"
        onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ''; if (files.length) void draft.addFiles(files, 'upload'); }} />}
      {parts !== 'screenshot' && <button type="button" className={button} title="Attach images, PDFs or text files (or paste / drop them)" aria-label="Attach files" disabled={disabled || draft.busy}
        onClick={() => input.current?.click()}><Paperclip className="size-3.5" /></button>}
      {parts !== 'attach' && <button type="button" {...screenshotProps} className={button} title={`Attach a screenshot of ${label}. Taken only now, when you press this; shown here before sending.`} aria-label="Attach a screenshot of this workbench" disabled={disabled || draft.busy}
        data-attach-screenshot onClick={() => void draft.addScreenshot(label)}>{draft.busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Camera className="size-3.5" />}</button>}
    </>
  );
}

export function AttachmentPreview({ attachment, onRemove }: { attachment: ChatAttachment; onRemove?: () => void }) {
  return (
    <li data-attachment={attachment.kind} data-attachment-source={attachment.source} className="relative flex max-w-[11rem] items-center gap-1.5 rounded-md border border-border bg-background/70 p-1 pr-5 text-[11px]">
      {attachment.kind === 'image' && attachment.data
        // eslint-disable-next-line @next/next/no-img-element -- a local data URL preview, not a remote image
        ? <img src={`data:${attachment.mimeType};base64,${attachment.data}`} alt={attachment.name} className="size-9 shrink-0 rounded object-cover" />
        : attachment.kind === 'image' ? <ImageIcon className="size-4 shrink-0" /> : <FileText className="size-4 shrink-0" />}
      <span className="min-w-0">
        <span className="block truncate" title={attachment.name}>{attachment.name}</span>
        <span className="block text-muted-foreground">{attachment.source === 'screenshot' ? 'screenshot' : attachment.kind} · {Math.max(1, Math.round(attachment.size / 1024))} KB</span>
      </span>
      {onRemove && (
        <button type="button" aria-label={`Remove ${attachment.name}`} className="absolute right-0.5 top-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onRemove}>
          <X className="size-3" />
        </button>
      )}
    </li>
  );
}

/** Previews of the draft attachments, each removable, plus the last error. */
export function AttachmentList({ draft, gate }: { draft: Draft; gate?: { ok: boolean; reason?: string; warning?: string; needsConsent?: boolean; onConsent?: () => void } }) {
  if (!draft.attachments.length && !draft.error) return null;
  return (
    <div className="space-y-1 px-2 pt-2">
      {draft.attachments.length > 0 && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-1.5">
          {draft.attachments.map((attachment) => <AttachmentPreview key={attachment.id} attachment={attachment} onRemove={() => draft.remove(attachment.id)} />)}
        </ul>
      )}
      {draft.error && <p role="alert" className="text-[11px] text-destructive">{draft.error}</p>}
      {gate && !gate.ok && (
        <p role="alert" data-attachment-blocked className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
          {gate.reason}
          {gate.needsConsent && gate.onConsent && <button type="button" className="rounded border border-amber-400/50 px-1.5 py-0.5 text-amber-700 dark:text-amber-100 hover:bg-amber-400/10" onClick={gate.onConsent}>Allow</button>}
        </p>
      )}
      {gate?.ok && gate.warning && <p className="text-[11px] text-muted-foreground">{gate.warning}</p>}
    </div>
  );
}
