export interface AgentFileChange {
  path: string;
  before: string | null;
  after: string;
  line?: number;
}

export function collectAgentChanges(changes: AgentFileChange[]) {
  const files = new Map<string, AgentFileChange & { conflicted: boolean }>();
  for (const change of changes) {
    const prior = files.get(change.path);
    files.set(change.path, {
      ...change,
      before: prior ? prior.before : change.before,
      conflicted: Boolean(prior && (prior.conflicted || prior.after !== change.before)),
    });
  }
  return files;
}
