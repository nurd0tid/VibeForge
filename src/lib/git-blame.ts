// `git blame --porcelain` output, one entry per line of the file. Safe for the browser (no Node imports).

export type BlameLine = {
  /** 1-based line in the blamed text. */
  line: number;
  hash: string;
  shortHash: string;
  author: string;
  authorMail: string;
  /** Seconds since the epoch. */
  authorTime: number;
  summary: string;
  /** The line is not in any commit (working-tree or unsaved change). */
  uncommitted: boolean;
  /** Path of the file in that commit (differs after a rename). */
  filename: string;
};

const UNCOMMITTED = /^0{40}$/;
const HEADER = /^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/;

export function parseBlamePorcelain(stdout: string): BlameLine[] {
  const commits = new Map<string, Omit<BlameLine, 'line' | 'hash' | 'shortHash' | 'uncommitted'>>();
  const result: BlameLine[] = [];
  const rows = stdout.split('\n');
  for (let index = 0; index < rows.length; index++) {
    const header = HEADER.exec(rows[index]);
    if (!header) continue;
    const [, hash, , finalLine] = header;
    const info = commits.get(hash) ?? { author: '', authorMail: '', authorTime: 0, summary: '', filename: '' };
    // Key-value lines follow until the tab-prefixed content line.
    for (index++; index < rows.length && !rows[index].startsWith('\t'); index++) {
      const row = rows[index];
      const space = row.indexOf(' ');
      const key = space < 0 ? row : row.slice(0, space);
      const value = space < 0 ? '' : row.slice(space + 1);
      if (key === 'author') info.author = value;
      else if (key === 'author-mail') info.authorMail = value.replace(/^<|>$/g, '');
      else if (key === 'author-time') info.authorTime = Number(value) || 0;
      else if (key === 'summary') info.summary = value;
      else if (key === 'filename') info.filename = value;
    }
    commits.set(hash, info);
    const uncommitted = UNCOMMITTED.test(hash);
    result.push({
      line: Number(finalLine), hash, shortHash: hash.slice(0, 8), ...info, uncommitted,
      author: uncommitted ? 'You' : info.author,
      summary: uncommitted ? 'Not committed yet' : info.summary,
    });
  }
  return result.sort((a, b) => a.line - b.line);
}

/** "3 days ago" style, for blame annotations and history rows. */
export function relativeTime(seconds: number, now = Date.now()) {
  const delta = Math.max(0, Math.round(now / 1000 - seconds));
  const units: [number, string][] = [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, name] of units) {
    const count = Math.floor(delta / size);
    if (count >= 1) return `${count} ${name}${count === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}
