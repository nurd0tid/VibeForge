// A line diff of generated Dart for the review before writing: hunks of changed lines with a few lines around them.

export type DiffLine = { type: 'same' | 'add' | 'remove'; text: string; before?: number; after?: number };
export type FileDiff = { added: number; removed: number; hunks: DiffLine[][] };

/** Above this many line pairs the changed middle is shown as replaced, so a huge file never blocks the editor. */
const MAX_PAIRS = 4_000_000;
const linesOf = (text: string | null) => (text ? text.replace(/\n$/, '').split('\n') : []);

export function diffFile(before: string | null, after: string | null, context = 3): FileDiff {
  const a = linesOf(before), b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const lines: DiffLine[] = [];
  const same = (i: number, j: number) => lines.push({ type: 'same', text: a[i], before: i + 1, after: j + 1 });
  const remove = (i: number) => lines.push({ type: 'remove', text: a[i], before: i + 1 });
  const add = (j: number) => lines.push({ type: 'add', text: b[j], after: j + 1 });
  for (let i = 0; i < start; i++) same(i, i);
  const rows = endA - start, columns = endB - start;
  if (rows * columns > MAX_PAIRS) {
    for (let i = start; i < endA; i++) remove(i);
    for (let j = start; j < endB; j++) add(j);
  } else {
    // Longest common subsequence lengths from each pair of positions to the end.
    const width = columns + 1;
    const common = new Uint32Array((rows + 1) * width);
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = columns - 1; j >= 0; j--) {
        common[i * width + j] = a[start + i] === b[start + j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < rows || j < columns) {
      if (i < rows && j < columns && a[start + i] === b[start + j]) { same(start + i, start + j); i++; j++; }
      else if (i < rows && (j >= columns || common[(i + 1) * width + j] >= common[i * width + j + 1])) { remove(start + i); i++; }
      else { add(start + j); j++; }
    }
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) same(i, j);

  const hunks: DiffLine[][] = [];
  let until = 0;
  lines.forEach((line, index) => {
    if (line.type === 'same') return;
    const from = Math.max(index - context, 0);
    // Changes closer than their context share one hunk.
    if (!hunks.length || from > until) hunks.push([]);
    const hunk = hunks[hunks.length - 1];
    hunk.push(...lines.slice(Math.max(from, until), index + context + 1));
    until = Math.min(lines.length, index + context + 1);
  });
  return { added: lines.filter((line) => line.type === 'add').length, removed: lines.filter((line) => line.type === 'remove').length, hunks };
}
