import { createRecord, isNocoDBConfigured, updateRecord } from '@/lib/nocodb';
import { getProviderLocalConfig, resolveApiKey } from '@/lib/local-config';
import { getProvider } from '@/lib/providers';
import { getField, TASK_FIELD_MAP, SCHEDULE_FIELD_MAP, toNocoDBFields } from '@/lib/nocodb-fields';
import { requiresApproval } from '@/lib/agent-approval';
import { requestAgentApproval } from '@/lib/pending-agent-approval';
import { applyAgentFileEdit } from '@/lib/agent-file-edit';
import { parseToolCalls, readStreamWithEmit } from '@/lib/agent-stream';
import type { Provider } from '@/types';
import fs from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';
import { setTimeout as delay } from 'timers/promises';

function runAgentCommand(command: string, cwd: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const env = { ...process.env };
  delete env.PORT;
  const isWindows = process.platform === 'win32';
  const child = spawn(command, { cwd, env, shell: true, detached: !isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => {
    if (!child.pid) return;
    if (isWindows) {
      const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      taskkill.once('error', () => child.kill());
      taskkill.unref();
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
  };

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      stop();
    }, 15000);
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(0, 4000); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(0, 4000); });
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('close', (code) => {
      cleanup();
      if (signal.aborted) reject(signal.reason);
      else if (timedOut) reject(new Error('Command timed out after 15 seconds.'));
      else if (code !== 0) reject(new Error(`Command failed (exit code ${code})${stderr ? `\n${stderr}` : ''}`));
      else resolve((stdout + (stderr ? `\nSTDERR: ${stderr}` : '')).slice(0, 4000) || '(no output)');
    });
  });
}

let _debugLogPath: string | null = null;
async function debugLog(workspaceRoot: string, ...args: unknown[]) {
  try {
    if (!_debugLogPath) {
      const logDir = path.resolve(workspaceRoot || process.cwd(), '.vibeforge/agent-logs');
      await fs.mkdir(logDir, { recursive: true });
      _debugLogPath = path.join(logDir, 'chat_debug.log');
    }
    const ts = new Date().toISOString();
    const msg = args.map(a => typeof a === 'string' ? a : JSON.stringify(a, null, 2)).join(' ');
    await fs.appendFile(_debugLogPath, `[${ts}] ${msg}\n`, 'utf-8');
  } catch {}
}

