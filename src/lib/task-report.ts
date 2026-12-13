const STARTS = ['I checked', 'Checked the', 'Checked all', 'Nothing was changed', 'The agent finished'];

export function finishedReport(raw: string) {
  let text = raw.replace(/\s+/g, ' ').trim();
  let start = -1;
  for (const marker of STARTS) {
    const at = text.indexOf(marker);
    if (at >= 0 && (start < 0 || at < start)) start = at;
  }
  if (start > 0) text = text.slice(start);
  text = text.replace(/^Work:\s*/, '').replace(/^Looked at [^.]+\.\s*/, '');
  return text.split(/\s+-\s+/).map((part) => part.replace(/^[-•]\s*/, '').trim()).filter(Boolean);
}
