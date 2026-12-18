'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { workbenchRequest } from '@/features/remote/client';
import { useAgentDock } from '@/features/agent/store';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import { LIMIT_BOUNDS, RUN_WORKBENCHES, runSpecSchema, type AcceptanceCheck, type ReviewMode, type RunTools, type RunWorkbench, type TaskDesign } from '@/lib/task-runner';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { designRequest } from '@/features/design/client';
import { startRun, useTaskRuns } from './controller';

type Prepared = {
  taskId: number; title: string; status: string; criteria: string[]; dependsOn: number[]; unfinished: { taskId: number; title: string }[];
  last: { workbench: RunWorkbench; checks: AcceptanceCheck[]; review: ReviewMode; design?: TaskDesign; dependsOn: number[] } | null;
};
type Plan = { workbench: RunWorkbench; dependsOn: number[]; checks: AcceptanceCheck[]; review: ReviewMode; design?: TaskDesign };

const select = 'h-7 rounded-md border border-border bg-background px-1.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring';
const small = 'h-7 text-xs';
const emptyCheck = (kind: AcceptanceCheck['kind']): AcceptanceCheck => kind === 'file' ? { kind, path: '' } : kind === 'text' ? { kind, path: '', text: '' } : kind === 'command' ? { kind, command: '' } : { kind, text: '' };
const kinds: Record<AcceptanceCheck['kind'], string> = { file: 'File exists', text: 'File contains text', command: 'Command succeeds', workbench: 'Workbench shows text' };

export default function PreflightDialog({ projectId, taskIds }: { projectId: number; taskIds: number[] }) {
  const prepared = useQuery({ queryKey: ['task-run-preflight', projectId, taskIds.join()], staleTime: 0, gcTime: 0, queryFn: ({ signal }) => workbenchRequest<{ project: { name: string; path: string; problem: string }; tasks: Prepared[] }>('/api/task-runs', { action: 'preflight', projectId, taskIds }, signal) });
  const close = () => useTaskRuns.setState({ preflight: null });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Run {taskIds.length} task{taskIds.length === 1 ? '' : 's'} unattended</DialogTitle>
          <DialogDescription>Tasks run one at a time, in dependency order, inside the limits below. Keep this VibeForge window open: closing it interrupts the run.</DialogDescription>
        </DialogHeader>
        {prepared.error ? <p role="alert" className="text-destructive">{prepared.error.message}</p>
          : prepared.data ? <PreflightForm projectId={projectId} project={prepared.data.project} tasks={prepared.data.tasks} onClose={close} /> : <p className="text-muted-foreground">Reading the tasks…</p>}
      </DialogContent>
    </Dialog>
  );
}

/** The design a task works on, so nobody has to open it first. */
function DesignChoice({ title, projectPath, value, onChange }: { title: string; projectPath: string; value?: TaskDesign; onChange: (design?: TaskDesign) => void }) {
  const designs = useQuery({
    queryKey: ['task-run-designs', projectPath], staleTime: 0, gcTime: 0, retry: false,
    queryFn: async () => {
      const list = (design: 'drafts' | 'project') => designRequest<{ id: string; name: string }[]>({ action: 'list', location: design === 'drafts' ? { kind: 'library' } : { kind: 'project', path: projectPath } });
      const [project, drafts] = await Promise.all([projectPath ? list('project') : [], list('drafts')]);
      return { project, drafts };
    },
  });
  const key = (design?: TaskDesign) => (design ? `${design.in}:${design.id}` : '');
  const group = (place: 'drafts' | 'project', label: string) => Boolean(designs.data?.[place].length) && (
    <optgroup label={label}>{designs.data![place].map((design) => <option key={design.id} value={`${place}:${design.id}`}>{design.name}</option>)}</optgroup>
  );
  const listed = !value || !designs.data || designs.data[value.in].some((design) => design.id === value.id);
  return (
    <div className="text-xs text-muted-foreground">
      <label className="flex min-w-0 items-center gap-1.5">Works on
        <select aria-label={`Design for ${title}`} className={`${select} min-w-0 max-w-72 flex-1`} value={key(value)} onChange={(event) => {
          const [place] = event.target.value.split(':', 1) as ['drafts' | 'project'];
          const id = event.target.value.slice(place.length + 1);
          const name = designs.data?.[place]?.find((design) => design.id === id)?.name;
          onChange(name ? { in: place, id, name } : undefined);
        }}>
          <option value="">the design that is open then</option>
          {value && (!designs.data || !listed) && <option value={key(value)}>{value.name}{listed ? '' : ' (not found)'}</option>}
          {group('project', 'This project')}
          {group('drafts', 'Drafts')}
        </select>
      </label>
      {designs.error && <p role="alert" className="mt-1 text-destructive">{designs.error.message}</p>}
      {!listed && <p role="alert" className="mt-1 text-destructive">This design is no longer there. Choose another one.</p>}
    </div>
  );
}

