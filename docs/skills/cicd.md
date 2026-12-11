---
name: cicd
description: Read the existing build, test, and release path, then name the check that must pass before a release.
---

# Overview
Looks at the pipeline that already exists. It does not invent a production deploy.

# When to Use
- Before changing how the project is built, tested, or released
- When CI is red and the next move is unclear

# Process
1. Read the current scripts, workflows, and `modules.md`
2. Name the check that must pass (typecheck, test, or build)
3. Describe the release path that already exists
4. Propose only the missing check
5. End with one next action

# Verification
- [ ] The report quotes the current script or workflow
- [ ] No production deploy is invented
- [ ] The next action is one check
