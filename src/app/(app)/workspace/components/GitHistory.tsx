import type { GitGraphRow } from '@/lib/git-parse';

const colors = ['#57c2ac', '#a498fa', '#e3a767', '#6ca8e8', '#d6839f'];
const laneSpacing = 8;

export function GitHistory({ rows }: { rows: GitGraphRow[] }) {
  const width = Math.max(24, Math.min(96, Math.max(...rows.map(({ lanes }) => lanes.trimEnd().length)) * laneSpacing + 8));
  if (!rows.length) return <p className="px-3 py-2 text-xs text-[var(--ws-a3a3a3)]">No commits yet.</p>;

  return <ol aria-label="Commit history" className="border-t border-ws-ink/5 pl-2">
    {rows.map(({ lanes, commit }, row) => {
      const commitLane = lanes.indexOf('*');
      return <li key={commit?.hash ?? row} className="flex pr-2" aria-hidden={commit ? undefined : true}>
        <div aria-hidden="true" className={`relative shrink-0 overflow-hidden ${commit ? 'h-12' : 'h-3'}`} style={{ width }}>
          {Array.from(lanes.trimEnd(), (glyph, index) => {
            if (!'|*\\/_.-'.includes(glyph)) return null;
            const color = colors[(Math.floor(index / 2)) % colors.length];
            const left = index * laneSpacing + 6;
            if (glyph === '|' || glyph === '*') return <span key={index} className="absolute inset-y-0 w-px" style={{ left, background: color }} />;
            const diagonal = glyph === '\\' || glyph === '/';
            return <span key={index} className="absolute top-1/2 h-px -translate-x-1/2" style={{ left, width: diagonal ? 20 : laneSpacing + 1,
              transform: diagonal ? `rotate(${glyph === '/' ? -37 : 37}deg)` : undefined, background: color }} />;
          })}
          {commit && commitLane >= 0 && <span className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ring-2 ring-[var(--ws-161616)] ${commit.parents.length > 1 ? 'bg-[var(--ws-161616)]' : ''}`}
            style={{ left: commitLane * laneSpacing + 6, borderColor: colors[Math.floor(commitLane / 2) % colors.length], backgroundColor: commit.parents.length > 1 ? undefined : colors[Math.floor(commitLane / 2) % colors.length] }} />}
        </div>
        {commit && <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 border-b border-ws-ink/5 px-1">
          <div className="flex h-4 min-w-0 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-xs text-[var(--ws-e6e6e6)]" title={commit.subject}>{commit.subject}</span>
            {commit.refs && <span className="max-w-[42%] shrink-0 truncate rounded-sm bg-violet-500/15 px-1 text-[9px] text-violet-700 dark:text-violet-200" title={commit.refs}>{commit.refs.replace(/^HEAD -> /, '')}</span>}
          </div>
          <span className="truncate text-[10px] text-[var(--ws-a3a3a3)]"><code className="text-teal-700 dark:text-teal-300/80">{commit.hash}</code>{commit.author ? ` · ${commit.author}` : ''}{commit.date ? ` · ${commit.date}` : ''}</span>
        </div>}
      </li>;
    })}
  </ol>;
}
