'use client';

// The app's languages (Project settings) and the translations of one widget's texts (inspector).
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { languageNames, MAX_LANGUAGES } from '@/lib/flutter-builder/localization';
import type { BuilderDocument, BuilderOperation } from '@/lib/flutter-builder/model';
import { Select } from './Select';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';

export function LanguagesPanel({ document, busy, shown, onShow, apply }: {
  document: BuilderDocument; busy: boolean; shown?: string; onShow: (language: string) => void; apply: (operations: BuilderOperation[]) => void;
}) {
  const languages = document.languages ?? ['en'];
  const set = (next: string[]) => apply([{ type: 'setLanguages', languages: next.length > 1 ? next : null }]);
  return (
    <section aria-label="Languages" className="space-y-1.5">
      <p className="font-medium text-foreground">Languages</p>
      <p>Texts are written in the first language. Give them translations in the inspector; the app follows the device&apos;s language until a Set app language action chooses one.</p>
      <ul className="space-y-1">
        {languages.map((code, index) => (
          <li key={code} className="flex h-8 items-center justify-between gap-2 rounded-md border border-border px-2 text-[13px] text-foreground">
            <span className="truncate">{languageNames[code]}{index === 0 ? ' (written in)' : ''}</span>
            {index > 0 && <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${languageNames[code]}`} disabled={busy} onClick={() => set(languages.filter((entry) => entry !== code))}><X className="size-3.5" /></Button>}
          </li>
        ))}
      </ul>
      <label className="grid gap-1">Add a language
        <Select aria-label="Add a language" className={inputStyle} value="" disabled={busy || languages.length >= MAX_LANGUAGES} onChange={(event) => { if (event.target.value) set([...languages, event.target.value]); }}>
          <option value="">Choose…</option>
          {Object.entries(languageNames).filter(([code]) => !languages.includes(code)).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </Select>
      </label>
      <label className="grid gap-1">{languages.length > 1 ? 'Show on the canvas' : 'Texts are written in'}
        <Select aria-label={languages.length > 1 ? 'Canvas language' : 'Written language'} className={inputStyle} value={languages.length > 1 && shown && languages.includes(shown) ? shown : languages[0]} disabled={languages.length < 2} onChange={(event) => onShow(event.target.value)}>
          {languages.map((code) => <option key={code} value={code}>{languageNames[code]}</option>)}
        </Select>
      </label>
    </section>
  );
}