function PreflightForm({ projectId, project, tasks, onClose }: { projectId: number; project: { name: string; path: string; problem: string }; tasks: Prepared[]; onClose: () => void }) {
  const [plans, setPlans] = useState<Record<number, Plan>>(() => Object.fromEntries(tasks.map((task) => [task.taskId, {
    workbench: task.last?.workbench ?? 'workspace', dependsOn: [...new Set([...task.dependsOn, ...(task.last?.dependsOn ?? [])])], checks: task.last?.checks ?? [],
    design: task.last?.design, review: task.last?.review ?? (task.criteria.length ? 'model' : 'user'),
  }])));
  const [tools, setTools] = useState<RunTools>({ editFiles: true, runCommands: false, memory: false, workbenchChanges: true });
  const [limits, setLimits] = useState<Record<keyof typeof LIMIT_BOUNDS, string>>(() => Object.fromEntries(Object.entries(LIMIT_BOUNDS).map(([key, bound]) => [key, String(bound.default)])) as Record<keyof typeof LIMIT_BOUNDS, string>);
  const [approvalMode, setApprovalMode] = useState<'manual' | 'auto'>('manual');
  const [autoResume, setAutoResume] = useState(false);
  const dock = useAgentDock.getState();
  const [providerId, setProviderId] = useState(dock.providerId ?? '');
  const [model, setModel] = useState(dock.model ?? '');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const appAsks = useWorkspaceStore((state) => state.approvalMode) === 'manual';
  const providers = useQuery<{ list: Record<string, unknown>[] }>({ queryKey: ['providers'], queryFn: async () => { const response = await fetch('/api/providers?limit=100'); if (!response.ok) throw new Error('Providers could not be loaded.'); return response.json(); } });
  const all = providers.data?.list ?? [];
  const chosen = all.find((provider) => String(provider.Id) === providerId) ?? all.find((provider) => getFieldBool(provider, 'is_active', 'Is Active')) ?? all[0];
  const defaultModel = chosen ? getField(chosen, 'default_model', 'Default Model') : '';

  const change = (taskId: number, next: Partial<Plan>) => setPlans((current) => ({ ...current, [taskId]: { ...current[taskId], ...next } }));
  const unplayable = tasks.filter((task) => !['backlog', 'todo', 'in_progress'].includes(task.status));
  const unfinished = tasks.filter((task) => task.unfinished.length);
  const blockers = [
    project.problem,
    ...unplayable.map((task) => `“${task.title}” is ${task.status.replace('_', ' ')}. Move it to To Do first.`),
    ...unfinished.map((task) => `“${task.title}” depends on ${task.unfinished.map((other) => `“${other.title}”`).join(', ')}, which is not done. Add it to the selection or finish it first.`),
    ...(providers.data && !chosen ? ['No AI provider is connected. Add one on the AI Providers page.'] : []),
  ].filter(Boolean);

  const start = async () => {
    setError('');
    const spec = runSpecSchema.safeParse({
      projectId, providerId: chosen ? String(chosen.Id) : '', model: model.trim() || defaultModel, approvalMode, tools, autoResume,
      limits: Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, Number(value)])),
      items: tasks.map((task) => ({ taskId: task.taskId, ...plans[task.taskId] })),
    });
    if (!spec.success) {
      const issue = spec.error.issues[0];
      const [area, index] = issue.path;
      const where = area === 'items' && typeof index === 'number' ? `“${tasks[index].title}”: ` : area === 'limits' ? `${LIMIT_BOUNDS[index as keyof typeof LIMIT_BOUNDS].label}: ` : '';
      const bound = area === 'limits' ? LIMIT_BOUNDS[index as keyof typeof LIMIT_BOUNDS] : undefined;
      setError(`${where}${bound ? `use a whole number from ${bound.min} to ${bound.max.toLocaleString('en-US')}.` : issue.path.includes('checks') ? 'fill in every field of its checks, or remove the check.' : issue.message}`);
      return;
    }
    setStarting(true);
    try { await startRun(spec.data); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setStarting(false); }
  };

  const toggle = (key: keyof RunTools, label: string, note?: string) => (
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={tools[key]} onChange={(event) => setTools({ ...tools, [key]: event.target.checked })} /><span>{label}{note && <span className="block text-xs text-muted-foreground">{note}</span>}</span></label>
  );
  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-4">
        <section aria-label="Project">
          <h3 className="font-medium">Project folder</h3>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{project.path ? `${project.name} · ${project.path}` : 'Not available'}</p>
        </section>
        <section>
          <h3 className="font-medium">Tasks</h3>
          <ul className="mt-1 divide-y divide-border rounded-md border border-border">
            {tasks.map((task) => {
              const plan = plans[task.taskId];
              const setCheck = (index: number, check: AcceptanceCheck) => change(task.taskId, { checks: plan.checks.map((entry, at) => (at === index ? check : entry)) });
              return (
                <li key={task.taskId} data-preflight-task={task.taskId} className="space-y-2 p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium" title={task.title}>#{task.taskId} {task.title}</span>
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">Runs in
                      <select aria-label={`Workbench for ${task.title}`} className={select} value={plan.workbench} onChange={(event) => { const workbench = event.target.value as RunWorkbench; change(task.taskId, { workbench, design: undefined, checks: workbench === 'workspace' ? plan.checks.filter((check) => check.kind !== 'workbench') : plan.checks }); }}>
                        {RUN_WORKBENCHES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                      </select>
                    </label>
                  </div>
                  {plan.workbench === 'design' && <DesignChoice title={task.title} projectPath={project.path} value={plan.design} onChange={(design) => change(task.taskId, { design })} />}
                  {tasks.length > 1 && (
                    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><legend className="float-left mr-3 text-muted-foreground">Starts after</legend>
                      {tasks.filter((other) => other.taskId !== task.taskId).map((other) => (
                        <label key={other.taskId} className="flex max-w-56 items-center gap-1"><input type="checkbox" aria-label={`${task.title} starts after ${other.title}`} checked={plan.dependsOn.includes(other.taskId)} onChange={(event) => change(task.taskId, { dependsOn: event.target.checked ? [...plan.dependsOn, other.taskId] : plan.dependsOn.filter((id) => id !== other.taskId) })} /><span className="truncate">#{other.taskId} {other.title}</span></label>
                      ))}
                    </fieldset>
                  )}
                  {plan.checks.map((check, index) => (
                    <div key={index} className="flex flex-wrap items-center gap-1.5">
                      <select aria-label={`Check ${index + 1} for ${task.title}`} className={select} value={check.kind} onChange={(event) => setCheck(index, emptyCheck(event.target.value as AcceptanceCheck['kind']))}>
                        {Object.entries(kinds).filter(([kind]) => kind !== 'workbench' || plan.workbench !== 'workspace').map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                      </select>
                      {(check.kind === 'file' || check.kind === 'text') && <Input aria-label={`Check ${index + 1} path`} className={`${small} w-44 flex-1`} placeholder="src/example.ts" value={check.path} onChange={(event) => setCheck(index, { ...check, path: event.target.value })} />}
                      {(check.kind === 'text' || check.kind === 'workbench') && <Input aria-label={`Check ${index + 1} text`} className={`${small} w-44 flex-1`} placeholder="Text to find" value={check.text} onChange={(event) => setCheck(index, { ...check, text: event.target.value })} />}
                      {check.kind === 'command' && <Input aria-label={`Check ${index + 1} command`} className={`${small} w-44 flex-1 font-mono`} placeholder="npm test" value={check.command} onChange={(event) => setCheck(index, { ...check, command: event.target.value })} />}
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove check ${index + 1}`} onClick={() => change(task.taskId, { checks: plan.checks.filter((_, at) => at !== index) })}><X /></Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Button type="button" variant="outline" size="sm" className="h-7" disabled={plan.checks.length >= 12} title={plan.checks.length >= 12 ? 'Up to 12 checks per task' : undefined} onClick={() => change(task.taskId, { checks: [...plan.checks, emptyCheck(plan.workbench === 'workspace' ? 'file' : 'workbench')] })}><Plus />Add check</Button>
                    <label className="ml-auto flex items-center gap-1.5 text-muted-foreground">Then
                      <select aria-label={`Review for ${task.title}`} className={select} value={plan.review} onChange={(event) => change(task.taskId, { review: event.target.value as ReviewMode })}>
                        <option value="model" disabled={!task.criteria.length}>a second model turn checks the acceptance criteria ({task.criteria.length})</option>
                        <option value="user">I review the result</option>
                        <option value="none">the checks decide alone</option>
                      </select>
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">A task is done only when its checks and review pass, never because the agent says so.</p>
        </section>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset className="space-y-1.5"><legend className="font-medium">Allowed tools</legend>
            <p className="text-xs text-muted-foreground">Reading the project is always allowed.</p>
            {toggle('editFiles', 'Edit and create files in the project')}
            {toggle('runCommands', 'Run commands', 'Commands run as you and are not limited to the project folder.')}
            {toggle('memory', 'Write memory files')}
            {toggle('workbenchChanges', 'Change things in workbenches', 'Destructive actions there always ask.')}
          </fieldset>
          <fieldset className="space-y-1.5"><legend className="font-medium">Limits</legend>
            {(Object.keys(LIMIT_BOUNDS) as (keyof typeof LIMIT_BOUNDS)[]).map((key) => (
              <label key={key} className="flex items-center justify-between gap-2">{LIMIT_BOUNDS[key].label}<Input aria-label={LIMIT_BOUNDS[key].label} inputMode="numeric" className={`${small} w-28 text-right`} value={limits[key]} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })} /></label>
            ))}
            <p className="text-xs text-muted-foreground">Cost: unknown. VibeForge does not know your provider’s prices. A limit stops the run; one reply already under way can go slightly over it.</p>
          </fieldset>
          <fieldset className="space-y-1.5"><legend className="font-medium">Provider</legend>
            <select aria-label="Provider" className={`${select} w-full`} value={chosen ? String(chosen.Id) : ''} onChange={(event) => { setProviderId(event.target.value); setModel(''); }}>
              {all.map((provider) => <option key={String(provider.Id)} value={String(provider.Id)}>{getField(provider, 'name', 'Name') || 'Provider'}</option>)}
            </select>
            <Input aria-label="Model" className={small} placeholder={defaultModel || 'Model'} value={model} onChange={(event) => setModel(event.target.value)} />
          </fieldset>
          <fieldset className="space-y-1.5"><legend className="font-medium">Approvals</legend>
            <label className="flex gap-2"><input type="radio" name="run-approval" checked={approvalMode === 'manual'} onChange={() => setApprovalMode('manual')} />Ask me before each change</label>
            <label className="flex gap-2"><input type="radio" name="run-approval" checked={approvalMode === 'auto'} onChange={() => setApprovalMode('auto')} />Work without asking</label>
            {approvalMode === 'auto' && appAsks && <p className="text-xs text-muted-foreground">Your app setting “Ask before changes” is on and stays in force, so changes will still ask.</p>}
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={autoResume} onChange={(event) => setAutoResume(event.target.checked)} /><span>Continue by itself when I open VibeForge again after a restart</span></label>
          </fieldset>
        </div>
        {blockers.length > 0 && <ul aria-label="Cannot start yet" className="list-disc space-y-1 pl-4 text-destructive">{blockers.map((text) => <li key={text}>{text}</li>)}</ul>}
      </div>
      <DialogFooter>
        {error && <p role="alert" className="mr-auto self-center text-destructive">{error}</p>}
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={starting || blockers.length > 0 || !chosen} title={blockers.length ? blockers[0] : chosen ? undefined : 'Choose a model first'} onClick={() => void start()}>{starting ? 'Starting…' : 'Start run'}</Button>
      </DialogFooter>
    </>
  );
}
