# Asset, font, icon and fixture provenance

Audited on 15 December 2026 (Track H, ledger row LIC-0001). This record is informational and is not legal advice. Third-party code packages are listed in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

Status values:

- **Clear:** origin and license are known.
- **Confirm:** the owner needs to confirm the origin.
- **Restricted:** keep the file out of public redistribution or the product.

## Shipped with the app (`public/`, `desktop/`)

| Path | Origin | License or rights | Status |
|---|---|---|---|
| `public/icon.png`, `public/logo.png`, `public/banner.png`, `public/favicon.ico` | VibeForge brand art, committed by nurd0tid on 1–3 July 2026 (`325cd82`, `63012fe`). The tool or artist that made them is not recorded. | Assumed owned by the creator | **Confirm.** The owner should record how these were made, for example drawn, commissioned, or AI-generated with the tool's terms, so the brand is clean before any trademark use. |
| `public/next.svg`, `public/vercel.svg`, `public/file.svg`, `public/globe.svg`, `public/window.svg` | `create-next-app` starter files | MIT (Next.js); the Next.js and Vercel logos are Vercel trademarks | Clear, but **unused**: no source or doc references them. Proposed removal for the integrator, which `public/` ownership allows: it saves bytes and avoids shipping third-party logos. |
| `desktop/installer.nsh` | Written for VibeForge | MIT (this repository) | Clear |
| Geist Mono font (`geist` package, loaded in `src/app/layout.tsx`) | Vercel and basement.studio | SIL OFL 1.1. Bundling is allowed. The font may not be sold alone, and reserved font names apply to modified versions. | Clear. The notice ships in the in-app notices. |
| Inter (`@fontsource/inter`) | Rasmus Andersson; packaged by Fontsource | SIL OFL 1.1 font files; MIT package code | Clear |
| File-type icons (`material-icon-theme`, served by `src/app/api/icons`) | Philipp Kief and contributors | MIT. Some icons depict third-party logos, which remain their owners' trademarks and are used only to identify file types. | Clear |
| UI icons (`lucide-react`) | Lucide contributors | ISC | Clear (tree-shaken into the client bundle) |
| libvips (`@img/sharp-libvips-*`, traced into `desktop/server/node_modules`, about 17 MB) | libvips project, loaded by `sharp` for Next.js image optimization | LGPL-3.0-or-later (dynamically loaded) | **Action.** Shipping it requires the LGPL notice, a written source offer or link, and the ability to replace the library. A simpler fix is for the integrator to set `images.unoptimized` (two `next/image` uses: `Sidebar.tsx` and `LayoutPreview.tsx`) and exclude `sharp` from tracing. That removes both the LGPL component and about 17.5 MB. |

## Repository documentation and evidence (not shipped)

| Path | Origin | License or rights | Status |
|---|---|---|---|
| `docs/readme/*.png` | Screenshots of VibeForge | Owner's own UI | Clear |
| `docs/overview/evidence/screenshots/`, `acceptance/*/screenshots/`, `design-finance-recording/` | Captured from the real VibeForge app during E2E runs | Owner's own UI | Clear |
| `docs/overview/evidence/acceptance/reference/finance-app-reference.png` | Three mobile finance screens supplied by the owner on 14 December 2026. The [design-finance README](../overview/evidence/acceptance/design-finance/README.md) says the original author is unknown. | Unknown third-party design | **Restricted.** Use it only for internal comparison. Do not use it in README, marketing, or releases. If the repository is public, consider moving it to private evidence storage. The owner decides. |
| `docs/overview/evidence/acceptance/reference/1.png`–`5.png` | Owner screenshots of the Figma and FlutterFlow editors, used as editor UX references (Section 33) | They show third-party proprietary UI and branding | **Restricted.** Keep them as private reference only. Never present them as VibeForge or use them in README. Same storage consideration as above. |
| `docs/overview/evidence/acceptance/fixtures/avatar-illustration.png` | Drawn by `scripts/fixtures/make-avatar.py` (procedural shapes, no third-party art) | Original; MIT with the repository | Clear |
| `Finance App.vfdesign.json` and the `assets/` folders under `design-finance*` | Built in Design Studio by GUI automation; brand marks were replaced with letter marks (see the [components README](../overview/evidence/acceptance/design-finance-components/README.md)) | Original | Clear. Its layout recreates an unknown third-party reference, so treat it as a test fixture and not as original product art. |
| Generated Flutter sources (`builder-finance*`, `design-to-flutter-*`) | VibeForge generator output plus `flutter create` scaffolding | Flutter templates are BSD-3-Clause (Flutter); generated code belongs to whoever generated it | Clear |
| Fonts named in evidence (Avenir Next) | Apple system font, referenced by name only | Proprietary; not redistributable | Clear: no font file is committed. Generated apps must not bundle it. |

No `.ttf`, `.otf`, `.woff` or `.fig` files are committed outside `node_modules` (checked with `find`, 15 December 2026).

## Next steps

1. The owner confirms the origin of the brand art (icon, logo, banner).
2. The owner decides where restricted reference images are stored.
3. The integrator removes the unused starter SVGs and resolves the libvips LGPL item (preferably by disabling image optimization).
4. Someone with network access runs `cargo metadata` for the Rust crate licenses, then reruns `node scripts/license-audit.mjs`.
