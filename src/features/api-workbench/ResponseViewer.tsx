'use client';

import { useMemo, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes, type AssertionResult } from '@/lib/api-workbench-model';
import type { ResponsePreview } from './client';
import { inputClass, secretName } from './fields';
import { graphqlErrors } from './graphql';

export type RunState = { busy: boolean; response?: ResponsePreview; error: string; results: AssertionResult[] };

function Highlighted({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const pieces: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  let from = 0;
  let index = lower.indexOf(needle);
  while (index >= 0 && pieces.length < 2000) {
    if (index > from) pieces.push(text.slice(from, index));
    pieces.push(<mark key={index} data-search-match className="rounded-sm bg-amber-300/70 text-foreground">{text.slice(index, index + query.length)}</mark>);
    from = index + query.length;
    index = lower.indexOf(needle, from);
  }
  pieces.push(text.slice(from));
  return <>{pieces}</>;
}

export function ResponseViewer({ state, onCancel, graphql = false }: { state?: RunState; onCancel: () => void; graphql?: boolean }) {
  const [tab, setTab] = useState<'body' | 'headers' | 'tests'>('body');
  const [pretty, setPretty] = useState(true);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState<'ok' | 'failed' | ''>('');
  const response = state?.response;
  const isJson = Boolean(response && !response.binary && response.headers.some(({ name, value }) => name.toLowerCase() === 'content-type' && /json/i.test(value)));
  const body = useMemo(() => {
    if (!response) return '';
    if (isJson && pretty && !response.truncated) {
      try { return JSON.stringify(JSON.parse(response.preview), null, 2); } catch { return response.preview; }
    }
    return response.preview;
  }, [response, isJson, pretty]);
  const errors = useMemo(() => graphql && response && !response.binary && !response.truncated ? graphqlErrors(response.preview) : [], [graphql, response]);
  const matches = useMemo(() => {
    if (!query) return 0;
    let count = 0;
    const lower = body.toLowerCase();
    const needle = query.toLowerCase();
    for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, index + needle.length)) count++;
    return count;
  }, [body, query]);

  if (state?.busy) {
    return (
      <div role="status" className="flex items-center gap-3 p-3 text-sm text-muted-foreground">
        Waiting for the server…
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel request</Button>
      </div>
    );
  }
  if (state?.error) return <p role="alert" data-response-error className="p-3 text-sm text-destructive">{state.error}</p>;
  if (!response) return <p className="p-3 text-sm text-muted-foreground">Send the request to see its response. Press ⌘/Ctrl + Enter to send.</p>;
  const passed = state.results.filter((result) => result.passed).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
    setTimeout(() => setCopied(''), 1500);
  };
  return (
    <section aria-label="Response" className="flex size-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2 font-mono text-xs" data-response-summary>
        <span data-response-status={response.status} className={response.status >= 400 ? 'font-semibold text-destructive' : response.status >= 300 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'font-semibold text-emerald-700 dark:text-emerald-400'}>
          {response.status} {response.statusText}
        </span>
        <span className="text-muted-foreground">{response.durationMs.toFixed(0)} ms</span>
        <span className="text-muted-foreground">{formatBytes(response.bytes)}</span>
        {response.truncated && <span className="text-amber-700 dark:text-amber-400">Showing the first 1 MB</span>}
        {state.results.length > 0 && (
          <span className={passed === state.results.length ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'} data-test-summary>
            Tests {passed}/{state.results.length} passed
          </span>
        )}
        {errors.length > 0 && <span className="font-semibold text-destructive">{errors.length} GraphQL {errors.length === 1 ? 'error' : 'errors'}</span>}
      </div>
      {errors.length > 0 && (
        <div role="alert" data-graphql-errors={errors.length} className="max-h-32 overflow-auto border-b bg-destructive/5 px-3 py-1.5 text-xs">
          <ul className="grid gap-1">
            {errors.map((error, index) => (
              <li key={index} data-graphql-error className="text-destructive">
                <span className="font-medium">{error.message}</span>
                {(error.path || error.locations) && (
                  <span className="ml-2 font-mono text-[11px] text-muted-foreground">{error.path ? `path ${error.path}` : ''}{error.path && error.locations ? ' · ' : ''}{error.locations ? `at ${error.locations}` : ''}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1" role="tablist" aria-label="Response views">
        {(['body', 'headers', 'tests'] as const).map((view) => (
          <Button key={view} type="button" role="tab" size="sm" variant={tab === view ? 'secondary' : 'ghost'} aria-selected={tab === view} onClick={() => setTab(view)}>
            {view === 'body' ? 'Body' : view === 'headers' ? `Headers (${response.headers.length})` : `Test results (${state.results.length})`}
          </Button>
        ))}
        {tab === 'body' && (
          <div className="ml-auto flex items-center gap-1">
            {isJson && !response.truncated && (
              <Button type="button" size="sm" variant="ghost" aria-pressed={pretty} onClick={() => setPretty(!pretty)}>{pretty ? 'Pretty' : 'Raw'}</Button>
            )}
            <input className={`${inputClass} h-7 w-36`} aria-label="Search response body" placeholder="Search body" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <span className="text-xs text-muted-foreground" data-search-count={matches}>{matches} {matches === 1 ? 'match' : 'matches'}</span>}
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Copy response body" disabled={response.binary} title={response.binary ? 'A binary body cannot be copied as text' : 'Copy response body'} onClick={copy}>
              {copied === 'ok' ? <Check className="size-3.5" /> : copied === 'failed' ? <X className="size-3.5" /> : <Copy className="size-3.5" />}
            </Button>
            <span role="status" className="sr-only">{copied === 'ok' ? 'Response copied' : copied === 'failed' ? 'The clipboard is unavailable' : ''}</span>
          </div>
        )}
      </div>
      {tab === 'body' && (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {response.binary && <p className="mb-2 text-xs text-muted-foreground">Binary response: first 128 bytes in hexadecimal.</p>}
          {body ? <pre data-response-body className="whitespace-pre-wrap break-all font-mono text-xs"><Highlighted text={body} query={query} /></pre>
            : <p className="text-xs text-muted-foreground">Empty response body.</p>}
        </div>
      )}
      {tab === 'headers' && (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="bg-muted/40"><tr><th className="p-2">Header</th><th className="p-2">Value</th></tr></thead>
            <tbody>
              {response.headers.map(({ name, value }, index) => (
                <tr className="border-t" key={`${name}:${index}`}>
                  <th className="p-2 align-top font-normal">{name}</th>
                  <td className="break-all p-2">{secretName.test(name) ? '••••••' : value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'tests' && (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {state.results.length === 0 ? <p className="p-1 text-xs text-muted-foreground">This request has no enabled tests. Add them in the Tests tab.</p> : (
            <ul className="grid gap-1" data-test-results>
              {state.results.map((result) => (
                <li key={result.id} data-test-result={result.passed ? 'pass' : 'fail'} className="flex items-start gap-2 rounded px-2 py-1 text-xs odd:bg-muted/40">
                  <span className={result.passed ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'font-semibold text-destructive'}>{result.passed ? 'PASS' : 'FAIL'}</span>
                  <span className="min-w-0 flex-1 break-words">{result.label}</span>
                  <span className="max-w-[40%] truncate font-mono text-muted-foreground" title={result.actual}>{result.actual}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
