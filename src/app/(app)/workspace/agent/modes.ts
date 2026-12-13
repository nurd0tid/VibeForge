export const agentModes = {
  agent: { label: 'Agent', glyph: '∞', hint: 'Makes changes and runs workspace commands.', text: 'text-sky-300', accent: 'border-sky-400/30 bg-sky-400/10' },
  plan: { label: 'Plan', glyph: '≡', hint: 'Drafts a plan you can edit and build.', text: 'text-amber-300', accent: 'border-amber-400/35 bg-amber-400/10' },
  ask: { label: 'Ask', glyph: '?', hint: 'Answers questions with read-only project access.', text: 'text-emerald-300', accent: 'border-emerald-400/30 bg-emerald-400/10' },
  debug: { label: 'Debug', glyph: '◎', hint: 'Reproduces a failure and verifies a fix.', text: 'text-rose-300', accent: 'border-rose-400/30 bg-rose-400/10' },
} as const;

export type AgentMode = keyof typeof agentModes;
