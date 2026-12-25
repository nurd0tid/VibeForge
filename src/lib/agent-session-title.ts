/** Produce a short, human-readable label for a conversation without echoing the whole prompt. */
export function deriveSessionTitle(prompt: string): string {
  const compact = prompt
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[#*_`>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) return 'New Agent';
  const first = compact.split(/[.!?\n]/, 1)[0] ?? compact;
  const withoutFiller = first.replace(/^(please|could you|can you|i want you to|tolong|mohon|bantu saya|saya ingin|buatkan|buat|bikin|create|build|make|design)\s+/i, '').trim();
  const words = (withoutFiller || first).split(' ').filter(Boolean).slice(0, 8);
  const title = words.join(' ').replace(/[,:;|]+$/g, '').trim();
  return title ? `${title.slice(0, 56).trimEnd()}${title.length > 56 ? '…' : ''}` : 'New Agent';
}
