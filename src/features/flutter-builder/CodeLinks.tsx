'use client';

// From a widget to its Dart and back: open the code of the selected widget, and what the Dart analyzer says about the
// generated code with the widget each problem belongs to.
import { useMutation } from '@tanstack/react-query';
import { FileCode2, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { generate } from '@/lib/flutter-builder/dart';
import { pageOf, widgetDef, type BuilderDocument } from '@/lib/flutter-builder/model';
import { builderRequest, type CodeProblem, type WidgetSource } from './client';

// The editor takes the path inside the open project.
const editorLink = ({ path, line, column }: { path: string; line: number; column: number }) => `/workspace?${new URLSearchParams({ file: path, line: String(line), column: String(column) })}`;

/** Opens the widget's code in the editor. Code that no longer matches the app is never opened without saying so. */
export function OpenSource({ projectPath, document, id, label, busy, onGenerate }: { projectPath: string; document: BuilderDocument; id: string; label: string; busy: boolean; onGenerate: () => void }) {
  const router = useRouter();
  const find = useMutation({
    mutationFn: () => builderRequest<WidgetSource>({ action: 'findSource', projectPath, id, files: generate(document) }),
    onSuccess: ({ state, places }) => { if (state === 'current') router.push(editorLink(places[0])); },
  });
  const source = find.data;
  const problem = source && {
    current: undefined,
    outdated: 'The app changed after this Dart was generated, so the code may not show what you see here.',
    notGenerated: 'This widget is not in the generated Dart yet.',
    removed: `The key of this ${label} is no longer in the Dart files, so its code cannot be found. Put key: const ValueKey('vf:${id}') back on the widget.`,
  }[source.state];
  return (
    <div className="space-y-1.5">
      <Button type="button" size="xs" variant="outline" disabled={busy || find.isPending} title="Open this widget's generated Dart in the Code Workspace" onClick={() => find.mutate()}>
        {find.isPending ? <LoaderCircle className="size-3 animate-spin" /> : <FileCode2 className="size-3" />}Open Dart source
      </Button>
      {(find.error || problem) && (
        <div role="alert" className="space-y-1.5 rounded-md border border-border p-2 text-xs">
          <p className="[overflow-wrap:anywhere]">{find.error?.message ?? problem}</p>
          {problem && source!.state !== 'removed' && (
            <div className="flex flex-wrap gap-1">
              <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => { find.reset(); onGenerate(); }}>Generate Dart</Button>
              {source!.places[0] && <Button type="button" size="xs" variant="ghost" onClick={() => router.push(editorLink(source!.places[0]))}>Open line {source!.places[0].line} anyway</Button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The Dart analyzer's problems; one in a widget's code selects that widget, the others open the file. */
export function CodeProblems({ projectPath, document, onGo }: { projectPath: string; document: BuilderDocument; onGo: (pageId: string, widgetId: string) => void }) {
  const check = useMutation({ mutationFn: () => builderRequest<{ problems: CodeProblem[]; total: number }>({ action: 'analyze', projectPath }) });
  const problems = check.data?.problems;
  return (
    <section aria-label="Dart code problems" className="space-y-1 pt-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-semibold">Dart code</h2>
        <Button type="button" size="xs" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending && <LoaderCircle className="size-3 animate-spin" />}{check.isPending ? 'Checking…' : 'Check code'}</Button>
      </div>
      {check.error ? <p role="alert" className="px-1 text-xs text-destructive [overflow-wrap:anywhere]">{check.error.message}</p>
        : !problems ? <p className="px-1 text-xs text-muted-foreground">Checks lib/vibeforge with the Dart analyzer, including your own edits.</p>
          : !problems.length ? <p role="status" className="px-1 text-xs text-muted-foreground">The analyzer found no problems.</p>
            : (
              <ul className="space-y-1">
                {problems.map((problem, index) => {
                  const widget = problem.widget ? document.widgets[problem.widget] : undefined;
                  const page = widget && pageOf(document, problem.widget!);
                  return (
                    <li key={index} className="rounded border border-border px-2 py-1 text-xs">
                      {page
                        ? <button type="button" className="block w-full text-left font-medium hover:underline" onClick={() => onGo(page.id, problem.widget!)}>{page.name} · {widget!.name ?? widgetDef(widget!.type)?.label ?? widget!.type}</button>
                        : <span className="block font-medium">Not in a widget of this app</span>}
                      <span className={`block [overflow-wrap:anywhere] ${problem.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{problem.message}</span>
                      <Link href={editorLink(problem)} className="block truncate font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline">{problem.path}:{problem.line}</Link>
                    </li>
                  );
                })}
              </ul>
            )}
      {problems && check.data!.total > problems.length && <p className="px-1 text-xs text-muted-foreground">The first {problems.length} of {check.data!.total} problems.</p>}
    </section>
  );
}
