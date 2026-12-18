'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useForm, useWatch, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { confirmDelete } from '@/lib/confirm-delete';
import { useRouter } from 'next/navigation';
import {
  useProjects,
  useCreateProject,
  useDeleteProject,
} from '@/features/projects/hooks';
import { useUiStore } from '@/stores/ui.store';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import {
  Plus,
  Trash2,
  FolderKanban,
  CheckCircle2,
  Folder,
  ChevronRight,
  CornerLeftUp,
  Check,
  AlertCircle,
  Circle,
  GitBranch,
  RefreshCw,
  Copy,
  ExternalLink,
  FolderOpen,
  Loader2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Project } from '@/types';

// The Select shows the chosen status's label, not its stored value.
const PROJECT_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'planning', label: 'Planning' },
  { value: 'archived', label: 'Archived' },
];

function getField(obj: Record<string, unknown>, snake: string, title: string): string {
  return (obj?.[snake] || obj?.[title] || '') as string;
}

function formatDate(dateStr: string | undefined | null): string {
  if (!dateStr) return 'Never updated';
  const d = new Date(dateStr);
  if (isNaN(d.getTime()) || d.getFullYear() <= 1970) return 'Never updated';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface GitInfo {
  branch?: string;
  status?: 'clean' | 'dirty' | 'not_git' | 'unknown';
  repository_url?: string;
  default_branch?: string;
  changes_count?: number;
}

function GitStatusIndicator({ status }: { status: string }) {
  switch (status) {
    case 'clean':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-green-700 dark:text-green-400 font-medium">
          <CheckCircle2 className="size-3" />
          Clean
        </span>
      );
    case 'dirty':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-yellow-700 dark:text-yellow-400 font-medium">
          <AlertCircle className="size-3" />
          Changes
        </span>
      );
    case 'not_git':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-gray-500 font-medium">
          <XCircle className="size-3" />
          Not a Git repo
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground font-medium">
          <Circle className="size-3" />
          Unknown
        </span>
      );
  }
}

const projectSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  slug: z.string().min(1, 'Slug is required'),
  description: z.string().optional(),
  repository_url: z.string().url('Must be a valid URL').optional().or(z.literal('')),
  status: z.enum(['active', 'archived', 'planning']),
  local_path: z.string().optional().or(z.literal('')),
  default_branch: z.string().optional().or(z.literal('')),
  tech_stack: z.string().optional().or(z.literal('')),
});

type ProjectFormValues = z.infer<typeof projectSchema>;

