---
name: audit
description: Inspect the real project and report what is correct, what is risky, and the evidence, without rewriting the code.
---

# Overview
A handoff check. The agent reads the memory bank, looks at the files, and writes findings a later session can trust.

# When to Use
- Before a release or a large change
- When a teammate needs to know the current state
- When a cheaper model will continue the work later

# Process
1. Read `.vibeforge/memory-bank.md`, `modules.md`, and `nextAction.md`
2. Inspect the files that the active task actually touches
3. List what is correct, what is risky, and the evidence (file and behavior)
4. Leave Locked modules unchanged
5. End with one next action in `nextAction.md`

# Verification
- [ ] Findings name a file
- [ ] Locked modules are called out and left alone
- [ ] The next action is a single step
