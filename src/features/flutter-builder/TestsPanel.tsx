'use client';

// Tests of the app: recorded by clicking on the canvas, with fixed server answers, run with the project's Flutter SDK.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CircleCheck, CircleX, LoaderCircle, Play, Plus, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { answerableCalls, describeStep, stepLabels, testFiles, type AppTest, type TestStep } from '@/lib/flutter-builder/app-tests';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { inputStyle, newId, type Apply } from './ApiFields';
import { builderRequest, type TestRun } from './client';
import { Select } from './Select';

/** Which test takes the clicks on the canvas; `check` adds what should show instead of using the app. */
export type Recording = { test: string; check: boolean };

export function TestsPanel({ projectPath, document, busy, apply, recording, onRecord, onGenerate }: {
  projectPath: string; document: BuilderDocument; busy: boolean; apply: Apply; recording?: Recording; onRecord: (recording?: Recording) => void;
  /** Writes the Dart; false when something has to be settled first. */
  onGenerate: () => Promise<boolean>;
}) {
  const queryClient = useQueryClient();
  const key = ['flutter-builder-tests', projectPath];
  const [openId, setOpenId] = useState<string>();
  const status = useQuery({ queryKey: key, retry: false, refetchOnWindowFocus: false, queryFn: () => builderRequest<TestRun>({ action: 'testStatus', projectPath }), refetchInterval: (query) => (query.state.data?.state === 'running' ? 700 : false) });
  const run = useMutation({
    mutationFn: async (files: string[]) => {
      if (!await onGenerate()) throw new Error('The Dart could not be written yet. Settle what the Properties panel asks, then run again.');
      return builderRequest<TestRun>({ action: 'runTests', projectPath, files });
    },
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });
  const stop = useMutation({ mutationFn: () => builderRequest<TestRun>({ action: 'cancelTests', projectPath }), onSuccess: (data) => queryClient.setQueryData(key, data) });
  const tests = document.tests ?? [];
  const files = testFiles(tests);
  const running = run.isPending || status.data?.state === 'running';
  const problem = run.error?.message ?? (status.data?.state === 'failed' ? status.data.message : undefined);
  const add = () => {
    const id = newId();
    let number = tests.length + 1;
    while (tests.some((test) => test.name === `Test ${number}`)) number++;
    onRecord(undefined);
    apply([{ type: 'setTest', test: { id, name: `Test ${number}`, page: document.startPageId, steps: [] } }], () => setOpenId(id));
  };
  return (
    <section aria-label="App tests" className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={add}><Plus className="size-3" />New test</Button>
        {running
          ? <Button type="button" size="xs" variant="outline" disabled={run.isPending || stop.isPending} onClick={() => stop.mutate()}><Square className="size-3" />Stop</Button>
          : <Button type="button" size="xs" variant="outline" disabled={busy || !tests.length} onClick={() => run.mutate([...files.values()])}><Play className="size-3" />Run all</Button>}
      </div>
      {problem && <p role="alert" className="whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]">{problem}</p>}
      {status.data?.state === 'failed' && status.data.logs.length > 0 && <pre className="max-h-40 overflow-auto rounded-md border border-border p-2 text-[11px]">{status.data.logs.join('\n')}</pre>}
      {!tests.length && <p className="text-muted-foreground">Record what a person does in the app and what should show then. Tests run in Flutter&apos;s test runner with fixed server answers, so they need no device and no network.</p>}
      <ul className="space-y-1">
        {tests.map((test) => {
          const file = files.get(test.id)!;
          const result = status.data?.results[file];
          const active = running && (run.isPending ? run.variables : status.data?.files)?.includes(file);
          return (
            <li key={test.id} data-app-test={test.name} className="rounded-md border border-border">
              <div className="flex items-center gap-1 p-1">
                {active ? <LoaderCircle aria-label="Running" className="size-3.5 shrink-0 animate-spin" /> : result ? (result.passed ? <CircleCheck aria-label="Passed" className="size-3.5 shrink-0 text-emerald-500" /> : <CircleX aria-label="Failed" className="size-3.5 shrink-0 text-destructive" />) : <span className="size-3.5 shrink-0" />}
                <button type="button" aria-expanded={openId === test.id} className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left font-medium hover:bg-muted" onClick={() => { setOpenId(openId === test.id ? undefined : test.id); onRecord(undefined); }}>{test.name}</button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Run ${test.name}`} title="Run this test" disabled={busy || running} onClick={() => run.mutate([file])}><Play className="size-3" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete ${test.name}`} disabled={busy} onClick={() => { onRecord(undefined); apply([{ type: 'removeTest', id: test.id }]); }}><Trash2 className="size-3" /></Button>
              </div>
              {!active && result && !result.passed && <p role="status" className="whitespace-pre-wrap border-t border-border px-2 py-1.5 text-destructive [overflow-wrap:anywhere]">{result.message}</p>}
              {openId === test.id && <TestEditor key={`${test.id}:${document.revision}`} document={document} test={test} busy={busy} recording={recording?.test === test.id ? recording : undefined} onRecord={onRecord} onChange={(next) => apply([{ type: 'setTest', test: next }])} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TestEditor({ document, test, busy, recording, onRecord, onChange }: { document: BuilderDocument; test: AppTest; busy: boolean; recording?: Recording; onRecord: (recording?: Recording) => void; onChange: (test: AppTest) => void }) {
  const calls = answerableCalls(document);
  const answers = test.answers ?? [];
  const setSteps = (steps: TestStep[]) => onChange({ ...test, steps });
  const setStep = (index: number, step: TestStep) => setSteps(test.steps.map((entry, at) => (at === index ? step : entry)));
  const setAnswers = (next: typeof answers) => onChange({ id: test.id, name: test.name, page: test.page, steps: test.steps, ...(next.length && { answers: next }) });
  const setAnswer = (index: number, change: Partial<(typeof answers)[number]>) => setAnswers(answers.map((entry, at) => (at === index ? { ...entry, ...change } : entry)));
  const move = (index: number, to: number) => { const steps = [...test.steps]; steps.splice(to, 0, ...steps.splice(index, 1)); setSteps(steps); };
  return (
    <div className="space-y-3 border-t border-border p-2">
      <label className="grid gap-1">Name<input aria-label="Test name" className={inputStyle} defaultValue={test.name} maxLength={80} disabled={busy} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== test.name) onChange({ ...test, name }); }} /></label>
      <label className="grid gap-1">Start page<Select aria-label="Start page" value={test.page} disabled={busy} onChange={(event) => onChange({ ...test, page: event.target.value })}>
        {!document.pages.some((page) => page.id === test.page) && <option value={test.page}>A page that is gone</option>}
        {document.pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
      </Select></label>
      <div className="space-y-1">
        <p className="font-medium">Steps</p>
        <div role="group" aria-label="Record steps" className="flex flex-wrap gap-1">
          <Button type="button" size="xs" variant={recording && !recording.check ? 'default' : 'outline'} aria-pressed={Boolean(recording && !recording.check)} onClick={() => onRecord(recording && !recording.check ? undefined : { test: test.id, check: false })}>Record use</Button>
          <Button type="button" size="xs" variant={recording?.check ? 'default' : 'outline'} aria-pressed={Boolean(recording?.check)} onClick={() => onRecord(recording?.check ? undefined : { test: test.id, check: true })}>Record checks</Button>
        </div>
        {recording && <p role="status" className="text-primary">{recording.check ? 'Click what should show on the canvas.' : 'Click buttons and fields on the canvas as a person would.'}</p>}
        <ol className="space-y-1">
          {test.steps.map((step, index) => (
            <li key={index} className="space-y-1 rounded border border-border/70 p-1.5">
              <div className="flex items-start gap-1">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{index + 1}. {describeStep(document, step)}</span>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move step ${index + 1} up`} disabled={busy || !index} onClick={() => move(index, index - 1)}><ArrowUp className="size-3" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move step ${index + 1} down`} disabled={busy || index === test.steps.length - 1} onClick={() => move(index, index + 1)}><ArrowDown className="size-3" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete step ${index + 1}`} disabled={busy} onClick={() => setSteps(test.steps.filter((_, at) => at !== index))}><Trash2 className="size-3" /></Button>
              </div>
              {'text' in step && <input aria-label={`Text of step ${index + 1}`} className={inputStyle} placeholder={step.type === 'enterText' ? 'Text to enter' : 'Text to look for'} defaultValue={step.text} maxLength={2000} disabled={busy}
                onBlur={(event) => { const text = event.target.value; if (text !== step.text && (text || step.type === 'enterText')) setStep(index, { ...step, text }); }} />}
              {'shown' in step && <label className="flex items-center gap-1.5"><input type="checkbox" checked={step.shown} disabled={busy} onChange={(event) => setStep(index, { ...step, shown: event.target.checked })} />Shows on the page</label>}
              {step.type === 'wait' && <label className="flex items-center gap-1.5">Milliseconds<input type="number" min={1} max={60000} className={inputStyle} defaultValue={step.milliseconds} disabled={busy} onBlur={(event) => { const milliseconds = Number(event.target.value); if (Number.isInteger(milliseconds) && milliseconds > 0 && milliseconds <= 60000 && milliseconds !== step.milliseconds) setStep(index, { ...step, milliseconds }); }} /></label>}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setSteps([...test.steps, { type: 'seeText', text: 'Text', shown: true }])}><Plus className="size-3" />{stepLabels.seeText}</Button>
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setSteps([...test.steps, { type: 'wait', milliseconds: 1000 }])}><Plus className="size-3" />{stepLabels.wait}</Button>
        </div>
      </div>
      {calls.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">Server answers</p>
          <p className="text-muted-foreground">No request leaves this computer in a test. A request without an answer fails it.</p>
          {answers.map((answer, index) => (
            <div key={index} className="space-y-1 rounded border border-border/70 p-1.5">
              <Select aria-label={`Call of answer ${index + 1}`} value={answer.call} disabled={busy} onChange={(event) => setAnswer(index, { call: event.target.value })}>
                {!calls.some((call) => call.id === answer.call) && <option value={answer.call}>A call that is gone</option>}
                {calls.map((call) => <option key={call.id} value={call.id}>{call.name}</option>)}
              </Select>
              <label className="flex items-center gap-1.5"><span className="shrink-0" title="HTTP status, or 0 for no connection">Status, 0 for offline</span>
                <input aria-label={`Status of answer ${index + 1}`} className={inputStyle} inputMode="numeric" defaultValue={answer.status} disabled={busy}
                  onBlur={(event) => { const status = Number(event.target.value); if (Number.isInteger(status) && status !== answer.status) setAnswer(index, { status }); }} />
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete answer ${index + 1}`} disabled={busy} onClick={() => setAnswers(answers.filter((_, at) => at !== index))}><Trash2 className="size-3" /></Button>
              </label>
              <textarea aria-label={`Body of answer ${index + 1}`} className={`${inputStyle} min-h-16 py-1 font-mono`} placeholder='{"title": "Two lamps"}' defaultValue={answer.body} maxLength={65536} disabled={busy} spellCheck={false}
                onBlur={(event) => { const body = event.target.value; if (body !== answer.body) setAnswer(index, { body }); }} />
            </div>
          ))}
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setAnswers([...answers, { call: calls[0].id, status: 200, body: '{}' }])}><Plus className="size-3" />Answer</Button>
        </div>
      )}
    </div>
  );
}
