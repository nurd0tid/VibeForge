'use client';

import { useUiStore } from '@/stores/ui.store';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { useProject, useProjects } from '@/features/projects/hooks';
import { useTasks } from '@/features/tasks/hooks';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { TASK_STATUS_LABELS } from '@/lib/work-records';
import { FolderKanban, CheckSquare, Clock, AlertTriangle, LayoutDashboard } from 'lucide-react';
import { getField } from '@/lib/nocodb-fields';
import { LoadingState } from '@/components/common/LoadingState';
import { ErrorState } from '@/components/common/ErrorState';
import { EmptyState } from '@/components/common/EmptyState';
import { formatDistanceToNow } from 'date-fns';

export default function DashboardPage() {
  const hasHydrated = useHasHydrated();
  const storedProjectId = useUiStore((state) => state.activeProjectId);
  const activeProjectId = hasHydrated ? storedProjectId : null;
  
  const { data: projectsData, isLoading: isLoadingProjects, error: projectsError } = useProjects();
  const { data: activeProject } = useProject(activeProjectId);
  const { data: tasksData, isLoading: isLoadingTasks, error: tasksError } = useTasks(activeProjectId, { all: true });
  
  // Cached query data exists only in the browser, so render the server's loading state until hydration.
  if (!hasHydrated || isLoadingProjects || isLoadingTasks) {
    return <LoadingState />;
  }

  if (projectsError) {
    return <ErrorState message={projectsError.message} />;
  }
  if (activeProjectId && tasksError) {
    return <ErrorState message={tasksError.message} />;
  }

  // The project list is one page; the server's row count is the real total.
  const totalProjects = projectsData?.pageInfo?.totalRows ?? projectsData?.list.length ?? 0;
  const totalTasks = tasksData?.list.length || 0;
  const inProgressTasks = tasksData?.list.filter(t => t.status === 'in_progress').length || 0;
  const blockedTasks = tasksData?.list.filter(t => t.status === 'blocked').length || 0;
  
  const recentTasks = tasksData?.list
    ? [...tasksData.list].sort((a, b) => new Date(b.UpdatedAt).getTime() - new Date(a.UpdatedAt).getTime()).slice(0, 5)
    : [];

  const pName = activeProject ? getField(activeProject as unknown as Record<string, unknown>, 'name', 'Name') : '';

  return (
    <div className="flex flex-1 flex-col p-8 max-w-7xl mx-auto w-full gap-6">
      <div className="flex justify-between items-end mb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground mt-1">
            {activeProjectId && activeProject 
              ? `Overview for ${pName}` 
              : 'Overview of all your projects and tasks.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Total Projects</CardTitle>
            <FolderKanban className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalProjects}</div>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Total Tasks</CardTitle>
            <CheckSquare className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalTasks}</div>
            <p className="text-xs text-muted-foreground mt-1">In active project</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">In Progress</CardTitle>
            <Clock className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{inProgressTasks}</div>
            <p className="text-xs text-muted-foreground mt-1">Currently being worked on</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Blocked Tasks</CardTitle>
            <AlertTriangle className={`size-4 ${blockedTasks ? 'text-destructive' : 'text-muted-foreground'}`} aria-hidden />
          </CardHeader>
          <CardContent>
            {/* Red only when something is blocked: a zero is not an alarm. */}
            <div className={`text-2xl font-bold ${blockedTasks ? 'text-destructive' : ''}`}>{blockedTasks}</div>
            <p className="text-xs text-muted-foreground mt-1">{blockedTasks ? 'Requires attention' : 'Nothing is blocked'}</p>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <h2 className="text-xl font-semibold mb-4">Recent Tasks</h2>
        
        {!activeProjectId ? (
          <EmptyState 
            icon={LayoutDashboard}
            title="No project selected"
            description="Select a project from the Projects page to view its tasks here."
            actionLabel="Go to Projects"
            actionHref="/projects"
          />
        ) : recentTasks.length === 0 ? (
          <EmptyState 
            icon={CheckSquare}
            title="No tasks found"
            description="Create tasks in the Tasks page to see them appear here."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {recentTasks.map(task => (
              <Card key={task.Id} className="flex flex-row items-center justify-between p-4">
                <div className="flex flex-col gap-1">
                  <span className="font-medium">{task.title}</span>
                  <span className="text-xs text-muted-foreground">
                    Updated {formatDistanceToNow(new Date(task.UpdatedAt), { addSuffix: true })}
                  </span>
                </div>
                <Badge variant={
                  task.status === 'done' ? 'default' : 
                  task.status === 'in_progress' ? 'secondary' : 
                  task.status === 'blocked' ? 'destructive' : 'outline'
                }>
                  {TASK_STATUS_LABELS[task.status] ?? task.status}
                </Badge>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}