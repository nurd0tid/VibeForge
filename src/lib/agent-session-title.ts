/** Turn the intent in the first prompt into a short session label, not a clipped copy of the prompt. */
export function deriveSessionTitle(prompt: string): string {
  const compact = prompt
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[#*_`>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return 'New Agent';
  const first = compact.split(/[.!?\n]/, 1)[0] ?? compact;
  let intent = first.replace(/^(?:(?:please|could you|can you|i want you to|coba|tolong|mohon|bantu saya|saya ingin|bisakah kamu|bisa kamu)\s+)+/i, '').trim();
  let action = '';
  const patterns: [RegExp, string][] = [
    [/^(?:pahami|memahami|understand|study|pelajari)\s+/i, 'Memahami'],
    [/^(?:baca|read)\s+/i, 'Memahami'],
    [/^(?:lihat|cek|tinjau|review|inspect|analy[sz]e|analisis|bandingkan|compare)\s+/i, 'Meninjau'],
    [/^(?:buatkan|buat|bikin|create|build|make|design)\s+/i, 'Membuat'],
    [/^(?:perbaiki|benahi|fix|repair)\s+/i, 'Memperbaiki'],
    [/^(?:kenapa|mengapa|why|how)\s+/i, 'Mencari penyebab'],
  ];
  for (const [pattern, label] of patterns) {
    if (!pattern.test(intent)) continue;
    intent = intent.replace(pattern, '').trim();
    action = label;
    break;
  }
  const stopWords = new Set(['ada', 'apa', 'saja', 'ini', 'itu', 'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'dengan', 'saya', 'kamu', 'sih', 'dong', 'keseluruhan', 'semua', 'seluruh', 'setiap', 'tentang', 'the', 'and', 'this', 'that', 'please']);
  const seen = new Set<string>();
  const words = intent.split(' ').filter((word) => {
    const normalized = word.toLocaleLowerCase();
    const singular = normalized.replace(/s$/, '');
    if (!word || stopWords.has(normalized) || seen.has(singular)) return false;
    seen.add(singular);
    return true;
  }).slice(0, 6);
  const title = [action, ...words].filter(Boolean).join(' ').replace(/[,:;|]+$/g, '').trim();
  const readable = title ? title[0].toLocaleUpperCase() + title.slice(1) : 'New Agent';
  return readable.length > 56 ? `${readable.slice(0, 56).replace(/\s+\S*$/, '').trimEnd()}…` : readable;
}

/** Labels used only as empty-session defaults must not override a title from the first prompt. */
export function isPlaceholderSessionTitle(title?: string): boolean {
  const value = title?.trim() ?? '';
  return !value || /^(?:workspace|new agent|session\s+\d+)$/i.test(value);
}

export function sessionTitleForPrompt(currentTitle: string | undefined, firstPrompt: string, manuallyNamed = false): string {
  if (manuallyNamed && currentTitle?.trim()) return currentTitle.trim();
  if (!isPlaceholderSessionTitle(currentTitle)) return currentTitle!.trim();
  return deriveSessionTitle(firstPrompt);
}
