---
name: security
description: Review auth, secrets, input checks, and logs without printing secret values.
---

# Overview
A security pass for areas marked Locked in `modules.md`, or for any change that touches credentials, auth, or user input.

# When to Use
- Before changing auth, payments, or environment files
- When a review asks whether secrets can leak into logs

# Process
1. Read `modules.md` and the files under review
2. Check that secrets stay in env files and out of logs, chats, and daily logs
3. Check that input is validated before it is stored or executed
4. List each finding with the file and the impact
5. Do not print secret values
6. End with one next action

# Verification
- [ ] No secret value appears in the report
- [ ] Each finding names a file
- [ ] Locked modules stay unchanged
