'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

/**
 * An in-app replacement for window.prompt, which Electron does not support (it throws "prompt() is not supported").
 * `askText` resolves with the trimmed text, or null when the person cancels. `check` returns an error message to keep
 * the dialog open with that message, or null to accept.
 */
type Options = { label: string; value?: string; confirm?: string; check?: (value: string) => string | null; inputMode?: 'text' | 'numeric' };
type Pending = { title: string; options: Options; resolve: (value: string | null) => void };

let openAsk: ((title: string, options: Options) => Promise<string | null>) | null = null;

export function askText(title: string, options: Options): Promise<string | null> {
  if (!openAsk) return Promise.resolve(null);
  return openAsk(title, options);
}

/** File and folder names: no empty names, no path separators or parent references, nothing outside the folder. */
export function checkEntryName(value: string): string | null {
  if (!value) return 'Enter a name.';
  if (value === '.' || value === '..' || value.includes('..')) return 'A name cannot contain "..".';
  if (/[\\:*?"<>|]/.test(value)) return 'A name cannot contain \\ : * ? " < > or |.';
  if (value.startsWith('/') || value.endsWith('/')) return 'A name cannot start or end with "/".';
  return null;
}

export function AskTextDialog() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    openAsk = (title, options) => new Promise((resolve) => {
      setValue(options.value ?? '');
      setError(null);
      setPending({ title, options, resolve });
    });
    return () => { openAsk = null; };
  }, []);

  useEffect(() => {
    if (!pending) return;
    // Select the name without its extension, as file managers do for a rename.
    const frame = requestAnimationFrame(() => {
      const field = input.current;
      if (!field) return;
      field.focus();
      const dot = field.value.lastIndexOf('.');
      field.setSelectionRange(0, dot > 0 ? dot : field.value.length);
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      pending.resolve(null);
      setPending(null);
    };
    window.addEventListener('keydown', onKey);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', onKey); };
  }, [pending]);

  if (!pending) return null;

  const finish = (result: string | null) => {
    pending.resolve(result);
    setPending(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = value.trim();
    const problem = pending.options.check?.(text) ?? (text ? null : 'Enter a value.');
    if (problem) { setError(problem); return; }
    finish(text);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onMouseDown={() => finish(null)}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="vf-ask-title"
        className="w-full max-w-sm rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <h2 id="vf-ask-title" className="text-sm font-semibold">{pending.title}</h2>
        <label className="mt-3 block text-xs text-muted-foreground" htmlFor="vf-ask-input">{pending.options.label}</label>
        <input
          ref={input}
          id="vf-ask-input"
          inputMode={pending.options.inputMode}
          aria-invalid={!!error}
          aria-describedby={error ? 'vf-ask-error' : undefined}
          className="mt-1 h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-destructive"
          value={value}
          onChange={(event) => { setValue(event.target.value); setError(null); }}
        />
        {error && <p id="vf-ask-error" role="alert" className="mt-1.5 text-xs text-destructive">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => finish(null)}>Cancel</Button>
          <Button type="submit">{pending.options.confirm ?? 'OK'}</Button>
        </div>
      </form>
    </div>
  );
}
