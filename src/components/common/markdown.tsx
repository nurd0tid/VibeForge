'use client';

import { createContext, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import type { Components } from 'react-markdown';

/** Opens a link to a file by its path, relative to the document in `from`. */
export type MarkdownOpen = { open: (path: string) => void; canOpen?: (path: string) => boolean; from?: string };
export const MarkdownOpenContext = createContext<MarkdownOpen | null>(null);

function textFromNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textFromNode).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textFromNode(node.props.children);
  return '';
}

function MarkdownPre({ children, ...props }: ComponentProps<'pre'>) {
  const [copied, setCopied] = useState(false);
  const value = textFromNode(children).replace(/\n$/, '');
  const copy = () => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <div className="group/code relative my-3 overflow-hidden rounded-xl border border-ws-ink/10 bg-[var(--ws-141414)]">
      <div className="flex h-7 items-center justify-between border-b border-ws-ink/10 px-2 text-[10px] text-[var(--ws-8a8a8a)]">
        <span>Code</span>
        <button type="button" onClick={copy} disabled={!value} className="rounded px-1.5 py-0.5 hover:bg-ws-ink/10 hover:text-ws-ink disabled:opacity-40" aria-label="Copy code">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre {...props} className="my-0 max-w-full overflow-x-auto border-0 bg-transparent p-3">{children}</pre>
    </div>
  );
}

/** Resolves a relative link against the folder of the document it is in. An absolute path stays as it is. */
export function resolveLink(href: string, from = '') {
  let target = href.split(/[?#]/)[0];
  try { target = decodeURIComponent(target); } catch { /* keep the text as written */ }
  if (/^(\/|[a-z]:[\\/])/i.test(target)) return target;
  const parts = from.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

// A plain relative link would load that address in the app window and leave the page. Web links open in the browser,
// files open where the page can show them, and the rest is shown as text.
function MarkdownLink({ href = '', children }: ComponentProps<'a'>) {
  const opener = useContext(MarkdownOpenContext);
  if (/^(https?:|mailto:)/i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
  if (href.startsWith('#')) return <>{children}</>;
  const path = href && resolveLink(href, opener?.from);
  if (!path || !opener || opener.canOpen?.(path) === false) return <span title={href || undefined}>{children}</span>;
  return <a href={href} title={path} onClick={(event) => { event.preventDefault(); opener.open(path); }}>{children}</a>;
}

export const markdownComponents: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  pre: MarkdownPre,
  // Task list boxes only show a state, so they are drawn as a mark instead of a dead checkbox.
  input: ({ checked }) => <span role="img" aria-label={checked ? 'Done' : 'Not done'} className="mr-1">{checked ? '☑' : '☐'}</span>,
};
