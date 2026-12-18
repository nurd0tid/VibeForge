'use client';

import { useState } from 'react';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { useTheme } from 'next-themes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Settings, Server, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { confirmDelete } from '@/lib/confirm-delete';
import { DesktopResourceUsage } from './DesktopResourceUsage';
import { DataStorageSection } from './DataStorage';
import { SecretEncryptionSection } from './SecretEncryption';
import { AboutSection } from '@/features/about/AboutSection'; // Track H
import { responseError } from '@/lib/response-error';

interface McpServer {
  name: string;
  commandOrUrl: string;
  args: string[];
  env: Record<string, string>;
  status: string;
  enabled: boolean;
}

export default function SettingsPage() {
  const { resolvedTheme, setTheme } = useTheme();
  const themeReady = useHasHydrated();
  const queryClient = useQueryClient();
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpCommand, setMcpCommand] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpEnv, setMcpEnv] = useState('');

  const { data: mcpData } = useQuery<{ servers: McpServer[] }>({
    queryKey: ['mcp-servers'],
    queryFn: async () => {
      const res = await fetch('/api/mcp');
      if (!res.ok) throw new Error('Failed to fetch MCP config');
      return res.json();
    },
  });

  const mcpServers = mcpData?.servers || [];

  const handleAddMcpServer = async () => {
    if (!mcpName.trim() || !mcpCommand.trim()) {
      toast.error('Name and command/URL are required');
      return;
    }

    let envObj: Record<string, string> = {};
    if (mcpEnv.trim()) {
      try {
        envObj = JSON.parse(mcpEnv);
      } catch {
        toast.error('Env must be valid JSON (e.g. {"KEY":"value"})');
        return;
      }
    }

    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: mcpName.trim(),
          commandOrUrl: mcpCommand.trim(),
          args: mcpArgs.trim() ? mcpArgs.split(' ') : [],
          env: envObj,
        }),
      });
      if (!res.ok) throw await responseError(res, 'Failed to add MCP server');
      toast.success(`MCP server "${mcpName}" added`);
      setMcpName('');
      setMcpCommand('');
      setMcpArgs('');
      setMcpEnv('');
      setShowAddMcp(false);
      queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      toast.error(err.message);
    }
  };

  const handleDeleteMcpServer = async (name: string) => {
    const { isConfirmed } = await confirmDelete(`Remove ${name}?`, 'Agents can no longer use its tools. Its command and settings are removed from this computer.', 'Remove');
    if (!isConfirmed) return;
    try {
      const res = await fetch(`/api/mcp?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
      if (!res.ok) throw await responseError(res, 'Failed to remove MCP server');
      toast.success(`MCP server "${name}" removed`);
      queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      toast.error(err.message);
    }
  };

  const handleToggleMcpServer = async (server: McpServer) => {
    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...server, enabled: !server.enabled }),
      });
      if (!res.ok) throw await responseError(res, 'Failed to update MCP server');
      queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      toast.error(err.message);
    }
  };

  return (
    <div className="flex flex-1 flex-col p-8 max-w-4xl mx-auto w-full gap-6">
      <div className="flex justify-between items-end mb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
          <p className="text-muted-foreground mt-1">Configure your VibeForge workspace.</p>
        </div>
      </div>

      <DesktopResourceUsage />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Settings className="size-5" />
            </div>
            <div>
              <CardTitle>General</CardTitle>
              <CardDescription>Application settings and preferences.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Application name</p>
              <p className="text-sm text-muted-foreground mt-0.5">Shown in the window title and the About section.</p>
            </div>
            <span className="text-sm">VibeForge</span>
          </div>
          
          <Separator />

          <div className="flex items-center justify-between">
            <div>
              <Label id="settings-dark-mode">Dark Mode</Label>
              <p className="text-sm text-muted-foreground mt-0.5">Toggle between light and dark theme.</p>
            </div>
            <Switch
              aria-labelledby="settings-dark-mode"
              checked={themeReady ? resolvedTheme === 'dark' : true}
              onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
            />
          </div>
        </CardContent>
      </Card>

      <DataStorageSection />

      <SecretEncryptionSection />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Server className="size-5" />
            </div>
            <div>
              <CardTitle>MCP Servers</CardTitle>
              <CardDescription>Saved on this machine. VibeForge stores the command, and does not claim the server is running.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {mcpServers.length === 0 && !showAddMcp && (
            <p className="text-sm text-muted-foreground">No MCP servers configured. Add one to extend AI capabilities.</p>
          )}

          {mcpServers.map((server) => (
            <div key={server.name} className="flex items-center justify-between rounded-lg border p-4">
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">{server.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {server.enabled ? 'Saved' : 'Off'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground font-mono mt-1 truncate max-w-[400px]" title={server.commandOrUrl}>{server.commandOrUrl}</p>
                {server.args && server.args.length > 0 && (
                  <p className="text-xs text-muted-foreground mt-0.5">Args: {server.args.join(' ')}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  aria-label={`Use ${server.name}`}
                  checked={server.enabled}
                  onCheckedChange={() => handleToggleMcpServer(server)}
                />
                <button
                  aria-label={`Remove ${server.name}`}
                  title={`Remove ${server.name}`}
                  onClick={() => handleDeleteMcpServer(server.name)}
                  className="text-destructive hover:text-destructive/80 transition-colors p-1"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
          ))}

          {showAddMcp && (
            <div className="rounded-lg border p-4 space-y-3">
              <div className="grid gap-2">
                <Label htmlFor="mcpName" className="text-xs">Server Name</Label>
                <Input
                  id="mcpName"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder="e.g. filesystem"
                  className="h-8 text-sm"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mcpCommand" className="text-xs">Command or URL</Label>
                <Input
                  id="mcpCommand"
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.target.value)}
                  placeholder="e.g. npx -y @modelcontextprotocol/server-filesystem"
                  className="h-8 text-sm"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mcpArgs" className="text-xs">Arguments (space-separated)</Label>
                <Input
                  id="mcpArgs"
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.target.value)}
                  placeholder="e.g. /path/to/project"
                  className="h-8 text-sm"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mcpEnv" className="text-xs">Environment Variables (JSON)</Label>
                <Input
                  id="mcpEnv"
                  value={mcpEnv}
                  onChange={(e) => setMcpEnv(e.target.value)}
                  placeholder='e.g. {"API_KEY":"sk-..."}'
                  className="h-8 text-sm"
                />
              </div>
              <div className="flex gap-2 justify-end">
                <button
                  onClick={() => setShowAddMcp(false)}
                  className="px-3 py-1.5 text-xs rounded border hover:bg-muted transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleAddMcpServer}
                  className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  Add Server
                </button>
              </div>
            </div>
          )}

          {!showAddMcp && (
            <button
              onClick={() => setShowAddMcp(true)}
              className="flex items-center gap-2 text-sm text-primary hover:text-primary/80 transition-colors"
            >
              <Plus className="size-4" />
              Add MCP Server
            </button>
          )}
        </CardContent>
      </Card>

      {/* Track H: About (version, creator credit, license, third-party notices) */}
      <AboutSection />
    </div>
  );
}
