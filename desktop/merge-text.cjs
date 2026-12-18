// Three-way line merge for generated files a person has edited: `base` is what was generated last, `mine` the edited
// file and `next` what would be generated now. Changes in different places merge; overlapping ones stay a choice.

/** Above this many line pairs the changed middle counts as one change, so a huge file never blocks the app. */
const maxPairs = 4_000_000;
const importLine = /^\s*(?:import\s+(['"]).+\1.*;)?\s*$/;

/** For every line of `a`, the line of `b` it pairs with in a longest common subsequence, or -1. */
function pairs(a, b) {
  const match = new Int32Array(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) { match[start] = start; start++; }
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; match[endA] = endB; }
  const rows = endA - start, columns = endB - start;
  if (!rows || !columns || rows * columns > maxPairs) return match;
  const width = columns + 1;
  const common = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      common[i * width + j] = a[start + i] === b[start + j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < rows && j < columns;) {
    if (a[start + i] === b[start + j]) { match[start + i] = start + j; i++; j++; }
    else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) i++;
    else j++;
  }
  return match;
}

const same = (a, b) => a.length === b.length && a.every((line, index) => line === b[index]);

/**
 * The merge as pieces in file order: `{ lines }` where the result is settled, or `{ base, mine, next }` where both
 * sides changed the same place differently. Import lists merge by line, because their order means nothing.
 */
function mergeText(base, mine, next) {
  const [a, b, c] = [base, mine, next].map((text) => text.split('\n'));
  const toMine = pairs(a, b), toNext = pairs(a, c);
  const pieces = [];
  let edits = 0;
  const settled = (lines) => {
    if (!lines.length) return;
    if (pieces.at(-1)?.lines) pieces.at(-1).lines.push(...lines);
    else pieces.push({ lines: [...lines] });
  };
  let i = 0, j = 0, k = 0;
  while (i < a.length || j < b.length || k < c.length) {
    if (i < a.length && toMine[i] === j && toNext[i] === k) { settled([a[i]]); i++; j++; k++; continue; }
    let to = i;
    while (to < a.length && (toMine[to] < 0 || toNext[to] < 0)) to++;
    const endJ = to < a.length ? toMine[to] : b.length, endK = to < a.length ? toNext[to] : c.length;
    const was = a.slice(i, to), own = b.slice(j, endJ), made = c.slice(k, endK);
    if (!same(own, was)) edits++;
    if (same(own, made) || same(made, was)) settled(own);
    else if (same(own, was)) settled(made);
    else if ([was, own, made].every((lines) => lines.every((line) => importLine.test(line)))) {
      const dropped = new Set(was.filter((line) => line.trim() && !own.includes(line)));
      settled([...own.filter((line) => line.trim() && !was.includes(line) && !made.includes(line)), ...made.filter((line) => !dropped.has(line))]);
    } else pieces.push({ base: was, mine: own, next: made });
    i = to; j = endJ; k = endK;
  }
  return { pieces, conflicts: pieces.filter((piece) => !piece.lines).length, edits };
}

/** The merged text, with each conflict settled in order by `mine`, `next` or `both`. Undefined while a choice is missing. */
function mergedText(merge, choices = []) {
  let index = 0;
  const lines = [];
  for (const piece of merge.pieces) {
    if (piece.lines) { lines.push(...piece.lines); continue; }
    const choice = choices[index++];
    if (choice === 'mine') lines.push(...piece.mine);
    else if (choice === 'next') lines.push(...piece.next);
    else if (choice === 'both') lines.push(...piece.mine, ...piece.next);
    else return undefined;
  }
  return index === choices.length ? lines.join('\n') : undefined;
}

module.exports = { mergeText, mergedText };
