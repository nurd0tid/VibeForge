export type WorkspaceProblem = { file: string; line: number; column: number; severity: 'error' | 'warning' | 'info'; source: string; message: string };

function withinWorkspace(path: string, project: string) {
  const root = project.replaceAll('\\', '/').replace(/\/$/, '');
  const file = path.replaceAll('\\', '/').replace(/^\.\//, '');
  if (file.split('/').includes('..')) return undefined;
  if (file.startsWith(`${root}/`)) return path;
  if (file.startsWith('/') || /^[A-Z]:/i.test(file) || file.includes('://')) return undefined;
  return `${project.replace(/[\\/]$/, '')}/${file}`;
}

export function parseWorkspaceProblem(text: string, project: string): WorkspaceProblem | undefined {
  const dart = text.match(/^(ERROR|WARNING|INFO)\|[^|]+\|[^|]+\|((?:\\\||[^|])+)\|(\d+)\|(\d+)\|\d+\|(.*)$/);
  const ts = text.match(/^(.+)\((\d+),(\d+)\): (error|warning) (TS\d+): (.+)$/);
  const flutter = text.match(/^\s*(error|warning|info)\s+•\s+(.+?)\s+•\s+(.+):(\d+):(\d+)\s+•\s+(.+)$/i);
  if (!dart && !ts && !flutter) return undefined;
  const match = dart ? [dart[2], dart[3], dart[4], dart[1], 'Dart', dart[5]]
    : ts ? [ts[1], ts[2], ts[3], ts[4], ts[5], ts[6]]
      : [flutter![3], flutter![4], flutter![5], flutter![1], flutter![6], flutter![2]];
  const [path, line, column, level, source, message] = match;
  const file = withinWorkspace(path.replaceAll('\\|', '|'), project);
  if (!file) return undefined;
  return { file, line: Number(line), column: Number(column), severity: level.toLowerCase() as WorkspaceProblem['severity'], source, message: message.replaceAll('\\|', '|') };
}
