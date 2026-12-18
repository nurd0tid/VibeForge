# Structured Editing

VibeForge uses structured editing to make precise, auditable changes to codebases. Full file rewrites are avoided unless no alternative exists.

---

## Editing Protocol

1. **Read First**: Always inspect the target file using read tools before proposing changes. Blind edits are prohibited.
2. **Use `edit_file`**: All modifications of existing files are executed via the `edit_file` tool, which applies a strict search-and-replace mechanism to locate existing code and substitute it with new code. New files are created with `write_file`. Both produce a reviewable diff.
3. **Minimal Surface Area**: Each edit targets the smallest block of code necessary to accomplish the task. Do not refactor or reformat adjacent lines.
4. **Chesterton's Fence**: Do not remove or rewrite code unless its purpose has been traced and understood.

---

## Diff Viewer

This section absorbs the former `DIFF_VIEWER_RULES.md`.

### Presentation

- When an edit is proposed, an inline diff is rendered directly in the chat interface.
- Removed lines are highlighted in **red** with a leading `-`; added lines are highlighted in **green** with a leading `+`.
- The absolute or relative file path is always displayed in the diff header for traceability.
- Once a tool call succeeds, its accordion collapses by default to keep the focus on active work.
- For complex or structural edits, a side-by-side view is available to compare before and after states.

### Agent constraints for edits

- **Exact match**: The `old_string` passed to `edit_file` must match the target code exactly, including indentation and line endings.
- **Unique context**: Include enough surrounding lines that the match is unique within the file.
- **One change per block**: Group related edits; separate unrelated edits into separate tool calls so diffs stay readable.
- **No invisible edits**: Every change must be visible in the diff. Never propose an edit that makes no functional change.

---

## Approval Modes

| Mode | Behavior |
|------|----------|
| **Auto Approve** | Edits are applied immediately upon generation. |
| **Manual Approve** | The agent pauses execution. The user sees **Apply** and **Reject** buttons on each diff. The agent does not proceed until the user acts. |

Manual Approve mode should be used for destructive or high-risk changes (e.g., schema modifications, provider configuration changes, mass refactors).

---

## Audit Trail

- Every file modification is logged in the agent's activity log.
- This log provides a complete record of which files were touched, what was changed, and during which task or session the change occurred.
- Modified files must also be summarized in the session's Done Declaration (see `DONE_CRITERIA.md`).
