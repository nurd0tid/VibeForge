'use client';

import { createContext, useContext, type ComponentProps } from 'react';
import type { Components } from 'react-markdown';

/** Opens a link to a file by its path, relative to the document in `from`. */
export type MarkdownOpen = { open: (path: string) => void; canOpen?: (path: string) => boolean; from?: string };
export const MarkdownOpenContext = createContext<MarkdownOpen | null>(null);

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
  // Task list boxes only show a state, so they are drawn as a mark instead of a dead checkbox.
  input: ({ checked }) => <span role="img" aria-label={checked ? 'Done' : 'Not done'} className="mr-1">{checked ? '☑' : '☐'}</span>,
};