function ProjectDetailSheet({
  project,
  gitInfo,
  onClose,
  onOpenWorkspace,
  onRefreshGit,
  onDelete,
  isRefreshingGit,
}: {
  project: Project | null;
  gitInfo: GitInfo | null;
  onClose: () => void;
  onOpenWorkspace: (p: Project) => void;
  onRefreshGit: (p: Project) => void;
  onDelete: (id: number) => void;
  isRefreshingGit: boolean;
}) {
  if (!project) return null;

  const rec = project as unknown as Record<string, unknown>;
  const localPath = getField(rec, 'local_path', 'Local Path');
  const repoUrl = getField(rec, 'repository_url', 'Repository URL');
  const defaultBranch = getField(rec, 'default_branch', 'Default Branch');
  const techStack = getField(rec, 'tech_stack', 'Tech Stack');
  const description = getField(rec, 'description', 'Description');

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard`);
  };

  return (
    <Sheet open={!!project} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader className="pb-2">
          <SheetTitle className="text-xl pr-4">{project.name}</SheetTitle>
          <SheetDescription>{project.slug}</SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-5 py-6">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={project.status === 'active' ? 'default' : project.status === 'archived' ? 'secondary' : 'outline'}>
              {project.status}
            </Badge>
            {gitInfo && <GitStatusIndicator status={gitInfo.status || 'unknown'} />}
          </div>

          {description && (
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Description</p>
              <p className="text-sm text-foreground bg-muted/30 p-3 rounded border">{description}</p>
            </div>
          )}

          <div className="space-y-3 border-t pt-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Local Path</p>
              {localPath ? (
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono bg-muted px-2 py-1 rounded flex-1 truncate">{localPath}</code>
                  <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label="Copy the local path" title="Copy the local path" onClick={() => copyToClipboard(localPath, 'Path')}>
                    <Copy className="size-3" />
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground italic">No path configured</p>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Repository URL</p>
              {repoUrl ? (
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono bg-muted px-2 py-1 rounded flex-1 truncate">{repoUrl}</code>
                  <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label="Copy the repository URL" title="Copy the repository URL" onClick={() => copyToClipboard(repoUrl, 'Repository URL')}>
                    <Copy className="size-3" />
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground italic">Not connected</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Default Branch</p>
                <p className="text-sm font-mono flex items-center gap-1.5">
                  <GitBranch className="size-3 text-muted-foreground" />
                  {defaultBranch || gitInfo?.default_branch || 'main'}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Active Branch</p>
                <p className="text-sm font-mono flex items-center gap-1.5">
                  <GitBranch className="size-3 text-primary" />
                  {gitInfo?.branch || defaultBranch || '-'}
                </p>
              </div>
            </div>

            {techStack && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Tech Stack</p>
                <div className="flex flex-wrap gap-1.5">
                  {techStack.split(',').map((tech) => (
                    <Badge key={tech.trim()} variant="secondary" className="text-[10px]">
                      {tech.trim()}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 border-t pt-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Created</p>
                <p className="text-xs text-foreground">{formatDate(project.CreatedAt)}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Updated</p>
                <p className="text-xs text-foreground">{formatDate(project.UpdatedAt)}</p>
              </div>
            </div>
          </div>
        </div>

        <SheetFooter className="flex-col gap-2 border-t pt-4">
          <div className="flex gap-2 w-full">
            {localPath && (
              <Button size="sm" className="flex-1" onClick={() => onOpenWorkspace(project)}>
                <ExternalLink className="size-3.5 mr-1.5" />
                Open in Workspace
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRefreshGit(project)}
              disabled={isRefreshingGit || !localPath}
              title={localPath ? undefined : 'This project has no folder on this computer'}
            >
              <RefreshCw className={`size-3.5 mr-1.5 ${isRefreshingGit ? 'animate-spin' : ''}`} />
              Refresh Git
            </Button>
          </div>
          <div className="flex gap-2 w-full">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => onDelete(project.Id)}
            >
              <Trash2 className="size-3.5 mr-1.5" />
              Delete
            </Button>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export default function ProjectsPage() {
  const hasHydrated = useHasHydrated();
  const router = useRouter();
  const { data, isLoading, error, refetch } = useProjects();
  const { activeProjectId: storedProjectId, setActiveProjectId, openedFolder: storedFolder, openFolder, closeFolder } = useUiStore();
  const activeProjectId = hasHydrated ? storedProjectId : null;
  const openedFolder = hasHydrated ? storedFolder : null;
  const createProject = useCreateProject();
  const deleteProject = useDeleteProject();

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [folderPath, setFolderPath] = useState('');
  const [directories, setDirectories] = useState<string[]>([]);
  const [parentPath, setParentPath] = useState('');
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);

  const [validationStatus, setValidationStatus] = useState<'idle' | 'validating' | 'valid' | 'invalid'>('idle');
  const [validationMsg, setValidationMsg] = useState('');

  const [detailProject, setDetailProject] = useState<Project | null>(null);
  const [gitInfoMap, setGitInfoMap] = useState<Record<number, GitInfo>>({});
  const [refreshingGitId, setRefreshingGitId] = useState<number | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    control,
    reset,
    formState: { errors },
  } = useForm<ProjectFormValues>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(projectSchema as any) as any,
    defaultValues: {
      status: 'active',
      name: '',
      slug: '',
      description: '',
      repository_url: '',
      local_path: '',
      default_branch: '',
      tech_stack: '',
    },
  });

  const localPathValue = useWatch({ control, name: 'local_path' });

  const onSubmit = (values: ProjectFormValues) => {
    createProject.mutate(values, {
      onSuccess: (record) => {
        toast.success('Project created successfully');
        setIsDialogOpen(false);
        reset();
        const id = record?.Id;
        if (!id) return;
        if (activeProjectId && String(id) !== activeProjectId) {
          window.open(`/projects?project=${id}`, `vibeforge-project-${id}`, 'noopener,noreferrer,width=1400,height=900');
          return;
        }
        setActiveProjectId(String(id));
      },
      onError: (err) => {
        toast.error('Failed to create project', {
          description: err.message,
        });
      },
    });
  };

  const handleDelete = async (id: number) => {
    const project = data?.list.find((item) => item.Id === id);
    const path = project ? getField(project as unknown as Record<string, unknown>, 'local_path', 'Local Path') : '';
    // Name exactly what goes with the project; if the count cannot be read, say so rather than guess.
    const counts = await fetch(`/api/projects/${id}/records`).then(async (res) => (res.ok ? (await res.json()).counts as Record<string, number> : undefined)).catch(() => undefined);
    const labels: Record<string, string> = { tasks: 'task', task_plans: 'plan', schedules: 'schedule item', daily_logs: 'daily log', weekly_logs: 'weekly log', agent_runs: 'agent run' };
    const owned = counts ? Object.entries(counts).filter(([, count]) => count > 0).map(([table, count]) => `${count} ${labels[table] ?? table}${count === 1 ? '' : 's'}`) : undefined;
    const detail = owned === undefined
      ? 'Its tasks, plans, schedules, logs and agent runs are removed with it (their number could not be read). Files on disk stay where they are.'
      : owned.length ? `Also removed: ${owned.join(', ')}. Files on disk stay where they are.` : 'It has no tasks, plans, schedules, logs or agent runs. Files on disk stay where they are.';
    const result = await confirmDelete('Delete this project?', detail);
    if (result.isConfirmed) {
      deleteProject.mutate(id, {
        onSuccess: (data) => {
          const removed = Object.values(data?.removed ?? {}).reduce((sum, count) => sum + count, 0);
          toast.success(removed ? `Project deleted with ${removed} related record${removed === 1 ? '' : 's'}` : 'Project deleted');
          if (activeProjectId === String(id)) setActiveProjectId(null);
          if (openedFolder && (openedFolder.projectId === String(id) || (path && openedFolder.path === path))) closeFolder();
          setDetailProject(null);
        },
        onError: (err) => {
          toast.error('Failed to delete project', {
            description: err.message,
          });
        },
      });
    }
  };

  const handleRefreshGit = useCallback(async (project: Project, quiet = false) => {
    const rec = project as unknown as Record<string, unknown>;
    const localPath = getField(rec, 'local_path', 'Local Path');
    if (!localPath) {
      toast.error('No local path configured');
      return;
    }
    setRefreshingGitId(project.Id);
    try {
      const res = await fetch(`/api/git/info?path=${encodeURIComponent(localPath)}`);
      const info = await res.json();
      setGitInfoMap((prev) => ({
        ...prev,
        [project.Id]: {
          branch: info.branch || info.active_branch,
          status: info.status || (info.is_git ? (info.is_dirty ? 'dirty' : 'clean') : 'not_git'),
          repository_url: info.repository_url,
          default_branch: info.default_branch,
          changes_count: info.changes_count,
        },
      }));
      if (!quiet) toast.success('Git status refreshed');
    } catch {
      setGitInfoMap((prev) => ({
        ...prev,
        [project.Id]: { status: 'unknown' },
      }));
      if (!quiet) toast.error('Failed to refresh git status');
    } finally {
      setRefreshingGitId(null);
    }
  }, []);

  const checkedProjects = useRef<Set<number>>(new Set());

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('project');
    if (id) setActiveProjectId(id);
  }, [setActiveProjectId]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('project');
    if (!id || !data?.list) return;
    const project = data.list.find((item) => String(item.Id) === id);
    if (!project) return;
    const rec = project as unknown as Record<string, unknown>;
    const path = getField(rec, 'local_path', 'Local Path');
    const name = getField(rec, 'name', 'Name') || 'Project';
    if (path) openFolder({ path, name, projectId: id });
  }, [data?.list, openFolder]);

  useEffect(() => {
    if (!hasHydrated || !data?.list) return;
    const list = data.list;
    if (list.length === 0) {
      if (activeProjectId) setActiveProjectId(null);
      if (openedFolder && (activeProjectId || openedFolder.projectId)) closeFolder();
      return;
    }
    const requested = new URLSearchParams(window.location.search).get('project');
    const current = list.find((item) => String(item.Id) === (requested || activeProjectId));
    if (!current) {
      const stillOpen = openedFolder && list.some((item) => getField(item as unknown as Record<string, unknown>, 'local_path', 'Local Path') === openedFolder.path);
      if (activeProjectId) setActiveProjectId(null);
      if (openedFolder && !stillOpen && (activeProjectId || openedFolder.projectId)) closeFolder();
      return;
    }
    if (!activeProjectId || (requested && requested !== activeProjectId)) setActiveProjectId(String(current.Id));
    const rec = current as unknown as Record<string, unknown>;
    const path = getField(rec, 'local_path', 'Local Path');
    const name = getField(rec, 'name', 'Name') || 'Project';
    const projectId = String(current.Id);
    if (path && (openedFolder?.path !== path || openedFolder.projectId !== projectId)) openFolder({ path, name, projectId });
  }, [hasHydrated, data?.list, activeProjectId, openedFolder, openFolder, closeFolder, setActiveProjectId]);

  useEffect(() => {
    if (!data?.list?.length) return;
    for (const project of data.list) {
      if (checkedProjects.current.has(project.Id)) continue;
      const path = getField(project as unknown as Record<string, unknown>, 'local_path', 'Local Path');
      if (!path) continue;
      checkedProjects.current.add(project.Id);
      void handleRefreshGit(project, true);
    }
  }, [data?.list, handleRefreshGit]);

  const handleOpenDialog = () => {
    setIsDialogOpen(true);
    setValidationStatus('idle');
    setValidationMsg('');
  };

  const fetchWorkspaceBrowse = async (pathQuery?: string) => {
    setIsLoadingFolders(true);
    try {
      const url = `/api/workspace/browse${pathQuery ? `?path=${encodeURIComponent(pathQuery)}` : ''}`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to fetch directory contents');
      }
      const data = await res.json();
      setFolderPath(data.currentPath);
      setParentPath(data.parentPath);
      setDirectories(data.directories || []);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error loading directory';
      toast.error(message);
    } finally {
      setIsLoadingFolders(false);
    }
  };

  const handleOpenFolderPicker = () => {
    const startPath = localPathValue || '';
    fetchWorkspaceBrowse(startPath);
    setIsFolderPickerOpen(true);
  };

  const handleNavigateFolder = (folderName: string) => {
    const separator = folderPath.includes('/') ? '/' : '\\';
    const cleanPath = folderPath.endsWith(separator) ? folderPath : folderPath + separator;
    fetchWorkspaceBrowse(cleanPath + folderName);
  };

  const handleGoUp = () => {
    if (parentPath && parentPath !== folderPath) {
      fetchWorkspaceBrowse(parentPath);
    }
  };

  const handleSelectFolder = () => {
    setValue('local_path', folderPath);
    setValidationStatus('idle');
    setValidationMsg('');

    const basename = folderPath.split(/[/\\]/).filter(Boolean).pop();
    if (basename) {
      if (!getValues('name')) {
        setValue('name', basename);
        setValue('slug', basename.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
      }
    }

    fetch(`/api/git/info?path=${encodeURIComponent(folderPath)}`)
      .then((res) => res.json())
      .then((gitInfo) => {
        if (gitInfo.repository_url) {
          setValue('repository_url', gitInfo.repository_url);
        }
        if (gitInfo.default_branch) {
          setValue('default_branch', gitInfo.default_branch);
        }
      })
      .catch(() => {});

    setIsFolderPickerOpen(false);
  };

  const handleValidatePath = async () => {
    if (!localPathValue) {
      setValidationStatus('invalid');
      setValidationMsg('Path cannot be empty');
      return;
    }
    setValidationStatus('validating');
    try {
      const res = await fetch(`/api/workspace/browse?path=${encodeURIComponent(localPathValue)}`);
      const data = await res.json();
      if (res.ok) {
        setValidationStatus('valid');
        setValidationMsg('Valid folder path');

        const basename = data.currentPath.split(/[/\\]/).filter(Boolean).pop();
        if (basename) {
          if (!getValues('name')) {
            setValue('name', basename);
            setValue('slug', basename.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
          }
        }
      } else {
        setValidationStatus('invalid');
        setValidationMsg(data.error || 'Invalid directory');
      }
    } catch {
      setValidationStatus('invalid');
      setValidationMsg('Failed to validate path');
    }
  };

  const renderBreadcrumbs = () => {
    const separator = folderPath.includes('/') ? '/' : '\\';
    const parts = folderPath.split(separator).filter(Boolean);
    const isAbsoluteUnix = folderPath.startsWith('/');

    return (
      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground overflow-x-auto pb-2 border-b">
        <Button
          variant="link"
          className="h-auto p-0 text-muted-foreground hover:text-foreground"
          onClick={() => fetchWorkspaceBrowse(isAbsoluteUnix ? '/' : '')}
        >
          Root
        </Button>
        {parts.map((part, index) => {
          const pathSlice = (isAbsoluteUnix ? '/' : '') + parts.slice(0, index + 1).join(separator);
          return (
            <div key={index} className="flex items-center gap-1">
              <ChevronRight className="size-3 flex-shrink-0" />
              <Button
                variant="link"
                className="h-auto p-0 text-muted-foreground hover:text-foreground max-w-[120px] truncate"
                onClick={() => fetchWorkspaceBrowse(pathSlice)}
              >
                {part}
              </Button>
            </div>
          );
        })}
      </div>
    );
  };

  const handleOpenWorkspace = (project: Project) => {
    setActiveProjectId(String(project.Id));
    const rec = project as unknown as Record<string, unknown>;
    const path = getField(rec, 'local_path', 'Local Path');
    const name = getField(rec, 'name', 'Name') || 'Project';
    if (path) openFolder({ path, name, projectId: String(project.Id) });
    router.push('/workspace');
  };

  return (
    <div className="flex flex-1 flex-col p-8 max-w-7xl mx-auto w-full">
      <div className="flex justify-between items-center mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Projects</h1>
          <p className="text-muted-foreground mt-1">Open a project in this window, or open another one in a new window.</p>
        </div>

        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger render={
            <Button onClick={handleOpenDialog}>
              <Plus className="mr-2" />
              New Project
            </Button>
          } />
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Create Project</DialogTitle>
              <DialogDescription>
                Add a new project to your workspace.
              </DialogDescription>
            </DialogHeader>
            <form id="create-project-form" onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-4 max-h-[60vh] overflow-y-auto pr-1">
              <div className="space-y-2 border p-3 rounded-lg bg-muted/20">
                <Label htmlFor="local_path" className="font-semibold text-xs uppercase tracking-wider">Local Workspace Path</Label>
                <div className="flex gap-2">
                  <Input id="local_path" {...register('local_path')} placeholder="C:\projects\my-app" className="flex-1" />
                  <Button type="button" variant="secondary" onClick={handleOpenFolderPicker}>
                    Browse
                  </Button>
                </div>
                <div className="flex items-center justify-between mt-1">
                  <Button type="button" variant="outline" size="sm" onClick={handleValidatePath} className="h-7 text-xs">
                    Validate Path
                  </Button>
                  {validationStatus === 'validating' && (
                    <span className="text-xs text-muted-foreground flex items-center gap-1">
                      <Loader2 className="size-3 animate-spin" /> Checking...
                    </span>
                  )}
                  {validationStatus === 'valid' && (
                    <span className="text-xs text-green-700 dark:text-green-400 flex items-center gap-1">
                      <Check className="size-3" /> {validationMsg}
                    </span>
                  )}
                  {validationStatus === 'invalid' && (
                    <span className="text-xs text-destructive flex items-center gap-1">
                      <AlertCircle className="size-3" /> {validationMsg}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="name">Name</Label>
                <Input id="name" {...register('name')} placeholder="My Awesome Project" />
                {errors.name && <p className="text-sm text-destructive">{errors.name.message}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="slug">Slug</Label>
                <Input id="slug" {...register('slug')} placeholder="my-awesome-project" />
                {errors.slug && <p className="text-sm text-destructive">{errors.slug.message}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">Description (Optional)</Label>
                <Textarea id="description" {...register('description')} placeholder="Brief description of the project" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="repository_url">Repository URL (Optional)</Label>
                <Input id="repository_url" {...register('repository_url')} placeholder="https://github.com/..." />
                {errors.repository_url && <p className="text-sm text-destructive">{errors.repository_url.message}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="default_branch">Default Branch (Optional)</Label>
                  <Input id="default_branch" {...register('default_branch')} placeholder="main" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tech_stack">Tech Stack (Optional)</Label>
                  <Input id="tech_stack" {...register('tech_stack')} placeholder="React, Node.js" />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Status</Label>
                <Controller
                  control={control}
                  name="status"
                  render={({ field }) => (
                    <Select items={PROJECT_STATUSES} value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        {PROJECT_STATUSES.map((status) => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </form>
            <DialogFooter>
              <Button form="create-project-form" type="submit" disabled={createProject.isPending}>
                {createProject.isPending ? 'Creating...' : 'Create Project'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Folder Picker dialog */}
      <Dialog open={isFolderPickerOpen} onOpenChange={setIsFolderPickerOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Browse Workspace Folders</DialogTitle>
            <DialogDescription>
              Select the root folder of your project repository.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            {renderBreadcrumbs()}

            <div className="flex justify-between items-center">
              <Button
                variant="outline"
                size="sm"
                onClick={handleGoUp}
                disabled={!parentPath || parentPath === folderPath}
                title={!parentPath || parentPath === folderPath ? 'This is the top folder' : undefined}
                className="gap-1"
              >
                <CornerLeftUp className="size-3" /> Go Up
              </Button>
              <span className="text-xs text-muted-foreground truncate max-w-[200px]">
                {directories.length} folders
              </span>
            </div>

            <div className="h-64 border rounded-md overflow-y-auto bg-muted/10">
              {isLoadingFolders ? (
                <div className="p-4 space-y-2">
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-6 w-full" />
                </div>
              ) : directories.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  No subfolders found.
                </div>
              ) : (
                <div className="divide-y">
                  {directories.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => handleNavigateFolder(dir)}
                      className="w-full text-left px-3 py-2 hover:bg-muted flex items-center gap-2 text-sm transition-colors"
                    >
                      <Folder className="size-4 text-blue-700 dark:text-blue-400 fill-blue-500" />
                      <span className="truncate">{dir}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsFolderPickerOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSelectFolder}>
              Select This Folder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* The server always renders the skeleton; keep it until hydration ends, or a list that arrived early mismatches it. */}
      {isLoading || !hasHydrated ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="h-48">
              <CardHeader>
                <Skeleton className="h-6 w-2/3 mb-2" />
                <Skeleton className="h-4 w-1/3" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : error ? (
        <div className="p-8 text-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive">
          <p>Error loading projects: {error.message}</p>
          <Button variant="outline" className="mt-4" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      ) : data?.list.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 text-center rounded-lg border border-dashed h-64 bg-muted/20">
          <FolderKanban className="size-12 text-muted-foreground mb-4 opacity-50" />
          <h3 className="text-lg font-medium">{openedFolder ? openedFolder.name : 'No saved projects'}</h3>
          <p className="text-sm text-muted-foreground mt-2 max-w-sm mb-6">
            {openedFolder
              ? `${openedFolder.name} is already open in the workspace. Save it here to attach tasks, plans, and schedules.`
              : 'Save a project when you want tasks, plans, and logs kept. They are stored on this computer unless you choose NocoDB in Settings → Data Storage.'}
          </p>
          <Button onClick={openedFolder ? () => {
            const name = openedFolder.name;
            reset({ status: 'active', name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), description: '', repository_url: '', local_path: openedFolder.path, default_branch: 'main', tech_stack: '' });
            setValidationStatus('idle');
            setValidationMsg('');
            setIsDialogOpen(true);
          } : handleOpenDialog} variant="outline">
            <Plus className="mr-2" />
            {openedFolder ? 'Save open folder' : 'Create project'}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(data?.list ?? []).map((project) => {
            const rec = project as unknown as Record<string, unknown>;
            const name = getField(rec, 'name', 'Name') || 'Untitled project';
            const localPath = getField(rec, 'local_path', 'Local Path');
            const repoUrl = getField(rec, 'repository_url', 'Repository URL');
            const defaultBranch = getField(rec, 'default_branch', 'Default Branch');
            const description = getField(rec, 'description', 'Description');
            const gitInfo = gitInfoMap[project.Id];
            const remote = gitInfo?.repository_url || repoUrl;
            const isActive = activeProjectId === String(project.Id);
            return (
              <Card key={project.Id} className={isActive ? 'ring-2 ring-primary' : ''}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FolderOpen className="size-4 text-primary" />
                      {name}
                    </CardTitle>
                    <Badge variant={project.status === 'archived' ? 'secondary' : 'outline'}>{project.status || 'active'}</Badge>
                  </div>
                  {description && <CardDescription className="line-clamp-2">{description}</CardDescription>}
                </CardHeader>
                <CardContent className="flex flex-col gap-2 pb-4">
                  {localPath && <p className="truncate font-mono text-xs text-muted-foreground">{localPath}</p>}
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <GitBranch className="size-3" />
                    <span className="font-mono">{gitInfo?.branch || defaultBranch || 'main'}</span>
                    {gitInfo && <GitStatusIndicator status={gitInfo.status || 'unknown'} />}
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">{remote || 'No git remote'}</p>
                </CardContent>
                <CardFooter className="flex items-center justify-between gap-2 border-t pt-4">
                  <Button size="sm" disabled={!localPath} title={localPath ? undefined : 'This project has no folder on this computer'} onClick={() => handleOpenWorkspace(project)}>Open</Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => window.open(`/workspace?project=${project.Id}`, `vibeforge-project-${project.Id}`, 'noopener,noreferrer,width=1400,height=900')}
                  >
                    New window
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" aria-label={`Delete ${getField(project as unknown as Record<string, unknown>, 'name', 'Name') || 'project'}`} title="Delete project" onClick={() => handleDelete(project.Id)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      <ProjectDetailSheet
        project={detailProject}
        gitInfo={detailProject ? gitInfoMap[detailProject.Id] || null : null}
        onClose={() => setDetailProject(null)}
        onOpenWorkspace={handleOpenWorkspace}
        onRefreshGit={handleRefreshGit}
        onDelete={handleDelete}
        isRefreshingGit={refreshingGitId === detailProject?.Id}
      />
    </div>
  );
}
