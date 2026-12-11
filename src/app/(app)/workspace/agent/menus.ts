export const AI_SKILLS = [
  { id: 'planning', label: '@planning', description: 'Generate a task plan' },
  { id: 'create-task', label: '@create-task', description: 'Create tasks in NocoDB from a file or plan' },
  { id: 'schedule', label: '@schedule', description: 'Create schedule records in NocoDB from a file or plan' },
  { id: 'review-code', label: '@review-code', description: 'Review code changes' },
  { id: 'daily-log', label: '@daily-log', description: 'Append a session to the daily log' },
  { id: 'audit', label: '@audit', description: 'Audit the project and list evidence' },
  { id: 'security', label: '@security', description: 'Review auth, secrets, and input checks' },
  { id: 'cicd', label: '@cicd', description: 'Check the build, test, and release path' },
  { id: 'api', label: '@api', description: 'Write an API contract before the code' },
  { id: 'next-action', label: '@next-action', description: 'Name the single next move' },
  { id: 'update-context', label: '@update-context', description: 'Update project context' },
  { id: 'context-engineering', label: '@context-engineering', description: 'Analyze and optimize project context' },
  { id: 'frontend-ui-engineering', label: '@frontend-ui-engineering', description: 'Build UI components and pages' },
  { id: 'structured-file-editing', label: '@structured-file-editing', description: 'Edit files with search & replace' },
  { id: 'diff-viewer', label: '@diff-viewer', description: 'Review code diffs and changes' },
  { id: 'task-play-workflow', label: '@task-play-workflow', description: 'Execute task play workflow' },
  { id: 'nocodb-persistence', label: '@nocodb-persistence', description: 'Manage NocoDB data persistence' },
  { id: 'update-memory-bank', label: '@update-memory-bank', description: 'Update project memory bank (UMB)' },
  { id: 'mcp-tooling', label: '@mcp-tooling', description: 'Use MCP server tools' },
  { id: 'debugging', label: '@debugging', description: 'Debug and fix errors' },
  { id: 'regression-guard', label: '@regression-guard', description: 'Check for regressions before shipping' },
  { id: 'documentation-update', label: '@documentation-update', description: 'Update project documentation' },
  { id: 'definition-of-done', label: '@definition-of-done', description: 'Verify task meets done criteria' },
];





export const COMMAND_ITEMS = [
  { id: 'new', label: '/new', description: 'Start a new chat session' },
  { id: 'sessions', label: '/sessions', description: 'Show saved sessions' },
  { id: 'clear', label: '/clear', description: 'Clear current conversation' },
  { id: 'compact', label: '/compact', description: 'Compress context to save tokens' },
  { id: 'mcp-list', label: '/mcp-list', description: 'Show connected MCP servers' },
  { id: 'init-memory', label: '/init-memory', description: 'Initialize memory bank for current project' },
];
