import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { isSealed, migrateFile, openOrKeep, sealFor, secretBoxAvailable, writePrivateFile } from '@/lib/secret-box';

type McpServer = { name: string; env?: Record<string, string> } & Record<string, unknown>;
// P0-SEC-0002: MCP environment values (often API tokens) are sealed at rest and never sent back to the page; the
// page only sees which variables are set.
const mapEnv = (servers: McpServer[], change: (value: string | undefined) => string | undefined) =>
  servers.map((server) => ({ ...server, env: Object.fromEntries(Object.entries(server.env ?? {}).map(([key, value]) => [key, change(String(value)) ?? ''])) }));
const sealEnv = (servers: McpServer[]) => mapEnv(servers, sealFor(MCP_FILE_PATH));
const publicServers = (servers: McpServer[]) => servers.map((server) => ({ ...server, env: Object.fromEntries(Object.keys(server.env ?? {}).map((key) => [key, ''])), envKeys: Object.keys(server.env ?? {}) }));
const save = (config: { servers: McpServer[] }) => writePrivateFile(MCP_FILE_PATH, JSON.stringify({ ...config, servers: sealEnv(config.servers) }, null, 2));

const MCP_FILE_PATH = process.env.VIBEFORGE_MCP_CONFIG_FILE || path.join(/* turbopackIgnore: true */ process.cwd(), '.vibeforge', 'mcp.json');

const DEFAULT_SERVERS = [
  {
    name: "sequential-thinking",
    commandOrUrl: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    env: {},
    status: "Disconnected",
    enabled: true,
  },
];

async function ensureFileExists() {
  let data: string;
  try {
    data = await fs.readFile(MCP_FILE_PATH, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    save({ servers: DEFAULT_SERVERS });
    return;
  }
  // Only a missing file gets the defaults; an unreadable one is reported, never overwritten.
  let config: { servers: McpServer[] };
  try { config = JSON.parse(data); } catch { throw new Error(`The MCP configuration is not valid JSON. Correct or remove ${MCP_FILE_PATH}.`); }
  const missing = DEFAULT_SERVERS.filter((def) => !config.servers.some((server) => server.name === def.name));
  config.servers.unshift(...missing);
  const legacy = secretBoxAvailable() && config.servers.some((server) => Object.values(server.env ?? {}).some((value) => value && !isSealed(value)));
  if (legacy) {
    migrateFile(MCP_FILE_PATH, JSON.stringify({ ...config, servers: sealEnv(config.servers) }, null, 2), (written) =>
      JSON.stringify(mapEnv((JSON.parse(written) as { servers: McpServer[] }).servers, openOrKeep)) === JSON.stringify(mapEnv(config.servers, openOrKeep)));
  } else if (missing.length) save(config);
}

export async function GET() {
  try {
    await ensureFileExists();
    const data = JSON.parse(await fs.readFile(MCP_FILE_PATH, 'utf-8'));
    return NextResponse.json({ ...data, servers: publicServers(data.servers ?? []) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await ensureFileExists();
    const server = await req.json() as McpServer & { commandOrUrl?: string; enabled?: boolean };
    if (!server.name || !server.commandOrUrl) {
      return NextResponse.json({ error: 'Name and command/URL are required' }, { status: 400 });
    }

    const data = await fs.readFile(MCP_FILE_PATH, 'utf-8');
    const config = JSON.parse(data);
    
    // The page never receives saved values, so an empty one for a variable that is already set keeps what is saved.
    const saved = (config.servers as McpServer[]).find((s) => s.name === server.name)?.env ?? {};
    const env = Object.fromEntries(Object.entries(server.env ?? {}).map(([key, value]) => [key, value || saved[key] || '']));
    // Check for duplicates
    config.servers = config.servers.filter((s: { name: string }) => s.name !== server.name);
    config.servers.push({
      name: server.name,
      commandOrUrl: server.commandOrUrl,
      args: server.args || [],
      env,
      status: 'Disconnected',
      enabled: server.enabled !== false,
    });

    save(config);
    return NextResponse.json({ ok: true, servers: publicServers(config.servers) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureFileExists();
    const url = new URL(req.url);
    const name = url.searchParams.get('name');
    if (!name) {
      return NextResponse.json({ error: 'Name parameter is required' }, { status: 400 });
    }

    const data = await fs.readFile(MCP_FILE_PATH, 'utf-8');
    const config = JSON.parse(data);
    config.servers = config.servers.filter((s: { name: string }) => s.name !== name);

    save(config);
    return NextResponse.json({ ok: true, servers: publicServers(config.servers) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
