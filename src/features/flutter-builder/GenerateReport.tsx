'use client';

// The result of generating Dart: what was written, and the choices left where files were edited by hand.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { GenerateConflict, GenerateResult, MergeChoice, MergeResolutions } from './client';

const reasons = {
  modified: 'Edited by hand since it was generated', unmanaged: 'A file not created by the Builder already uses this name',
  modifiedStale: 'Edited by hand and no longer part of the app', unmanagedStale: 'Not created by the Builder and not part of the app',
};
const choiceLabels: Record<MergeChoice, string> = { mine: 'Keep my lines', next: "Use the Builder's", both: 'Keep both' };
const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

/** The places of one file that a person and the Builder both changed, each with a choice. */
function MergeChoices({ conflict, choices, onChoose }: { conflict: GenerateConflict; choices: (MergeChoice | undefined)[]; onChoose: (index: number, choice: MergeChoice) => void }) {
  const places = conflict.pieces!.filter((piece) => !piece.lines);
  return (
    <div className="mt-1 space-y-1.5">
      {conflict.broken && <p className="text-destructive">With these choices the file is not valid Dart. Choose differently, or edit the file first.</p>}
      {conflict.pieces!.map((piece, index) => {
        if (piece.lines) return <pre key={index} className="overflow-hidden px-2 text-[11px] leading-4 text-muted-foreground">{piece.lines.slice(-2).join('\n')}</pre>;
        const at = places.indexOf(piece);
        return (
          <fieldset key={index} className="min-w-0 rounded border border-border p-1.5">
            <legend className="px-1 font-medium">Place {at + 1}</legend>
            {(['mine', 'next'] as const).map((side) => (
              <div key={side} className="mb-1 min-w-0">
                <span className="text-[11px] text-muted-foreground">{side === 'mine' ? 'Your file' : 'The Builder now'}</span>
                <pre aria-label={`${side === 'mine' ? 'Your lines' : "The Builder's lines"} at place ${at + 1}`} tabIndex={0} className="max-h-40 overflow-auto rounded bg-muted p-1.5 text-[11px] leading-4">{piece[side].join('\n') || '(removed)'}</pre>
              </div>
            ))}
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {(Object.keys(choiceLabels) as MergeChoice[]).map((choice) => (
                <label key={choice} className="flex items-center gap-1.5">
                  <input type="radio" name={`${conflict.path}:${at}`} aria-label={`${choiceLabels[choice]} at place ${at + 1}`} checked={choices[at] === choice} onChange={() => onChoose(at, choice)} />{choiceLabels[choice]}
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export function GenerateReport({ result, onWrite, onAddDependency, onUndo, busy }: {
  result: GenerateResult; busy: boolean; onUndo: () => void; onWrite: (overwrite: string[], resolutions: MergeResolutions) => void; onAddDependency: (name: string) => void;
}) {
  const [replace, setReplace] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, (MergeChoice | undefined)[]>>({});
  if (!result.conflicts.length && result.missingDependencies?.length) {
    return (
      <div role="alert" className="space-y-2 text-xs">
        <p className="font-medium text-destructive">Nothing was written. The generated code needs packages that pubspec.yaml does not list:</p>
        <ul className="space-y-1">{result.missingDependencies.map((name) => (
          <li key={name} className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{name}</span>
            <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => onAddDependency(name)}>Add {name} to pubspec.yaml</Button>
          </li>
        ))}</ul>
        <p className="text-muted-foreground">This runs flutter pub add with the project&apos;s SDK. pubspec.yaml and pubspec.lock are backed up first and restored if it fails.</p>
      </div>
    );
  }
  if (!result.conflicts.length) {
    return (
      <div role="status" className="space-y-1 text-xs text-muted-foreground">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Wrote {result.written.length}, unchanged {result.unchanged.length}{result.removed.length ? `, removed ${result.removed.length}` : ''} file(s).
          {!result.formatted && ' Dart formatting was skipped because no Flutter SDK was found; choose one in Devices & SDK.'}</span>
          {result.written.length + result.removed.length > 0 && <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onUndo}>Undo generation</Button>}
        </p>
        {Boolean(result.merged?.length) && <p>Merged with your edits: {result.merged!.map((file) => file.path).join(', ')}. The files as you had them are in .vibeforge/backups.</p>}
        {Boolean(result.kept?.length) && <p>Your edits stay in {count(result.kept!.length, 'file')} the app did not change.</p>}
      </div>
    );
  }
  const places = (conflict: GenerateConflict) => conflict.pieces?.filter((piece) => !piece.lines).length ?? 0;
  const settled = (conflict: GenerateConflict) => replace.includes(conflict.path) || (places(conflict) > 0 && Array.from({ length: places(conflict) }, (_, index) => choices[conflict.path]?.[index]).every(Boolean));
  const ready = result.conflicts.filter(settled).length;
  return (
    <div role="alert" className="space-y-2 text-xs">
      <p className="font-medium text-destructive">Nothing was written. {count(result.conflicts.length, 'file')} {result.conflicts.length === 1 ? 'needs' : 'need'} a choice, or an edit would be lost:</p>
      <ul className="space-y-2">{result.conflicts.map((conflict) => (
        <li key={conflict.path} className="min-w-0 rounded border border-border p-2">
          <p className="break-all font-mono">{conflict.path}</p>
          <p className="text-muted-foreground">{places(conflict) ? `Your edits and the app changed the same lines in ${count(places(conflict), 'place')}. Everything else merges by itself.` : `${reasons[conflict.reason]}${conflict.next === null ? '. Replacing deletes it after a backup.' : '.'}`}</p>
          {places(conflict) > 0 && !replace.includes(conflict.path) && (
            <MergeChoices conflict={conflict} choices={choices[conflict.path] ?? []} onChoose={(index, choice) => setChoices((current) => {
              const list = [...(current[conflict.path] ?? [])];
              list[index] = choice;
              return { ...current, [conflict.path]: list };
            })} />
          )}
          {conflict.broken && !places(conflict) && <p className="text-destructive">Merging your edits with the app gives a file that is not valid Dart, so it was not written.</p>}
          {!places(conflict) && (
            <details>
              <summary className="cursor-pointer">Compare</summary>
              <div className="mt-1 grid gap-1">
                <pre className="max-h-48 overflow-auto rounded bg-muted p-2" tabIndex={0} aria-label="Current file">{conflict.current}</pre>
                <pre className="max-h-48 overflow-auto rounded bg-muted p-2" tabIndex={0} aria-label="Generated file">{conflict.next ?? '(file removed)'}</pre>
              </div>
            </details>
          )}
          <label className="mt-1 flex items-center gap-2">
            <input type="checkbox" aria-label={`Replace ${conflict.path}`} checked={replace.includes(conflict.path)}
              onChange={(event) => { const checked = event.currentTarget.checked; setReplace((current) => checked ? [...current, conflict.path] : current.filter((path) => path !== conflict.path)); }} />
            {conflict.next === null ? 'Delete this file' : 'Replace the whole file, dropping my edits'}
          </label>
        </li>
      ))}</ul>
      <Button type="button" size="sm" className="h-auto whitespace-normal py-1.5 text-left" disabled={busy || ready < result.conflicts.length}
        onClick={() => onWrite(replace, Object.fromEntries(result.conflicts.filter((conflict) => conflict.token && !replace.includes(conflict.path)).map((conflict) => [conflict.path, { token: conflict.token!, choices: choices[conflict.path] as MergeChoice[] }])))}>
        Write files (backups go to .vibeforge/backups)
      </Button>
      {ready < result.conflicts.length && <p className="text-muted-foreground">{count(result.conflicts.length - ready, 'file')} left to decide.</p>}
    </div>
  );
}
