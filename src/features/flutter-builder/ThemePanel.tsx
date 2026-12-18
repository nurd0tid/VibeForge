'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText, Plus, Trash2, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { defaultSeedColor, fontFamilyPattern, MAX_THEME_COLORS, themeColorNamePattern, themeModes, type ThemeColor, type AppTheme, type BuilderDocument, type BuilderOperation, type ProjectFont, type ThemeMode } from '@/lib/flutter-builder/model';
import { builderRequest } from './client';
import { Select } from './Select';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const modeLabels: Record<ThemeMode, string> = { light: 'Light', dark: 'Dark', system: 'Follow the device' };
const weightLabels: Record<number, string> = { 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi bold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' };

/** A color swatch and its #RRGGBB(AA) value; the value is committed on Enter or when the field loses focus. */
function ColorValue({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <span className="flex items-center gap-1">
      <input type="color" aria-label={`${label} swatch`} className="size-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" value={value.slice(0, 7).toLowerCase()}
        onChange={(event) => onChange(event.target.value.toUpperCase() + value.slice(7))} />
      <input key={value} aria-label={label} spellCheck={false} maxLength={9} defaultValue={value} className={`${inputStyle} h-7 w-[5.5rem] px-1.5 font-mono text-[11px]`}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => {
          const raw = event.currentTarget.value.trim().toUpperCase();
          const hex = raw.startsWith('#') ? raw : `#${raw}`;
          if (hex === value) return;
          if (/^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/.test(hex)) onChange(hex);
          else event.currentTarget.value = value;
        }} />
    </span>
  );
}

/**
 * The theme's named colors, each with a light and a dark value. Widget colors set to a theme color follow the app's
 * theme mode; a color still in use cannot be removed.
 */
