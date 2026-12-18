'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { 
  BookOpen,
  Layers,
  Ruler,
  Palette,
  Database,
  Workflow,
  CheckSquare,
  Zap,
  LayoutTemplate,
  FileCode,
  ArrowLeft,
  Bot,
  Settings,
  Rocket,
  ScrollText,
  Brain
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownOpenContext, markdownComponents } from '@/components/common/markdown';

const docCategories = [
  { id: 'overview', title: 'Overview', description: 'Vision, roadmap, and product requirements.', icon: BookOpen },
  { id: 'agent', title: 'Agent Guide', description: 'How VibeForge works, agent workflow, memory bank, skills, and MCP setup.', icon: Brain },
  { id: 'architecture', title: 'Architecture', description: 'System design, tech stack, and structure.', icon: Layers },
  { id: 'skills', title: 'Skills', description: 'Specialized agent skill instructions and triggers.', icon: Zap },
  { id: 'ai', title: 'AI & MCP', description: 'AI provider rules, project context, and MCP integration.', icon: Bot },
  { id: 'workflow', title: 'Workflow', description: 'Development lifecycle and AI operating loops.', icon: Workflow },
  { id: 'standards', title: 'Standards', description: 'Coding conventions, DoR, and DoD.', icon: Ruler },
  { id: 'database', title: 'Database', description: 'NocoDB schema and setup guide.', icon: Database },
  { id: 'ui-ux', title: 'UI/UX', description: 'Design guidelines and component patterns.', icon: Palette },
  { id: 'checklists', title: 'Checklists', description: 'Process checklists for agents and devs.', icon: CheckSquare },
  { id: 'templates', title: 'Templates', description: 'Templates for tasks, plans, logs, and ADRs.', icon: LayoutTemplate },
  { id: 'adr', title: 'ADR', description: 'Architecture Decision Records.', icon: FileCode },
  { id: 'prompts', title: 'Prompts', description: 'System prompts for session context.', icon: ScrollText },
  { id: 'setup', title: 'Setup', description: 'Installation, package setup, and project initialization.', icon: Settings },
  { id: 'deployment', title: 'Deployment', description: 'Docker, Traefik, and production deployment.', icon: Rocket },
  { id: 'logging', title: 'Logging', description: 'Logging policy and best practices.', icon: ScrollText },
];

/** The card of a folder in docs/. A folder this list does not know gets its own name as the title. */
function categoryOf(id: string) {
  const title = id.replace(/[-_]+/g, ' ');
  return docCategories.find((entry) => entry.id === id) ?? { id, title: title.charAt(0).toUpperCase() + title.slice(1), description: 'Project documents.', icon: FileCode };
}

/** The category and file of a path like docs/overview/roadmap.md, when the page can show it. */
function docTarget(path: string, categories: string[]) {
  const [, category, filename] = path.match(/^docs\/([\w-]+)\/([^/]+\.md)$/) ?? [];
  return category && categories.includes(category) ? { category, filename } : null;
}

async function readCategory(category: string): Promise<{ files: Array<{ name: string; path: string; content: string }> }> {
  const res = await fetch(`/api/docs?category=${category}`);
  if (!res.ok) throw new Error('Failed to fetch docs');
  return res.json();
}

