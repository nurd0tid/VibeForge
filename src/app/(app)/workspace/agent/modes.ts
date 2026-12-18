export const agentModes = {
  agent: { label: 'Agent', glyph: '∞', hint: 'Edits the project and runs commands.', text: 'text-sky-700 dark:text-sky-300', accent: 'border-sky-400/40 bg-sky-400/10', border: 'border-sky-500/70' },
  plan: { label: 'Plan', glyph: '≡', hint: 'Writes a plan before any edits.', text: 'text-amber-700 dark:text-amber-200', accent: 'border-amber-400/40 bg-amber-400/10', border: 'border-amber-400/70' },
  ask: { label: 'Ask', glyph: '?', hint: 'Answers from the project, read only.', text: 'text-emerald-700 dark:text-emerald-300', accent: 'border-emerald-400/40 bg-emerald-400/10', border: 'border-emerald-500/70' },
  debug: { label: 'Debug', glyph: '◎', hint: 'Finds a failure and checks the fix.', text: 'text-rose-700 dark:text-rose-300', accent: 'border-rose-400/40 bg-rose-400/10', border: 'border-rose-400/70' },
} as const;

export type AgentMode = keyof typeof agentModes;
