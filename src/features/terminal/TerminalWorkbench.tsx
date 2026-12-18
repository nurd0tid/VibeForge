'use client';

import { useEffect, useState, type RefObject } from 'react';
import { Plus, SquareTerminal, X } from 'lucide-react';
import { forgetSession, rememberTerminalTabs, terminalTabs } from './kept-terminals';
import { TerminalView, type TerminalSpec } from './TerminalView';

export type TerminalActions = {
  newTerminal: () => void;
  killTerminal: () => void;
};

type Tab = { id: string; title: string; spec: TerminalSpec };

export function TerminalWorkbench({ cwd, vpsId, active, agentSequence = 0, findQuery = '', actionsRef }: {
  cwd?: string; vpsId?: string; active: boolean; agentSequence?: number; findQuery?: string; actionsRef?: RefObject<TerminalActions | null>;
}) {
  // A local project's shells outlive this component, so its tabs are taken up again.
  const [kept] = useState(() => (cwd ? terminalTabs<Tab>(cwd) : undefined));
  const [tabs, setTabs] = useState<Tab[]>(() => {
    if (kept?.tabs.length) return kept.tabs;
    if (cwd) { const id = crypto.randomUUID(); return [{ id, title: 'Shell 1', spec: { cwd, keep: id } }]; }
    if (vpsId) return [{ id: 'ssh-1', title: 'SSH 1', spec: { vpsId } }];
    return [];
  });
  const [activeId, setActiveId] = useState(() => (kept?.tabs.length ? kept.activeId : tabs[0]?.id ?? ''));
  const [sequence, setSequence] = useState(() => (kept?.tabs.length ? kept.sequence : cwd || vpsId ? 1 : 0));
  useEffect(() => { if (cwd) rememberTerminalTabs(cwd, { tabs, activeId: tabs.some((tab) => tab.id === activeId) ? activeId : tabs[0]?.id ?? '', sequence }); }, [cwd, tabs, activeId, sequence]);
  const [agentDismissed, setAgentDismissed] = useState(0);
  const agentVisible = Boolean(cwd && agentSequence > agentDismissed);
  const [agentSpec] = useState<TerminalSpec>({ agentProject: cwd });

  // A new agent run brings its terminal tab to the front (state adjusted during render, not in an effect).
  const [shownAgentSequence, setShownAgentSequence] = useState(0);
  if (agentSequence !== shownAgentSequence) {
    setShownAgentSequence(agentSequence);
    if (agentSequence > 0) setActiveId('agent');
  }

  function add(title?: string, startup?: string) {
    const id = crypto.randomUUID();
    setTabs((items) => [...items, { id, title: title ?? `Shell ${sequence + 1}`, spec: { cwd, vpsId, startup, keep: cwd ? id : undefined } }]);
    setSequence((value) => value + 1);
    setActiveId(id);
  }

  function close(id: string) {
    if (id === 'agent') setAgentDismissed(agentSequence);
    else {
      forgetSession(id); // The view ends the shell when it goes.
      setTabs((items) => items.filter((tab) => tab.id !== id));
    }
    if (activeId === id) setActiveId(tabs.find((tab) => tab.id !== id)?.id || (agentVisible && id !== 'agent' ? 'agent' : ''));
  }

  const displayed = agentVisible ? [...tabs, { id: 'agent', title: 'Agent', spec: agentSpec }] : tabs;
  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      newTerminal: () => add(vpsId ? `SSH ${sequence + 1}` : undefined),
      killTerminal: () => { if (activeId) close(activeId); },
    };
  });
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-white text-[#1f2328] dark:bg-[#111417] dark:text-[#d9e1e8]">
      <div className="flex min-h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-black/10 bg-[#f3f4f6] px-2 dark:border-white/10 dark:bg-[#181c20]">
        <div className="flex min-w-0 flex-1 items-center" role="tablist" aria-label="Terminal tabs">
          {displayed.map(({ id, title }) => (
            <div key={id} className={`flex shrink-0 items-center border-b ${id === activeId ? 'border-amber-500 text-black dark:border-amber-300 dark:text-white' : 'border-transparent text-black/55 dark:text-white/55'}`}>
              <button type="button" role="tab" aria-selected={activeId === id} onClick={() => setActiveId(id)} className="flex items-center gap-1.5 px-2 py-1.5 text-xs">
                <SquareTerminal className="size-3.5" />{title}
              </button>
              <button type="button" aria-label={`Close ${title} tab`} onClick={() => close(id)} className="mr-1 rounded p-1 hover:bg-black/10 dark:hover:bg-white/10"><X className="size-3" /></button>
            </div>
          ))}
        </div>
        <button type="button" title={vpsId ? 'New SSH terminal' : 'New Terminal'} onClick={() => add(vpsId ? `SSH ${sequence + 1}` : undefined)} className="flex size-[22px] shrink-0 items-center justify-center rounded-sm text-[#555] hover:bg-black/10 dark:text-[#c8c8c8] dark:hover:bg-white/10"><Plus className="size-3.5" /></button>
        {vpsId && <button type="button" onClick={() => add('htop', 'if command -v htop >/dev/null 2>&1; then htop; else top; fi')} className="shrink-0 rounded px-2 py-1 text-xs text-amber-700 hover:bg-black/10 dark:text-amber-200 dark:hover:bg-white/10">Open htop</button>}
      </div>
      <div className="relative min-h-0 flex-1">
        {!displayed.length && <div className="grid h-full place-content-center text-sm text-black/45 dark:text-white/45">{vpsId ? 'Open a shell on this server.' : 'Open a terminal for this project.'}</div>}
        {displayed.map((tab) => <TerminalView key={tab.id} spec={tab.spec} visible={active && activeId === tab.id} query={activeId === tab.id ? findQuery : ''} />)}
      </div>
    </div>
  );
}
