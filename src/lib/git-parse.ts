export interface GitChange {
  status: string;
  file: string;
}

export interface GitCommit {
  hash: string;
  parents: string[];
  subject: string;
}

export function parsePorcelain(stdout: string): GitChange[] {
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