export default function DocsPage() {
  const queryClient = useQueryClient();
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [activeFile, setActiveFile] = useState<{name: string; path: string; content: string} | null>(null);

  // Which folders exist differs: the packaged app ships only some of the documents.
  const { data: categoryData, isLoading: isLoadingCategories, error: categoryError, refetch: refetchCategories } = useQuery<{ categories: string[] }>({
    queryKey: ['docs-categories'],
    queryFn: async () => {
      const res = await fetch('/api/docs');
      if (!res.ok) throw new Error('The list of documents could not be read.');
      return res.json();
    },
  });
  const available = categoryData?.categories ?? [];
  const order = (id: string) => { const index = docCategories.findIndex((entry) => entry.id === id); return index < 0 ? docCategories.length : index; };
  const categories = [...available].sort((a, b) => order(a) - order(b)).map(categoryOf);

  const { data: filesData, isLoading } = useQuery<{ files: Array<{ name: string; path: string; content: string }> }>({
    queryKey: ['docs', activeCategory],
    queryFn: async () => {
      if (!activeCategory) return { files: [] };
      return readCategory(activeCategory);
    },
    enabled: !!activeCategory,
  });

  const openDoc = async (path: string) => {
    const target = docTarget(path, available);
    if (!target) return;
    const list = await queryClient.fetchQuery({ queryKey: ['docs', target.category], queryFn: () => readCategory(target.category), staleTime: 60_000 }).catch(() => null);
    const file = list?.files.find((entry) => entry.path === path);
    if (!file) { toast.error(`${target.filename} could not be opened`, { description: 'The document is not in this copy of VibeForge.' }); return; }
    setActiveCategory(target.category);
    setActiveFile(file);
  };

  return (
    <div className="flex flex-1 flex-col h-full overflow-hidden">
      <div className="flex justify-between items-end p-8 pb-4 shrink-0 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            {activeCategory && (
              <Button variant="ghost" size="icon" className="-ml-2 h-8 w-8" aria-label="Back to all documentation" title="Back to all documentation" onClick={() => {
                setActiveCategory(null);
                setActiveFile(null);
              }}>
                <ArrowLeft className="size-4" />
              </Button>
            )}
            <h1 className="text-3xl font-bold tracking-tight">Documentation</h1>
          </div>
          <p className="text-muted-foreground mt-1">Browse project documentation and references.</p>
        </div>
      </div>

      <div className="flex-1 overflow-hidden">
        {!activeCategory ? (
          <ScrollArea className="h-full p-8">
            {isLoadingCategories && <LoadingState />}
            {categoryError && <ErrorState message={categoryError.message} onRetry={() => void refetchCategories()} />}
            {categoryData && !categories.length && <EmptyState icon={BookOpen} title="No documents" description="This copy of VibeForge ships without documents." />}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 pb-8">
              {categories.map((category) => {
                const Icon = category.icon;
                return (
                  // A real button around the card, so it can be reached and opened from the keyboard.
                  <button
                    key={category.id}
                    type="button"
                    className="rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setActiveCategory(category.id)}
                  >
                  <Card className="h-full cursor-pointer transition-all hover:shadow-md hover:border-primary/50">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Icon className="size-5" />
                          </div>
                          <div>
                            <CardTitle className="text-base">{category.title}</CardTitle>
                          </div>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">{category.description}</p>
                    </CardContent>
                  </Card>
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        ) : (
          <div className="flex h-full">
            {/* Sidebar with files */}
            <div className="w-64 border-r border-border flex flex-col bg-muted/20 shrink-0">
              <div className="p-4 border-b border-border">
                <h3 className="font-semibold">{activeCategory && categoryOf(activeCategory).title}</h3>
              </div>
              <ScrollArea className="flex-1">
                {isLoading ? (
                  <div className="p-4"><LoadingState /></div>
                ) : filesData?.files?.length === 0 ? (
                  <div className="p-4 text-sm text-muted-foreground">No documents found.</div>
                ) : (
                  <div className="flex flex-col p-2 gap-1">
                    {filesData?.files?.map((file) => (
                      <button
                        key={file.path}
                        aria-current={activeFile?.path === file.path ? 'true' : undefined}
                        className={`break-words text-left px-3 py-2 text-sm rounded-md transition-colors ${
                          activeFile?.path === file.path 
                            ? 'bg-primary/10 text-primary font-medium' 
                            : 'hover:bg-muted text-foreground'
                        }`}
                        onClick={() => setActiveFile(file)}
                      >
                        <span className="capitalize">{file.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </ScrollArea>
            </div>

            {/* Content area */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-background overflow-hidden">
              {activeFile ? (
                <>
                  <div className="px-6 py-4 border-b border-border bg-card shrink-0">
                    <h2 className="text-lg font-semibold capitalize">{activeFile.name}</h2>
                    <p className="text-xs text-muted-foreground font-mono mt-1">{activeFile.path}</p>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto bg-muted/30">
                    <div className="p-8 max-w-4xl mx-auto">
                      <div className="prose prose-sm dark:prose-invert max-w-none break-words prose-code:before:content-none prose-code:after:content-none bg-card text-card-foreground p-8 rounded-lg shadow-sm border">
                        <MarkdownOpenContext.Provider value={{ from: activeFile.path, canOpen: (path) => Boolean(docTarget(path, available)), open: (path) => void openDoc(path) }}>
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                            {activeFile.content}
                          </ReactMarkdown>
                        </MarkdownOpenContext.Provider>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="h-full flex items-center justify-center p-8">
                  <EmptyState
                    icon={BookOpen}
                    title="Select a document"
                    description="Choose a file from the left sidebar to view its content."
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}