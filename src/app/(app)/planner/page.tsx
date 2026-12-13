'use client';

import { useState } from 'react';
import { useUiStore } from '@/stores/ui.store';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CalendarRange, Sparkles, Save, ListTodo, Loader2, CalendarClock } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { toast } from 'sonner';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoadMore } from '@/components/common/LoadMore';
import type { NocoDBListResponse, TaskPlan } from '@/types';

interface TaskDef {
  title: string;
  description: string;
  type: 'feature' | 'bug' | 'chore' | 'refactor' | 'docs';
  priority: 'low' | 'medium' | 'high' | 'critical';
  estimate_hours: number;
}

interface PhaseDef {
  name: string;
  tasks: TaskDef[];
}

function lastJsonObject(text: string): PlanJSON | null {
  let last: PlanJSON | null = null;
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let index = start; index < text.length; index++) {
      const char = text[index];
      if (inString) {
        if (escape) escape = false;
        else if (char === '\\') escape = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try { last = JSON.parse(text.slice(start, index + 1)) as PlanJSON; } catch { /* keep looking */ }
          start = index;
          break;
        }
      }
    }
  }
  return last;
}

interface PlanJSON {
  objective: string;
  phases: PhaseDef[];
  risks: string;
  dependencies: string;
  estimated_effort: string;
}

