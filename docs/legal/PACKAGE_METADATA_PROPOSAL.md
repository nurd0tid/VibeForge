# Proposed package and installer metadata (for the integrator)

Track H does not own `package.json`, `desktop/package.json`, `desktop/preload.cjs`, `next.config.ts` or `README.md`. This file lists the changes proposed for them. None has been applied. None changes the license; MIT stays as is.

## `package.json`

| Field | Current | Proposed | Why |
|---|---|---|---|
| `author` | `"nurd0tid"` | `{ "name": "Muhamad Nur", "url": "https://github.com/nurd0tid" }` | Full creator credit (contract Section 38). No email, so no personal data. |
| `license` | (missing) | `"MIT"` | Matches LICENSE; `private: true` stays |
| `homepage` | (missing) | `"https://github.com/nurd0tid/VibeForge"` | Official source |
| `repository` | (missing) | `{ "type": "git", "url": "https://github.com/nurd0tid/VibeForge.git" }` | Official source |
| `build.copyright` | `"Copyright © 2026 nurd0tid"` | `"Copyright © 2026 Muhamad Nur (nurd0tid)"` | Shown in the macOS About panel and Windows file properties. Must stay consistent with LICENSE ("nurd0tid"); adding the name does not change the copyright holder. |
| `build.extraResources` | server only | add `{ "from": ".", "to": "legal", "filter": ["LICENSE", "NOTICE", "AUTHORS", "THIRD_PARTY_NOTICES.md"] }` | Ships the notices in the installed app as files. The in-app About dialog already shows them. |
| `build.nsis.license` | (missing) | Optional: `"LICENSE"` | Shows the MIT text in the Windows installer |
| `scripts` | — | `"license:audit": "node scripts/license-audit.mjs"`, `"docs:links": "node scripts/docs-link-check.mjs"` | Convenience; both scripts work without them |

## `desktop/package.json`

Use the same `author` and `license: "MIT"`.

## `desktop/preload.cjs`

`version: '0.1.0'` is hard-coded and wrong (the app is 0.1.18). Nothing reads it today; About reads `package.json`. The fix is either to remove it or to expose `app.getVersion()` through IPC.

## `next.config.ts` (licensing and size)

Set `images: { unoptimized: true }` and add `"./node_modules/sharp/**"` and `"./node_modules/@img/**"` to `outputFileTracingExcludes`. That stops the LGPL-3.0 libvips binary (about 17 MB) from shipping; see [ASSET_PROVENANCE.md](ASSET_PROVENANCE.md). The two `next/image` uses only load local images, so unoptimized output should look the same. Verify Sidebar and LayoutPreview after the change.

## `README.md` (License section)

Keep the MIT sentence. Add:

```markdown
Created by Muhamad Nur ([nurd0tid](https://github.com/nurd0tid)). Official builds are free on [GitHub Releases](https://github.com/nurd0tid/VibeForge/releases). Copies distributed by others are not official releases. See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
```

## Dependency changes

Whenever dependencies change, rerun `node scripts/license-audit.mjs`. The test `src/lib/about-license-audit.test.ts` fails while the generated notices are stale.
