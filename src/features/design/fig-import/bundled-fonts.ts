/** Loads the OFL-licensed font families bundled for use inside VibeForge. */
export async function loadBundledFigmaFonts(families: string[]): Promise<string[]> {
  const requested = new Set(families);
  const jobs: Promise<unknown>[] = [];
  const loaded: string[] = [];

  if (requested.has('Eudoxus Sans')) {
    jobs.push(import('@fontsource/eudoxus-sans/latin-400.css'), import('@fontsource/eudoxus-sans/latin-500.css'));
    loaded.push('Eudoxus Sans');
  }
  if (requested.has('Lobster')) {
    jobs.push(import('@fontsource/lobster/latin-400.css'));
    loaded.push('Lobster');
  }

  await Promise.all(jobs);
  await Promise.all(loaded.flatMap((family) => [400, 500].map((weight) => document.fonts.load(`${weight} 16px "${family}"`))));
  return loaded;
}