export default function PlannerPage() {
  const queryClient = useQueryClient();
  const hasHydrated = useHasHydrated();
  const storedProjectId = useUiStore((state) => state.activeProjectId);
  const activeProjectId = hasHydrated ? storedProjectId : null;
  const [objective, setObjective] = useState('');
  const [planOutput, setPlanOutput] = useState('');
  const [planData, setPlanData] = useState<PlanJSON | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isConvertingTasks, setIsConvertingTasks] = useState(false);
  const [isConvertingSchedule, setIsConvertingSchedule] = useState(false);

  // Fetch Providers to select default/active AI provider
  const { data: providersData } = useQuery({
    queryKey: ['providers'],
    queryFn: async () => {
      const res = await fetch('/api/providers?limit=100');
      if (!res.ok) throw new Error('Failed to fetch providers');
      return res.json();
    },
  });

  const allProviders = providersData?.list || [];
  const activeAiProvider = allProviders[0];
  const savedPlans = useInfiniteQuery({
    queryKey: ['plans', activeProjectId],
    enabled: !!activeProjectId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const res = await fetch(`/api/plans?project_id=${activeProjectId}&limit=12&offset=${pageParam}`);
      if (!res.ok) throw new Error('Failed to load saved plans');
      return res.json() as Promise<NocoDBListResponse<TaskPlan>>;
    },
    getNextPageParam: (last, _pages, pageParam) => {
      const count = last.list?.length ?? 0;
      if (count < 12) return undefined;
      const total = last.pageInfo?.totalRows;
      const next = Number(pageParam) + count;
      if (typeof total === 'number' && next >= total) return undefined;
      return next;
    },
  });
  const planList = savedPlans.data?.pages.flatMap((page) => page.list) ?? [];

  const handleGeneratePlan = async () => {
    if (!objective.trim()) {
      toast.error('Please enter an objective first');
      return;
    }
    if (!activeAiProvider) {
      toast.error('Please connect an AI provider in the Providers page first');
      return;
    }

    setIsGenerating(true);
    setPlanData(null);
    setPlanOutput('');

    try {
      const providerId = activeAiProvider.Id;
      const model = activeAiProvider.default_model || activeAiProvider['Default Model'] || '';

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            {
              role: 'user',
              content: `Create a structured development plan for this objective: ${objective}

Output ONLY a JSON block matching this exact structure:
{
  "objective": "...",
  "phases": [
    {
      "name": "Phase 1: Setup & Layout",
      "tasks": [
        { "title": "Setup repository", "description": "Initialize Vite project", "type": "chore", "priority": "high", "estimate_hours": 2 }
      ]
    }
  ],
  "risks": "Scope creep, integration latency",
  "dependencies": "NocoDB, Next.js",
  "estimated_effort": "3-5 days"
}`
            }
          ],
          providerId: providerId.toString(),
          model,
          skill: 'planning',
        }),
      });

      if (!res.ok || !res.body) throw new Error('Failed to call AI provider');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let fullContent = '';
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n').map(l => l.trim()).filter(Boolean);
          const eventLine = lines.find(l => l.startsWith('event:'));
          const dataLine = lines.find(l => l.startsWith('data:'));
          if (!eventLine || !dataLine) continue;
          const eventType = eventLine.replace(/^event:\s*/, '').trim();
          const dataStr = dataLine.replace(/^data:\s*/, '').trim();
          if (eventType === 'content') {
            try {
              const payload = JSON.parse(dataStr);
              const delta = payload.delta || '';
              if (payload.replaceIteration) fullContent = delta;
              else fullContent += delta;
            } catch {}
          }
        }
      }

      const parsed = lastJsonObject(fullContent);
      if (parsed?.objective && Array.isArray(parsed.phases)) {
        setPlanData(parsed);
        
        // Re-format visual output
        let visualText = `Objective: ${parsed.objective}\n\n`;
        parsed.phases.forEach((p, pi) => {
          visualText += `[${p.name}]\n`;
          p.tasks.forEach((t, ti) => {
            visualText += `  ${pi + 1}.${ti + 1} ${t.title} (${t.estimate_hours}h) - ${t.description}\n`;
          });
          visualText += `\n`;
        });
        visualText += `Risks: ${parsed.risks}\n`;
        visualText += `Dependencies: ${parsed.dependencies}\n`;
        visualText += `Estimated Effort: ${parsed.estimated_effort}`;
        setPlanOutput(visualText);
        
        toast.success('Plan generated successfully');
      } else {
        throw new Error('The plan could not be read as a list of tasks. Generate it again.');
      }
    } catch (err: any) {
      toast.error('AI plan generation failed: ' + err.message);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSavePlan = async () => {
    if (!activeProjectId || !planData) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: Number(activeProjectId),
          task_id: 0,
          title: `Plan: ${planData.objective.slice(0, 80)}`,
          objective: planData.objective,
          plan_steps: JSON.stringify(planData.phases),
          risks: planData.risks,
          dependencies: planData.dependencies,
          estimated_effort: planData.estimated_effort,
          created_by_agent: false,
        }),
      });
      if (!res.ok) throw new Error('Failed to save plan');
      void queryClient.invalidateQueries({ queryKey: ['plans', activeProjectId] });
      toast.success('Plan saved');
    } catch (err) {
      toast.error('Failed to save plan', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConvertToTasks = async () => {
    if (!activeProjectId || !planData) return;
    setIsConvertingTasks(true);
    try {
      let created = 0;
      for (const phase of planData.phases) {
        for (const task of phase.tasks) {
          const res = await fetch('/api/tasks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_id: Number(activeProjectId),
              title: task.title,
              description: task.description,
              type: task.type,
              priority: task.priority,
              status: 'todo',
              estimate_hours: task.estimate_hours,
            }),
          });
          if (res.ok) created++;
        }
      }
      toast.success(`Successfully converted plan into ${created} tasks in NocoDB!`);
    } catch (err: any) {
      toast.error('Failed to convert tasks: ' + err.message);
    } finally {
      setIsConvertingTasks(false);
    }
  };

  const handleConvertToSchedule = async () => {
    if (!activeProjectId || !planData) return;
    setIsConvertingSchedule(true);
    try {
      let created = 0;
      // Convert each phase into a schedule item (Day 1 = Phase 1, Day 2 = Phase 2, etc.)
      for (let i = 0; i < planData.phases.length; i++) {
        const phase = planData.phases[i];
        const res = await fetch('/api/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project_id: Number(activeProjectId),
            title: phase.name,
            day_index: i + 1,
            description: `Tasks: ${phase.tasks.map(t => t.title).join(', ')}`,
            expected_output: `Completed tasks for ${phase.name}`,
            status: 'planned',
          }),
        });
        if (res.ok) created++;
      }
      toast.success(`Successfully converted plan into ${created} schedule milestones!`);
    } catch (err: any) {
      toast.error('Failed to convert schedule: ' + err.message);
    } finally {
      setIsConvertingSchedule(false);
    }
  };

  if (!activeProjectId) {
    return (
      <div className="flex flex-1 flex-col p-8 max-w-7xl mx-auto w-full">
        <EmptyState 
          icon={CalendarRange}
          title="No project selected"
          description="Select a project from the Projects page to use the Planner."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col p-8 max-w-7xl mx-auto w-full gap-6">
      <div className="flex justify-between items-end mb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Planner</h1>
          <p className="text-muted-foreground mt-1">Define objectives and generate task plans.</p>
        </div>
      </div>

      <div className="bg-purple-500/10 border border-purple-500/20 rounded-md px-4 py-3 flex items-center gap-3">
        <Sparkles className="size-4 text-purple-600 dark:text-purple-400 shrink-0" />
        <p className="text-sm text-purple-700 dark:text-purple-400">
          Uses the <Badge variant="outline" className="text-xs mx-1">Planning skill</Badge> to break down objectives into actionable plans.
          See <code className="text-xs bg-purple-500/10 px-1 rounded">docs/skills/planning.md</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Objective</CardTitle>
            <CardDescription>What do you want to accomplish?</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-4">
            <Textarea 
              placeholder="e.g. Implement user authentication with NextAuth and Google provider..."
              className="min-h-[300px] resize-none"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
            />
          </CardContent>
          <CardFooter>
            <Button 
              onClick={handleGeneratePlan} 
              disabled={isGenerating || !objective.trim()}
              className="w-full"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  AI is thinking...
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 size-4" />
                  Generate Plan
                </>
              )}
            </Button>
          </CardFooter>
        </Card>

        <Card className="flex flex-col bg-muted/30">
          <CardHeader>
            <CardTitle>Plan Output</CardTitle>
            <CardDescription>AI generated plan will appear here</CardDescription>
          </CardHeader>
          <CardContent className="flex-1">
            {planData ? (
              <div className="min-h-[300px] space-y-4 rounded-md border bg-background p-4 text-sm">
                <p className="leading-6">{planData.objective}</p>
                {planData.phases.map((phase) => (
                  <div key={phase.name}>
                    <p className="font-medium">{phase.name}</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                      {phase.tasks.map((task) => (
                        <li key={task.title}><span className="text-foreground">{task.title}.</span> {task.description}</li>
                      ))}
                    </ul>
                  </div>
                ))}
                {planData.risks && <p><span className="font-medium">Watch out for: </span>{planData.risks}</p>}
                {planData.estimated_effort && <p><span className="font-medium">Time: </span>{planData.estimated_effort}</p>}
              </div>
            ) : (
              <div className="flex h-[300px] flex-col items-center justify-center rounded-md border border-dashed bg-background text-muted-foreground">
                <CalendarRange className="mb-4 size-12 opacity-20" />
                <p>{isGenerating ? 'Writing the plan…' : 'The plan will show up here in plain language.'}</p>
              </div>
            )}
          </CardContent>
          <CardFooter className="flex flex-col gap-2">
            <Button 
              variant="default" 
              onClick={handleSavePlan}
              disabled={!planData || isGenerating || isSaving}
              className="w-full"
            >
              {isSaving ? (
                <><Loader2 className="mr-2 size-4 animate-spin" />Saving...</>
              ) : (
                <><Save className="mr-2 size-4" />Save Plan to NocoDB</>
              )}
            </Button>
            <div className="grid grid-cols-2 gap-2 w-full">
              <Button 
                variant="outline" 
                onClick={handleConvertToTasks}
                disabled={!planData || isGenerating || isConvertingTasks}
                className="w-full text-xs"
              >
                {isConvertingTasks ? (
                  <><Loader2 className="mr-1 size-3.5 animate-spin" />Converting...</>
                ) : (
                  <><ListTodo className="mr-1.5 size-3.5" />Convert to Tasks</>
                )}
              </Button>
              <Button 
                variant="outline" 
                onClick={handleConvertToSchedule}
                disabled={!planData || isGenerating || isConvertingSchedule}
                className="w-full text-xs"
              >
                {isConvertingSchedule ? (
                  <><Loader2 className="mr-1 size-3.5 animate-spin" />Converting...</>
                ) : (
                  <><CalendarClock className="mr-1.5 size-3.5" />Convert to Schedule</>
                )}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Saved plans</h2>
        {planList.length === 0 && <p className="text-sm text-muted-foreground">Plans you save show up here.</p>}
        {planList.map((plan) => {
          let steps: { name?: string; tasks?: { title?: string }[] }[] = [];
          try { steps = JSON.parse(plan.plan_steps || '[]'); } catch { steps = []; }
          return (
            <article key={plan.Id} className="rounded-lg border px-4 py-3">
              <p className="font-medium">{plan.title?.replace(/^Plan:\s*/, '') || 'Untitled plan'}</p>
              {plan.objective && <p className="mt-1 text-sm leading-6 text-muted-foreground">{plan.objective}</p>}
              {steps.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {steps.map((step) => (
                    <li key={step.name}>{step.name}{step.tasks?.length ? `: ${step.tasks.map((task) => task.title).filter(Boolean).join(', ')}` : ''}</li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
        <LoadMore hasMore={savedPlans.hasNextPage} loading={savedPlans.isFetchingNextPage} onLoad={() => void savedPlans.fetchNextPage()} />
      </section>
    </div>
  );
}
