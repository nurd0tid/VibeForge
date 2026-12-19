# P0-A11Y-0001 — Windows accessibility audit

Run: 19 December 2026, Electron development app against the isolated E2E server. The audit opened every non-parameterized app route and exercised keyboard focus, visible focus indicators, dialog focus traps, Escape close and focus restoration.

Command:

```text
node scripts/desktop-a11y-audit.mjs <temporary-output-directory>
```

Result: **16 routes; 0 accessible-name issues, 0 focus issues and 0 dialog issues**. The report was generated outside the repository to avoid storing machine-specific temporary paths. This proves the automated keyboard/focus gate on Windows; a real screen-reader pass and packaged-app pass remain open.

Screen-reader follow-up, same Windows host:

- Windows Narrator was launched, but exposed no targetable accessibility window to the automation bridge.
- Windows SDK Inspect.exe was opened against the desktop. Its UI Automation tree was unavailable because Inspect runs at a higher Windows integrity level than the automation helper.
- Therefore this session records the real screen-reader gate as **blocked by host integrity/UI exposure**, not as passed. The automated route audit remains green; Narrator interaction still requires a manually targetable Narrator session or an equal-integrity accessibility harness.
