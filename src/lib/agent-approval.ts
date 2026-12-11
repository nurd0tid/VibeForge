const MUTATING_TOOLS = new Set(['edit_file', 'write_file', 'run_command']);

export function requiresApproval(mode: string, toolName: string) {
  return mode === 'manual' && MUTATING_TOOLS.has(toolName);
}
