---
name: next-action
description: Name the single next move from the memory bank and the daily log board.
---

# Overview
When the plan is crowded, this skill picks one move and writes it to `nextAction.md`.

# When to Use
- Start or end of a session
- After a plan, an audit, or a blocked task

# Process
1. Read `progress.md`, `activeContext.md`, and the daily log task board
2. Continue an in-progress item before starting a new one
3. Reply with one move, why it is next, and which module it touches
4. Write that move to `nextAction.md`

# Verification
- [ ] Only one next move is named
- [ ] The module is Unlocked, or the user asked to open a Locked one
- [ ] `nextAction.md` matches the reply
