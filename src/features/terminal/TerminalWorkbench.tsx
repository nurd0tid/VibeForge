'use client';

import { useEffect, useState } from 'react';
import { Plus, SquareTerminal, X } from 'lucide-react';
import { TerminalView, type TerminalSpec } from './TerminalView';

type Tab = { id: string; title: string; spec: TerminalSpec };

export function TerminalWorkbench({ cwd, vpsId, active, agentSequence = 0 }: {
  cwd?: string; vpsId?: string; active: boolean; agentSequence?: number;
}) {
  const [tabs, setTabs] = useState<Tab[]>(() => {
    if (cwd) return [{ id: 'shell-1', title: 'Shell 1', spec: { cwd } }];
    if (vpsId) return [{ id: 'ssh-1', title: 'SSH 1', spec: { vpsId } }];
    return [];
  });
  const [activeId, setActiveId] = useState(cwd ? 'shell-1' : vpsId ? 'ssh-1' : '');
  const [sequence, setSequence] = useState(cwd || vpsId ? 1 : 0);
  const [agentDismissed, setAgentDismissed] = useState(0);
  const agentVisible = Boolean(cwd && agentSequence > agentDismissed);
  const [agentSpec] = useState<TerminalSpec>({ agentProject: cwd });

  useEffect(() => {
    if (agentSequence > 0) setActiveId('agent');
  }, [agentSequence]);

  function add(title?: string, startup?: string) {
    const id = crypto.randomUUID();
    setTabs((items) => [...items, { id, title: title ?? `Shell ${sequence + 1}`, spec: { cwd, vpsId, startup } }]);
    setSequence((value) => value + 1);
    setActiveId(id);
  }

  function close(id: string) {
    if (id === 'agent') setAgentDismissed(agentSequence);
    else setTabs((items) => items.filter((tab) => tab.id !== id));
    if (activeId === id) setActiveId(tabs.find((tab) => tab.id !== id)?.id || (agentVisible && id !== 'agent' ? 'agent' : ''));
  }

  const displayed = agentVisible ? [...tabs, { id: 'agent', title: 'Agent', spec: agentSpec }] : tabs;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-[#111417] text-[#d9e1e8]">
      <div className="flex min-h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#181c20] px-2">
        <div className="flex min-w-0 flex-1 items-center" role="tablist" aria-label="Terminal tabs">
          {displayed.map(({ id, title }) => (
            <div key={id} className={`flex shrink-0 items-center border-b ${id === activeId ? 'border-amber-300 text-white' : 'border-transparent text-white/55'}`}>
              <button type="button" role="tab" aria-selected={activeId === id} onClick={() => setActiveId(id)} className="flex items-center gap-1.5 px-2 py-1.5 text-xs">
                <SquareTerminal className="size-3.5" />{title}
              </button>
              <button type="button" aria-label={`Close ${title} tab`} onClick={() => close(id)} className="mr-1 rounded p-1 hover:bg-white/10"><X className="size-3" /></button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => add(vpsId ? `SSH ${sequence + 1}` : undefined)} className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs hover:bg-white/10"><Plus className="size-3.5" />{vpsId ? 'SSH Terminal' : 'New Terminal'}</button>
        {vpsId && <button type="button" onClick={() => add('htop', 'if command -v htop >/dev/null 2>&1; then htop; else top; fi')} className="shrink-0 rounded px-2 py-1 text-xs text-amber-200 hover:bg-white/10">Open htop</button>}
      </div>
      <div className="relative min-h-0 flex-1">
        {!displayed.length && <div className="grid h-full place-content-center text-sm text-white/45">{vpsId ? 'Open a shell on this server.' : 'Open a terminal for this project.'}</div>}
        {displayed.map((tab) => <TerminalView key={tab.id} spec={tab.spec} visible={active && activeId === tab.id} />)}
      </div>
    </div>
  );
}
