# Vibe Coding with VibeForge

This is the guide for a person using VibeForge for the first time, and for any AI that later opens the same project. The app can be used before NocoDB is connected. Projects, tasks, plans, schedules, and logs start saving after Settings has a working NocoDB base.

## First session

1. Open VibeForge. On a Mac or Windows install, double-click the app. On a checkout of this repo, run `pnpm dev` and open `http://localhost:3456`.
2. Go to **Providers** and connect one model. Use **Test Connection**. The name you save is the name shown in the workspace.
3. Open **Workspace**. Choose **Agent** to let it edit files, **Plan** to think without writing, or **Ask** to read and explain.
4. Pick the project folder in the explorer before asking for file changes. Without a folder, the agent has nothing local to edit.
5. Type `/init-memory` once in that project. That writes the memory bank under `.vibeforge/` so the next session, or a cheaper model, still knows the project.

## How to keep the work tidy

Say one outcome per message. A useful prompt names the folder, the behavior you want, and how you will know it worked.

| Mode | What it is allowed to do |
|------|--------------------------|
| Agent | Read, edit, and run commands in the selected project |
| Plan | Read and propose. It does not write files |
| Ask | Read and answer. It does not write files |

After a plan looks right, press **Build** on the plan card. Review the red and green diff before you keep a change.

Keep a single next step in `.vibeforge/nextAction.md`. Locked areas belong in `.vibeforge/modules.md`. Append the day's work to `.vibeforge/dailyLog.md`. Do not rewrite older log entries.

When NocoDB is connected, `@create-task` and `@schedule` turn a plan into the Tasks board and the Schedule page. `@audit`, `@security`, `@cicd`, and `@api` are the passes to ask for before calling a feature finished.

## Security for vibe coders

Most accidents are ordinary: a key pasted into chat, a file committed, or a command accepted without reading it.

- Do not paste API keys, tokens, passwords, or the contents of `.env.local` into the chat. Connect a provider in **Providers**. Save the NocoDB token in **Settings**. The settings screen never sends the token back to the browser.
- Do not commit `.env`, `.env.local`, or `.vibeforge/providers.json`.
- Read the diff. Green lines are additions. If a change touches login, payments, or environment files, switch to Plan and ask for `@security` before building.
- If a command deletes files, changes git history, or installs a package you did not ask for, stop it.
- The in-app browser opens a page you approve with **Run**. Skip leaves it closed.
- Updates come from this project's GitHub Releases. **VibeForge → Check for Updates** downloads that release. Do not install a copy from a link someone sent you in chat.
- If a key was pasted into a chat, a screenshot, or a commit, treat it as public. Create a new key and delete the old one. Do not "hide" it by editing the chat.

## What an AI should read in a project

1. `AGENTS.md` in that project, when it exists
2. `.vibeforge/memory-bank.md`
3. `.vibeforge/nextAction.md`
4. `.vibeforge/modules.md`
5. The newest section of `.vibeforge/dailyLog.md`

Those files are the project's memory. They matter more than the chat transcript, because the transcript is not shared with the next model.