async function executeTool(name: string, args: Record<string, string>, projectRoot: string, activeProjectId: string | null, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const resolve = (p: string) => path.resolve(projectRoot, p.replace(/^\//, ''));

  switch (name) {
    case 'list_directory': {
      try {
        const target = resolve(args.path || '.');
        const entries = await fs.readdir(target, { withFileTypes: true });
        return entries.map((e) => `${e.isDirectory() ? '[DIR]' : '[FILE]'} ${e.name}`).join('\n') || '(empty)';
      } catch (e: unknown) { return `Error: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'read_file': {
      try {
        const filePath = resolve(args.path);
        const content = await fs.readFile(filePath, { encoding: 'utf-8', signal });
        return content.length > 6000 ? content.slice(0, 6000) + '\n...(truncated)' : content;
      } catch (e: unknown) { return `Error: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'run_command': {
      try {
        return await runAgentCommand(args.command, projectRoot, signal);
      } catch (e: unknown) { return `Error: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'memory_list': {
      try {
        const memoryPath = path.resolve(projectRoot, '.vibeforge/memory-bank');
        const entries = await fs.readdir(memoryPath, { withFileTypes: true });
        return entries.map((e) => e.name).join('\n') || '(empty memory bank)';
      } catch (e: unknown) { return `Error reading memory bank: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'memory_read': {
      try {
        const filePath = path.resolve(projectRoot, `.vibeforge/memory-bank/${args.file.replace(/^\//, '')}`);
        if (!filePath.startsWith(path.resolve(projectRoot, '.vibeforge/memory-bank'))) {
          return 'Error: Invalid memory bank file path';
        }
        const content = await fs.readFile(filePath, { encoding: 'utf-8', signal });
        return content.length > 8000 ? content.slice(0, 8000) + '\n...(truncated)' : content;
      } catch (e: unknown) { return `Error reading memory file: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'memory_write': {
      try {
        const filePath = path.resolve(projectRoot, `.vibeforge/memory-bank/${args.file.replace(/^\//, '')}`);
        if (!filePath.startsWith(path.resolve(projectRoot, '.vibeforge/memory-bank'))) {
          return 'Error: Invalid memory bank file path';
        }
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        signal.throwIfAborted();
        await fs.writeFile(filePath, args.content, 'utf-8');
        return `Successfully wrote to memory file ${args.file}`;
      } catch (e: unknown) { return `Error writing memory file: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'nocodb_create_task': {
      try {
        const resolvedProjectId = Number(args.project_id || activeProjectId || '1');
        const rawTask = {
          project_id: resolvedProjectId,
          title: args.title,
          description: args.description || '',
          status: args.status || 'todo',
          priority: args.priority || 'medium',
          type: args.type || 'feature',
          estimate_days: args.estimate_days ? Number(args.estimate_days) : null,
          estimate_hours: args.estimate_hours ? Number(args.estimate_hours) : null,
          acceptance_criteria: args.acceptance_criteria || ''
        };
        const recordData = toNocoDBFields(rawTask, TASK_FIELD_MAP);
        const result = await createRecord<{ Id?: number }>('tasks', recordData, signal);
        return `Successfully created NocoDB Task record (ID: ${result.Id || 'unknown'}, Project ID: ${resolvedProjectId})`;
      } catch (e: unknown) { return `Error creating NocoDB task: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'nocodb_create_schedule': {
      try {
        const resolvedProjectId = Number(args.project_id || activeProjectId || '1');
        const rawSchedule = {
          project_id: resolvedProjectId,
          title: args.title || args.name,
          description: args.description || '',
          expected_output: args.expected_output || '',
          scheduled_date: args.scheduled_date || '',
          day_index: args.day_index ? Number(args.day_index) : 1,
          status: args.status || 'planned',
        };
        const recordData = toNocoDBFields(rawSchedule, SCHEDULE_FIELD_MAP);
        const result = await createRecord<{ Id?: number }>('schedules', recordData, signal);
        return `Successfully created Schedule item (ID: ${result.Id || 'unknown'}, Title: "${rawSchedule.title}", Project ID: ${resolvedProjectId})`;
      } catch (e: unknown) { return `Error creating NocoDB schedule: ${e instanceof Error ? e.message : String(e)}`; }
    }
    case 'open_preview': {
      const raw = (args.url || '').trim();
      if (!raw) return 'Browser control is waiting for the user to press Run.';
      try {
        const url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          return 'Error: preview URL must be http or https.';
        }
        return `The workspace browser was asked to open ${url.toString()}.`;
      } catch {
        return 'Error: preview URL is not valid.';
      }
    }
    default: return `Unknown tool: ${name}`;
  }
}

export async function POST(req: Request) {
  try {
    const { messages, providerId, model, skill, projectPath, projectId, mode: requestedMode, approval } = await req.json();
    const approvalMode = approval === 'manual' ? 'manual' : 'auto';
    const chatMode = requestedMode === 'plan' || requestedMode === 'ask' || requestedMode === 'debug' ? requestedMode : 'agent';

    if (!providerId) {
      return new Response(JSON.stringify({ error: 'No providerId specified' }), { status: 400 });
    }

    let provider: Provider | null = null;
    try {
      provider = await getProvider(Number(providerId));
    } catch {
      return new Response(JSON.stringify({ error: 'Provider not found' }), { status: 404 });
    }

    const rec = provider as unknown as Record<string, unknown>;
    const localConfig = getProviderLocalConfig(provider.Id) || {};
    const mode = localConfig.apiKeyMode || 'direct-local';
    const envName = localConfig.apiKeyEnvName || '';
    const apiKey = resolveApiKey(provider.Id, mode, envName, localConfig.directApiKey);
    if (!apiKey && mode !== 'none') {
      return new Response(JSON.stringify({ error: 'API Key not configured' }), { status: 401 });
    }

    const baseUrl = (getField(rec, 'base_url', 'Base URL') || 'https://api.openai.com/v1').replace(/\/$/, '');
    const targetModel = model || getField(rec, 'default_model', 'Default Model') || 'gpt-4o';
    const maxOutputTokensRaw = Number(getField(rec, 'max_output_tokens', 'Max Output Tokens') || -1);
    const contextWindowRaw = Number(getField(rec, 'context_window', 'Context Window') || 0);
    const url = `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };

    const workspaceRoot = projectPath || process.cwd();

    // Load memory bank from project if it exists
    let memoryBank = '';
    try {
      const mbPath = path.join(workspaceRoot, '.vibeforge', 'memory-bank.md');
      memoryBank = await fs.readFile(mbPath, 'utf-8').catch(() => '');
    } catch {}

    const SYSTEM_PROMPT = `You are VibeForge AI Agent — a powerful coding assistant with filesystem access tools.

PROJECT ROOT: ${workspaceRoot}
${memoryBank ? `\nPROJECT MEMORY:\n${memoryBank.slice(0, 2000)}\n` : ''}
${skill ? `CURRENT SKILL: ${skill}\n` : ''}

TOOLS AVAILABLE (use these to interact with the project):

1. list_directory — List files in a directory
   Format: <tool_use><name>list_directory</name><args>{"path": "."}</args></tool_use>

2. read_file — Read file contents
   Format: <tool_use><name>read_file</name><args>{"path": "src/app/page.tsx"}</args></tool_use>

3. edit_file — Edit a file (search & replace)
   Format: <tool_use><name>edit_file</name><args>{"path": "file.ts", "old_string": "old", "new_string": "new"}</args></tool_use>

4. write_file — Create a new file from scratch
   Format: <tool_use><name>write_file</name><args>{"path": "new-file.md", "content": "# Title\nNew content here"}</args></tool_use>

5. run_command — Run a shell command
   Format: <tool_use><name>run_command</name><args>{"command": "pnpm build"}</args></tool_use>

6. memory_list — List all files in the project memory bank (.vibeforge/memory-bank/)
   Format: <tool_use><name>memory_list</name><args>{}</args></tool_use>

7. memory_read — Read a specific memory bank file
   Format: <tool_use><name>memory_read</name><args>{"file": "activeContext.md"}</args></tool_use>

8. memory_write — Write or update a memory bank file
   Format: <tool_use><name>memory_write</name><args>{"file": "activeContext.md", "content": "## Current Focus\\n..."}</args></tool_use>

9. nocodb_create_task — Create a task record in NocoDB (persists to the Kanban /tasks page)
   Args: title (required), description, status (todo/in-progress/done/backlog), priority (low/medium/high/critical), type (feature/bug/chore), estimate_hours, estimate_days, acceptance_criteria, project_id
   Format: <tool_use><name>nocodb_create_task</name><args>{"title": "Implement auth", "description": "...", "status": "todo", "priority": "high", "type": "feature", "estimate_hours": "4", "acceptance_criteria": "..."}</args></tool_use>

10. nocodb_create_schedule — Create a schedule record in NocoDB (persists to the /schedule page)
    Args: title (required), description, expected_output, scheduled_date (ISO date e.g. "2026-07-06"), day_index (number e.g. 1), status ("planned"/"in_progress"/"done"), project_id
    Format: <tool_use><name>nocodb_create_schedule</name><args>{"title": "Implement core layout", "description": "...", "expected_output": "sidebar and header rendered", "day_index": 1, "status": "planned"}</args></tool_use>

11. open_preview — Open a page in the in-app browser (the preview pane beside the chat). Use this when the user asks to open, preview, or check a running app. This does not control the operating system.
    Format: <tool_use><name>open_preview</name><args>{"url": "http://localhost:3000"}</args></tool_use>

RULES:
- YOU MUST USE TOOLS to interact with files. NEVER guess or make up file contents from memory.
- ALWAYS use read_file to read actual file contents. ALWAYS use list_directory to explore folders.
- ALWAYS read memory bank before starting work: run memory_list then memory_read for relevant files.
- After completing any task: run memory_write to update activeContext.md, progress.md, nextAction.md, and updateLog.md. Append one session to dailyLog.md. Never rewrite older sessions.

PROJECT BRAIN:
- .vibeforge/memory-bank.md is the project brain. Read it before edits so a later session, or a cheaper model, still understands the project.
- nextAction.md holds one next move. modules.md marks each area Unlocked or Locked. Leave Locked modules alone unless the user asks to open them.
- dailyLog.md is append-only: a task board (Done, In Progress, Blocked, Pending) and a new session at the bottom.
- All paths are relative to project root.
- After tool results, continue reasoning and answer the user.
- Prefer memory_read over read_file for .vibeforge/memory-bank files.
- If user types UMB, update memory, or sync memory: update all relevant memory files.
- When you need to create a file, use write_file tool. When you need to edit, use edit_file tool.
- CRITICAL: You MUST output <tool_use> blocks in the SAME response as your reasoning. Do NOT just describe what you will do — actually output the tool call XML. If you say "I will read the file", you must ALSO include <tool_use><name>read_file</name><args>{"path":"..."}</args></tool_use> in the same message. Never end a response with only text describing intent to use a tool without the actual <tool_use> block.

SKILL INSTRUCTIONS:
${skill === 'create-task' ? `
## SKILL: create-task
You are in task creation mode. When the user references a file with #file.md or provides a plan/epic/description:
1. Use read_file to read the referenced file (if one is mentioned).
2. Parse and break it down into atomic tasks (max 4 hours each, ≤ one logical unit of work).
3. For each task, call nocodb_create_task with: title, description, type (feature/bug/chore), priority (low/medium/high), status="todo", estimate_hours, and acceptance_criteria.
4. After all tasks are saved, summarize what was created (task count, titles, NocoDB IDs).
5. Tell the user to check the /tasks Kanban board to see the newly created tasks.
` : ''}
${skill === 'schedule' ? `
## SKILL: schedule
You are in schedule creation mode. When the user references a file with #file.md or provides a plan:
1. Use read_file to read the referenced file (if one is mentioned).
2. Analyze the content and identify milestones, phases, and time-boxed work.
3. Assign day indexes (Day 1, Day 2, etc.) or calendar dates to each item.
4. For each schedule item, call nocodb_create_schedule with: title, description, expected_output, day_index (number), status="planned".
5. After all schedules are saved, summarize what was created (count, titles, NocoDB IDs).
6. Tell the user to check the /schedule page to see the newly created schedule items.
` : ''}
${chatMode === 'plan' ? `
## MODE: PLAN
Planning only. You may read the project with list_directory, read_file, memory_list, and memory_read, and you may open the in-app browser with open_preview.
Do not edit files, create files, run commands, or write to NocoDB.
Finish with a markdown plan the user can edit: Objective, numbered Steps, Files, and Risks. Do not start the work.
` : ''}
${chatMode === 'ask' ? `
## MODE: ASK
Answer the question from the codebase. You may read files. Do not edit files, create files, or run commands.
` : ''}
${chatMode === 'debug' ? `
## MODE: DEBUG
This is a debug session. Find the failure before changing code. Read the files involved, run the failing command with run_command, and quote the error in the chat. Then make the smallest edit that fixes it and run the command again. Open the in-app browser with open_preview when the bug is visible on a page.
` : ''}
${skill === 'planning' || chatMode === 'plan' ? `
## SKILL: planning
You are in planning mode. Your job is to take an objective and generate a structured, actionable development plan.
1. Read the memory bank (memory_list + relevant memory_read) to understand project context.
2. Clarify scope based on the objective.
3. Break work into phases (Phase 1: Data layer, Phase 2: UI, Phase 3: Tests).
4. Break each phase into atomic tasks (max 4 hours each) with effort estimates (S/M/L).
5. Identify dependencies and blockers.
6. Finish with a markdown plan the user can edit before any files change:
## Objective
## Steps
1. One concrete step per line.
## Files
## Risks
7. Stop after the plan. The user edits it, then chooses Build.
` : ''}
${skill === 'daily-log' ? `
## SKILL: daily-log
Append one session to .vibeforge/memory-bank/dailyLog.md. Update only status labels and checkboxes on the task board. Do not delete board lines or rewrite older sessions. Record what changed, the evidence, blockers, and the single next action. Then memory_write nextAction.md.
` : ''}
${skill === 'audit' ? `
## SKILL: audit
Read the memory bank, then inspect the real files. Report what is correct, what is risky, and the evidence (file and behavior). Do not rewrite the project. End with one next action and say which modules stay Locked.
` : ''}
${skill === 'security' ? `
## SKILL: security
Review auth, secrets, input checks, and logs. Never print secret values. List each finding with the file and the impact. Do not change Locked modules. End with one next action.
` : ''}
${skill === 'cicd' ? `
## SKILL: cicd
Read the existing build, test, and deploy files before proposing a pipeline. Describe the check that must pass before a release. Do not invent a deploy to production. End with one next action.
` : ''}
${skill === 'api' ? `
## SKILL: api
Read the current routes and data shape first. Propose the contract (method, path, input, output, errors) before writing code. Keep the change small and name the files you will touch.
` : ''}
${skill === 'next-action' ? `
## SKILL: next-action
Read progress.md, activeContext.md, and the daily log task board. Reply with one concrete next move, why it is next, and which module it touches. Write that move to nextAction.md.
` : ''}

When you need to use a tool, output the <tool_use> block. The system will execute it and return the result.`;

    const disconnect = new AbortController();
    const signal = AbortSignal.any([req.signal, disconnect.signal]);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        let runId: number | null = null;
        const emit = (event: string, data: unknown) => {
          if (closed || signal.aborted) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            closed = true;
          }
        };

        try {
          signal.throwIfAborted();
          if (isNocoDBConfigured()) {
            try {
              const runRecord = await createRecord<{ Id: number } & Record<string, unknown>>('agent_runs', {
                'Agent Name': 'VibeForge AI',
                ...(provider.Id > 0 && { 'Provider ID': provider.Id }),
                'Model': targetModel,
                'Skill': skill || 'chat',
                'Status': 'running',
                'Started At': new Date().toISOString(),
                'Input Summary': messages[messages.length - 1]?.content?.slice(0, 300) || '',
              });
              runId = runRecord.Id;
            } catch (e) { console.error('Failed to log agent run:', e); }
          }
          signal.throwIfAborted();
          const chatMessages: Array<{ role: string; content: string }> = [
            { role: 'system', content: SYSTEM_PROMPT },
            ...messages.map((m: any) => {
              let textContent = m.content || '';
              
              // If there are steps, reconstruct the XML representation of thoughts and tools
              // so the LLM remembers its actions across refreshes/subsequent turns.
              if (m.steps && m.steps.length > 0) {
                const stepParts: string[] = [];
                m.steps.forEach((step: any) => {
                  if (step.type === 'thought' && step.text) {
                    stepParts.push(step.text);
                  } else if (step.type === 'tool_call') {
                    stepParts.push(`<tool_use><name>${step.toolName}</name><args>${JSON.stringify(step.toolArgs || {})}</args></tool_use>`);
                    if (step.toolOutput) {
                      stepParts.push(`<tool_result><name>${step.toolName}</name><result>${step.toolOutput}</result></tool_result>`);
                    }
                  }
                });
                if (stepParts.length > 0) {
                  textContent = stepParts.join('\n\n') + (textContent ? `\n\n${textContent}` : '');
                }
              }

              return {
                role: m.role === 'assistant' ? 'assistant' : 'user',
                content: textContent,
              };
            }).filter((m: { role: string; content: string }) => m.content.trim()),
          ];

          const MAX_ITERATIONS = 8;
          const MAX_RETRIES = 2;
          let iteration = 0;
          let fullOutputText = '';
          let totalInputTokens = 0;
          let totalOutputTokens = 0;
          const readOnlyTools = new Set(['list_directory', 'read_file', 'memory_list', 'memory_read', 'open_preview']);
          const canChangeProject = chatMode === 'agent' || chatMode === 'debug';

          await debugLog(workspaceRoot, '>>> STARTING AGENT LOOP', { runId, skill });

          while (iteration < MAX_ITERATIONS) {
            signal.throwIfAborted();
            iteration++;
            emit('iteration', {});
            await debugLog(workspaceRoot, `--- Iteration ${iteration} started ---`);

            // Build request body — omit max_tokens if -1 or 0 (= unlimited / provider default)
            const requestBody: Record<string, unknown> = {
              model: targetModel,
              messages: chatMessages,
              stream: true,
            };
            if (maxOutputTokensRaw > 0) {
              requestBody.max_tokens = maxOutputTokensRaw;
            }

            // Retry network errors up to MAX_RETRIES times
            let llmRes: Response | null = null;
            let lastFetchError: string = '';
            for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
              try {
                llmRes = await fetch(url, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify(requestBody),
                  signal,
                });
                lastFetchError = '';
                break; // success
              } catch (fetchErr: unknown) {
                signal.throwIfAborted();
                lastFetchError = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
                const isRetriable = lastFetchError === 'fetch failed' || lastFetchError.includes('ECONNREFUSED') || lastFetchError.includes('ETIMEDOUT');
                if (!isRetriable || attempt >= MAX_RETRIES) throw fetchErr;
                // Wait 2s before retrying
                await delay(2000, undefined, { signal });
                emit('content', { delta: '' }); // keep connection alive
              }
            }

            if (!llmRes) break; // should not happen but guard against null

            if (!llmRes.ok) {
              const errText = await llmRes.text();
              throw new Error(`Provider Error: ${llmRes.status} — ${errText.slice(0, 300)}`);
            }

            if (!llmRes.body) {
              throw new Error('The provider did not return a response body.');
            }

            const streamRes = await readStreamWithEmit(llmRes.body, (delta) => emit('content_stream', { delta }));
            signal.throwIfAborted();
            const responseText = streamRes.fullText;
            await debugLog(workspaceRoot, `Iter ${iteration}: responseText length=${responseText.length}, snippet="${responseText.slice(0, 200)}"...`);
            
            if (!responseText.trim()) {
              await debugLog(workspaceRoot, `Iter ${iteration}: EMPTY RESPONSE — chatMessages.length=${chatMessages.length}`);
              // Empty response from LLM — could be context too long, provider throttling, or bad format
              // Add a status update and try one more time with shorter context
              if (chatMessages.length > 10) {
                // Trim old tool results to reduce context size, keep first 3 and last 5 messages
                const systemMsg = chatMessages[0];
                const trimmed = [...chatMessages.slice(0, 4), ...chatMessages.slice(-3)];
                chatMessages.length = 0;
                chatMessages.push(systemMsg, ...trimmed.slice(1));
                emit('thought', { text: 'Context too long, trimming and retrying...' });
                continue; // retry the loop with smaller context
              }
              emit('content', { delta: `\n\n_The AI returned no response. The context may be too long for this model. Try using /compact to reduce context._` });
              break;
            }
            
            if (streamRes.usage) {
              totalInputTokens += streamRes.usage.prompt_tokens || 0;
              totalOutputTokens += streamRes.usage.completion_tokens || 0;
              emit('usage', { used: streamRes.usage.prompt_tokens, total: streamRes.usage.total_tokens });
            }

            const toolCalls = parseToolCalls(responseText);
            const text = responseText
              .replace(/<tool_use>[\s\S]*?<\/tool_use>/g, '')
              .replace(/<tool_result>[\s\S]*?<\/tool_result>/g, '')
              .replace(/```tool[\s\S]*?```/g, '')
              .trim();
            emit('content', { delta: text, replaceIteration: true });

            if (toolCalls.length === 0) {
              const toolRequiredSkills = ['create-task', 'schedule', 'planning', 'task-play-workflow'];
              if (iteration === 1 && toolRequiredSkills.includes(skill)) {
                chatMessages.push(
                  { role: 'assistant', content: responseText },
                  { role: 'user', content: 'Read the relevant project files with tools before answering.' },
                );
                continue;
              }
              fullOutputText = text;
              break;
            }

            chatMessages.push({ role: 'assistant', content: responseText });
            const toolResultParts: string[] = [];
            for (const [index, { name, args }] of toolCalls.entries()) {
              signal.throwIfAborted();
              const id = `call_${iteration}_${index}`;
              const blocked = !canChangeProject && !readOnlyTools.has(name);
              const approval = !blocked && requiresApproval(approvalMode, name)
                ? requestAgentApproval(signal)
                : undefined;
              emit('tool_call', { id, name, args, approvalId: approval?.id });

              let output: string;
              let fileChange;
              let isError = blocked;
              let skipped = false;
              try {
                if (blocked) {
                  output = `Blocked: ${name} is disabled in ${chatMode} mode.`;
                } else if (approval && !await approval.decision) {
                  skipped = true;
                  output = 'Skipped by the user.';
                } else if (name === 'edit_file' || name === 'write_file') {
                  if (approval) emit('tool_running', { id, name });
                  fileChange = await applyAgentFileEdit(workspaceRoot, name, args, signal);
                  output = `${fileChange.before === null ? 'Created' : 'Edited'} ${args.path}`;
                } else {
                  if (approval) emit('tool_running', { id, name });
                  output = await executeTool(name, args, workspaceRoot, projectId, signal);
                  isError = /^Error\b/.test(output);
                }
              } catch (error) {
                signal.throwIfAborted();
                output = `Error: ${error instanceof Error ? error.message : String(error)}`;
                isError = true;
              }
              // A write that already completed is included in the result for review.
              emit('tool_result', { id, name, output: output.slice(0, 2000), isError, skipped, fileChange });
              signal.throwIfAborted();
              toolResultParts.push(`<tool_result>\n<name>${name}</name>\n<result>${output}</result>\n</tool_result>`);
            }

            if (toolResultParts.length > 0) {
              await debugLog(workspaceRoot, `Iter ${iteration}: user message pushed containing ${toolResultParts.length} tool results`);
              chatMessages.push({
                role: 'user',
                content: toolResultParts.join('\n\n'),
              });
            }
          }

          await debugLog(workspaceRoot, `>>> LOOP FINISHED: iterations=${iteration}`);
          signal.throwIfAborted();

          if (runId) {
            try { await updateRecord('agent_runs', runId, {
              'Status': 'completed',
              'Finished At': new Date().toISOString(),
              'Output Summary': (fullOutputText || '').slice(0, 300),
              'Input Tokens': totalInputTokens,
              'Output Tokens': totalOutputTokens,
            }); } catch {}
          }

          emit('done', {});
          await debugLog(workspaceRoot, '>>> emit(done) sent OK');
        } catch (e: unknown) {
          if (signal.aborted) {
            if (runId) {
              await updateRecord('agent_runs', runId, {
                'Status': 'cancelled',
                'Finished At': new Date().toISOString(),
              }).catch(() => {});
            }
            return;
          }
          const rawMsg = e instanceof Error ? e.message : String(e);
          await debugLog(workspaceRoot, '>>> CAUGHT ERROR:', rawMsg, e instanceof Error ? e.stack : '');
          
          try {
            const logDir = path.resolve(workspaceRoot, '.vibeforge/agent-logs');
            await fs.mkdir(logDir, { recursive: true });
            const logPath = path.join(logDir, 'chat_error.log');
            const logData = {
              timestamp: new Date().toISOString(),
              error: e instanceof Error ? { message: e.message, stack: e.stack } : String(e),
              lastMessages: messages.slice(-2),
            };
            await fs.appendFile(logPath, JSON.stringify(logData, null, 2) + '\n\n', 'utf-8');
          } catch (logErr) {
            console.error('Failed to write chat_error.log', logErr);
          }

          const isNetworkError = rawMsg === 'fetch failed' || rawMsg.includes('ECONNREFUSED') || rawMsg.includes('ENOTFOUND') || rawMsg.includes('network');
          const msg = isNetworkError 
            ? `Cannot connect to provider at ${url}. Check if the Base URL is correct and the server is reachable.`
            : rawMsg;
          if (runId) {
            try { await updateRecord('agent_runs', runId, {
              'Status': 'failed',
              'Finished At': new Date().toISOString(),
              'Error Message': msg.slice(0, 200),
            }); } catch {}
          }
          emit('error', { message: msg });
          emit('done', {});
        } finally {
          closed = true;
          try { controller.close(); } catch {}
        }
      },
      cancel(reason) {
        disconnect.abort(reason);
      },
    });

    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
}
