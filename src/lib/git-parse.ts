export interface GitChange {
  status: string;
  file: string;
  originalFile?: string;
}

export interface GitCommit {
  hash: string;
  parents: string[];
  subject: string;
  author?: string;
  date?: string;
  refs?: string;
}

export type GitGraphRow = { lanes: string; commit?: GitCommit };

export function parsePorcelain(stdout: string): GitChange[] {
  if (stdout.includes('\0')) {
    const entries = stdout.split('\0').filter(Boolean);
    const changes: GitChange[] = [];
    for (let index = 0; index < entries.length; index++) {
      const status = entries[index].slice(0, 2);
      const file = entries[index].slice(3);
      const originalFile = /[RC]/.test(status) ? entries[++index] : undefined;
      changes.push({ status, file, originalFile });
    }
    return changes;
  }
  return stdout.split('\n').filter(Boolean).map((line) => ({
    status: line.slice(0, 2),
    file: line.slice(3),
  }));
}

/**
 * Status paths are relative to the repository top; a project that is a sub-folder of the repository (`prefix` from
 * `git rev-parse --show-prefix`, e.g. "apps/web/") sees its own files relative to itself. Entries outside the project
 * are dropped; a rename from outside the project keeps no original path.
 */
export function withinPrefix(changes: GitChange[], prefix: string): GitChange[] {
  if (!prefix) return changes;
  const inside = (file: string) => file.startsWith(prefix) ? file.slice(prefix.length) : undefined;
  return changes.flatMap((change) => {
    const file = inside(change.file);
    if (file === undefined || !file) return [];
    const originalFile = change.originalFile ? inside(change.originalFile) : undefined;
    return [{ ...change, file, ...(originalFile ? { originalFile } : { originalFile: undefined }) }];
  });
}

export function parseAheadBehind(stdout: string) {
  const [ahead, behind] = stdout.trim().split(/\s+/);
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 };
}

export function parseCommitLog(stdout: string): GitCommit[] {
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [hash = '', parents = '', subject = ''] = line.split('\t');
    return { hash, parents: parents ? parents.split(' ').filter(Boolean) : [], subject };
  });
}

export function parseGitGraph(stdout: string): GitGraphRow[] {
  return stdout.split('\n').filter((line) => line.trim()).map((line) => {
    const marker = line.indexOf('\x1f');
    if (marker < 0) return { lanes: line };
    const data = line.slice(marker + 1).split('\x1f');
    const [commit] = parseCommitLog(data[0]);
    if (commit && data.length > 1) {
      [commit.refs, commit.author, commit.date, commit.subject] = data.slice(1);
    }
    return { lanes: line.slice(0, marker), commit };
  });
}

export type FileHistoryEntry = {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  authorMail: string;
  /** Seconds since the epoch. */
  authorTime: number;
  subject: string;
  /** Path of the file in this commit, relative to the repository root. */
  path: string;
  /** Path before this commit when it renamed or copied the file. */
  previousPath?: string;
  /** Name-status letter: A, M, D, R, C, T. */
  change: string;
};

/** FILE_LOG_FORMAT records with --name-status, as `git log --follow` prints them for one file. */
export const FILE_LOG_FORMAT = '%x1e%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s';

export function parseFileLog(stdout: string): FileHistoryEntry[] {
  const entries: FileHistoryEntry[] = [];
  for (const record of stdout.split('\x1e')) {
    if (!record.trim()) continue;
    const [header, ...rest] = record.split('\n');
    const [hash = '', shortHash = '', parents = '', author = '', authorMail = '', time = '', ...subject] = header.split('\x1f');
    if (!/^[0-9a-f]{7,64}$/.test(hash)) continue;
    const status = rest.map((line) => line.trim()).find(Boolean) ?? '';
    const fields = status.split('\t');
    const change = (fields[0] ?? '').charAt(0);
    const renamed = (change === 'R' || change === 'C') && fields.length >= 3;
    entries.push({
      hash, shortHash, parents: parents.split(' ').filter(Boolean), author, authorMail, authorTime: Number(time) || 0,
      subject: subject.join('\x1f'), path: renamed ? fields[2] : fields[1] ?? '', previousPath: renamed ? fields[1] : undefined, change: change || 'M',
    });
  }
  return entries;
}

/** Porcelain status codes that mean an unresolved merge conflict. */
export const CONFLICT_STATUSES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
