# ACC-0001 — finance design rebuilt in Design Studio (Windows 11 x64)

Run: 19 December 2026, Electron development app against the isolated E2E server. The reference was recreated from a blank document using the Design Studio GUI; the saved document was reopened after a restart and edited again.

Command:

```text
node scripts/desktop-finance-design-e2e.mjs docs/overview/evidence/acceptance/design-finance-windows-rerun
```

Result: **7/7 journeys passed** (create blank document, build Components, Home, Live Chart and Deposit, finish/fit all screens, restart/reopen/edit). The saved `Finance App.vfdesign.json` and screenshots are in this directory. No reference bytes were written into the design document.

This is Windows GUI evidence for ACC-0001; formal verification remains open until the cross-platform and measured visual gates are complete.