function ThemeColors({ colors, onChange }: { colors: ThemeColor[]; onChange: (colors: ThemeColor[]) => void }) {
  const [name, setName] = useState('');
  const [light, setLight] = useState('#FFFFFF');
  const [dark, setDark] = useState('#121212');
  const trimmed = name.trim();
  const problem = !trimmed ? '' : !themeColorNamePattern.test(trimmed) ? 'A name starts with a lowercase letter and uses letters and digits, such as primaryText.'
    : colors.some((entry) => entry.name === trimmed) ? `${trimmed} is already a theme color.` : colors.length >= MAX_THEME_COLORS ? `A theme has at most ${MAX_THEME_COLORS} colors.` : '';
  const change = (index: number, patch: Partial<ThemeColor>) => onChange(colors.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)));
  return (
    <section aria-label="Theme colors" className="space-y-1.5 border-t border-border pt-3">
      <h3 className="text-xs font-semibold">Theme colors</h3>
      <p className="text-[11px] text-muted-foreground">Named colors with a light and a dark value. Choose one in any color field, and the widget follows the theme mode.</p>
      {colors.length > 0 && (
        <ul className="space-y-1">
          {colors.map((entry, index) => (
            <li key={entry.name} data-theme-color={entry.name} className="space-y-1 rounded-md border border-border/70 p-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-foreground">{entry.name}</span>
                <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove theme color ${entry.name}`} onClick={() => onChange(colors.filter((_, at) => at !== index))}><Trash2 /></Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
                <span className="flex items-center gap-1">Light <ColorValue label={`${entry.name} light`} value={entry.light} onChange={(value) => change(index, { light: value })} /></span>
                <span className="flex items-center gap-1">Dark <ColorValue label={`${entry.name} dark`} value={entry.dark} onChange={(value) => change(index, { dark: value })} /></span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="space-y-1.5 rounded-md bg-muted/30 p-2" onSubmit={(event) => {
        event.preventDefault();
        if (!trimmed || problem) return;
        onChange([...colors, { name: trimmed, light, dark }]);
        setName('');
      }}>
        <input aria-label="New theme color name" value={name} maxLength={40} placeholder="primaryText" className={inputStyle} onChange={(event) => setName(event.target.value)} />
        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">Light <ColorValue label="New theme color light" value={light} onChange={setLight} /></span>
          <span className="flex items-center gap-1">Dark <ColorValue label="New theme color dark" value={dark} onChange={setDark} /></span>
        </div>
        {problem && <p className="text-[11px] text-destructive">{problem}</p>}
        <Button type="submit" size="sm" variant="outline" className="w-full" disabled={!trimmed || Boolean(problem)}><Plus />Add theme color</Button>
      </form>
    </section>
  );
}

/** Base64 of a file's bytes, for the desktop bridge. */
export async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/**
 * The project fonts loaded into the editor window as FontFaces, so the canvas draws text with the app's own font files.
 * Fonts are read from the project once per file list; faces are removed again when the list changes.
 */
export function useProjectFonts(projectPath: string, theme: AppTheme | undefined) {
  const files = (theme?.fonts ?? []).flatMap((font) => font.files.map((file) => ({ family: font.family, ...file })));
  const signature = JSON.stringify(files);
  useEffect(() => {
    const entries = JSON.parse(signature) as { family: string; asset: string; weight: number; italic?: true }[];
    if (!entries.length || typeof FontFace === 'undefined') return;
    let cancelled = false;
    const faces: FontFace[] = [];
    void Promise.all(entries.map(async (entry) => {
      const font = await builderRequest<{ data: string }>({ action: 'readAsset', projectPath, path: entry.asset }).catch(() => undefined);
      if (!font || cancelled) return;
      const bytes = Uint8Array.from(atob(font.data), (char) => char.charCodeAt(0));
      const face = new FontFace(entry.family, bytes, { weight: String(entry.weight), style: entry.italic ? 'italic' : 'normal' });
      await face.load().catch(() => undefined);
      if (cancelled || face.status !== 'loaded') return;
      document.fonts.add(face);
      faces.push(face);
    }));
    return () => { cancelled = true; for (const face of faces) document.fonts.delete(face); };
  }, [projectPath, signature]);
}

/**
 * App theme: the seed color of the Material color scheme, light, dark or device theme mode, the app font, and the font
 * files bundled with the project (copied into fonts/ and declared in pubspec.yaml with their licence).
 */
export function ThemePanel({ projectPath, document, busy, apply }: {
  projectPath: string; document: BuilderDocument; busy: boolean; apply: (operations: BuilderOperation[], after?: () => void) => void;
}) {
  const theme = document.theme ?? {};
  const set = (change: Partial<AppTheme>) => {
    const next: AppTheme = { ...theme, ...change };
    for (const key of Object.keys(next) as (keyof AppTheme)[]) if (next[key] === undefined || next[key] === '') delete next[key];
    apply([{ type: 'setTheme', theme: Object.keys(next).length ? next : null }]);
  };
  const [family, setFamily] = useState('');
  const [weight, setWeight] = useState(400);
  const [italic, setItalic] = useState(false);
  const [fontFile, setFontFile] = useState<File | null>(null);
  const [licenseFile, setLicenseFile] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<{ error?: boolean; text: string } | null>(null);
  const fontInput = useRef<HTMLInputElement>(null);
  const licenseInput = useRef<HTMLInputElement>(null);
  const fonts = theme.fonts ?? [];
  const familyValid = fontFamilyPattern.test(family.trim());
  const existing = fonts.find((font) => font.family.toLowerCase() === family.trim().toLowerCase());
  const taken = existing?.files.some((file) => file.weight === weight && Boolean(file.italic) === italic);

  const addFont = async () => {
    if (!fontFile || !familyValid || taken) return;
    setAdding(true);
    setMessage(null);
    try {
      const name = existing?.family ?? family.trim();
      const license = licenseFile ? await licenseFile.text() : undefined;
      const stored = await builderRequest<{ path: string; license?: string; declared: boolean }>({ action: 'putFont', projectPath, family: name, weight, italic, data: await fileBase64(fontFile), license });
      const updated: ProjectFont = existing
        ? { ...existing, files: [...existing.files, { asset: stored.path, weight, ...(italic && { italic: true as const }) }].sort((a, b) => a.weight - b.weight || Number(Boolean(a.italic)) - Number(Boolean(b.italic))), ...(stored.license && { license: stored.license }) }
        : { family: name, files: [{ asset: stored.path, weight, ...(italic && { italic: true as const }) }], ...(stored.license && { license: stored.license }) };
      const nextFonts = existing ? fonts.map((font) => (font === existing ? updated : font)) : [...fonts, updated];
      set({ fonts: nextFonts });
      setMessage({ text: `${name} ${weightLabels[weight]}${italic ? ' italic' : ''} is in ${stored.path}${stored.declared ? ' and declared in pubspec.yaml' : ''}.` });
      setFontFile(null);
      if (fontInput.current) fontInput.current.value = '';
    } catch (problem) {
      setMessage({ error: true, text: problem instanceof Error ? problem.message : 'The font could not be added.' });
    } finally {
      setAdding(false);
    }
  };

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 p-3" aria-label="App theme">
      <legend className="sr-only">App theme</legend>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">Theme</h3>
        {document.theme && <Button type="button" size="xs" variant="ghost" onClick={() => apply([{ type: 'setTheme', theme: null }])}>Reset</Button>}
      </div>
      <label className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">Seed color
        <span className="flex items-center gap-1.5">
          <input type="color" aria-label="Theme seed color" className="size-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" value={(theme.seedColor ?? defaultSeedColor).toLowerCase()}
            onChange={(event) => set({ seedColor: event.target.value.toUpperCase() })} />
          <input key={theme.seedColor ?? ''} aria-label="Theme seed color hex" spellCheck={false} maxLength={7} placeholder="Indigo" defaultValue={theme.seedColor ?? ''} className={`${inputStyle} w-24 font-mono text-xs`}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const value = event.currentTarget.value.trim().toUpperCase();
              if (value === (theme.seedColor ?? '')) return;
              if (value && !/^#[0-9A-F]{6}$/.test(value)) { setMessage({ error: true, text: 'A seed color is #RRGGBB.' }); event.currentTarget.value = theme.seedColor ?? ''; return; }
              set({ seedColor: value || undefined });
            }} />
        </span>
      </label>
      <label className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">Theme mode
        <Select aria-label="Theme mode" className={`${inputStyle} w-40`} value={theme.mode ?? 'system'} onChange={(event) => set({ mode: event.target.value as ThemeMode })}>
          {themeModes.map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
        </Select>
      </label>
      <label className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">App font
        <Select aria-label="App font" className={`${inputStyle} w-40`} value={theme.fontFamily ?? ''} onChange={(event) => set({ fontFamily: event.target.value || undefined })}>
          <option value="">Platform default (Roboto)</option>
          {fonts.map((font) => <option key={font.family} value={font.family}>{font.family}</option>)}
          {theme.fontFamily && !fonts.some((font) => font.family === theme.fontFamily) && <option value={theme.fontFamily}>{theme.fontFamily} (not bundled)</option>}
        </Select>
      </label>
      <p className="text-[11px] text-muted-foreground">Fixed colors stay the same in dark mode; theme colors and widgets without a color follow the theme mode.</p>

      <ThemeColors colors={theme.colors ?? []} onChange={(colors) => set({ colors: colors.length ? colors : undefined })} />

      <section aria-label="Project fonts" className="space-y-1.5 border-t border-border pt-3">
        <h3 className="text-xs font-semibold">Project fonts</h3>
        {fonts.length === 0 && <p className="text-[11px] text-muted-foreground">No fonts yet. Add a .ttf or .otf file you have the right to redistribute, such as an SIL Open Font License font, with its licence.</p>}
        <ul className="space-y-1">
          {fonts.map((font) => (
            <li key={font.family} className="rounded-md border border-border/70 p-2 text-[11px]" data-project-font={font.family}>
              <div className="flex items-center gap-1.5 font-medium text-foreground"><Type className="size-3" aria-hidden /><span style={{ fontFamily: `"${font.family}"` }}>{font.family}</span></div>
              <p className="text-muted-foreground">{font.files.map((file) => `${file.weight}${file.italic ? ' italic' : ''}`).join(', ')}</p>
              <p className="flex items-center gap-1 text-muted-foreground"><FileText className="size-3" aria-hidden />{font.license ?? 'No licence file added'}</p>
            </li>
          ))}
        </ul>
        <div className="space-y-1.5 rounded-md bg-muted/30 p-2">
          <label className="block text-[11px] text-muted-foreground">Family
            <input aria-label="New font family" list="builder-font-families" value={family} maxLength={64} placeholder="Work Sans" className={inputStyle} onChange={(event) => setFamily(event.target.value)} />
            <datalist id="builder-font-families">{fonts.map((font) => <option key={font.family} value={font.family} />)}</datalist>
          </label>
          <div className="flex items-center gap-2">
            <Select aria-label="New font weight" className={inputStyle} value={weight} onChange={(event) => setWeight(Number(event.target.value))}>
              {Object.entries(weightLabels).map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
            </Select>
            <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"><input type="checkbox" aria-label="New font italic" checked={italic} onChange={(event) => setItalic(event.target.checked)} />Italic</label>
          </div>
          <input ref={fontInput} type="file" accept=".ttf,.otf,font/ttf,font/otf" hidden aria-label="Font file" onChange={(event) => setFontFile(event.target.files?.[0] ?? null)} />
          <input ref={licenseInput} type="file" accept=".txt,text/plain" hidden aria-label="Licence file" onChange={(event) => setLicenseFile(event.target.files?.[0] ?? null)} />
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="xs" variant="outline" onClick={() => fontInput.current?.click()}>{fontFile ? fontFile.name : 'Choose font file…'}</Button>
            <Button type="button" size="xs" variant="outline" onClick={() => licenseInput.current?.click()}>{licenseFile ? licenseFile.name : 'Choose licence…'}</Button>
          </div>
          {taken && <p className="text-[11px] text-destructive">{existing!.family} already has weight {weight}{italic ? ' italic' : ''}.</p>}
          <Button type="button" size="sm" className="w-full" disabled={adding || !fontFile || !familyValid || taken} onClick={() => void addFont()}><Plus />Add font</Button>
        </div>
      </section>
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-[11px] ${message.error ? 'text-destructive' : 'text-muted-foreground'}`}>{message.text}</p>}
    </fieldset>
  );
}
