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
