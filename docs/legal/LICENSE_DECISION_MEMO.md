# VibeForge license decision memo

Prepared on 15 December 2026 for an owner decision under Section 38 of the [Revision 4 contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md#38-licensing-original-creator-attribution-free-official-distribution).

**Status: no decision recorded. Nothing in this memo has been applied.** The repository stays under the existing MIT [LICENSE](../../LICENSE). This memo is engineering background for the owner. It is not legal advice. Have a qualified lawyer review any license change before applying it.

## The question

The owner wants three things:

1. The official VibeForge stays free, with no paywall and no lock-in.
2. The creator credit (Muhamad Nur, nurd0tid) is preserved.
3. Others should not resell the project.

The first two are compatible with any open-source license. The third is not. The [Open Source Definition](https://opensource.org/osd) does not allow restrictions on commercial use or sale. A license that forbids resale cannot be described as OSI open source.

## Current facts (verified 15 December 2026)

| Item | Finding |
|---|---|
| `LICENSE` | Standard MIT text, `Copyright (c) 2026 nurd0tid` |
| `package.json` | `"author": "nurd0tid"`; electron-builder `copyright: "Copyright © 2026 nurd0tid"` |
| Git authorship | All 50 commits on `main` are by `nurd0tid`. There are no outside contributors in the history, so there are no contributor consents to collect for code in this repository so far. |
| Published releases | Up to v0.1.18 (13 December 2026), all under MIT |
| Third-party dependencies | 580 npm packages in the production tree: 577 permissive, 3 weak copyleft (two OFL-1.1 fonts and the LGPL-3.0 libvips binary that sharp loads). There is no GPL or AGPL. The 11 Rust crates still need an online license check. See the [license audit](../overview/evidence/acceptance/license-audit/README.md). |

## Options

### A. Keep MIT, publish the official build for free, and require attribution (recommended default)

- **What changes:** nothing in the license. Add `NOTICE` and `AUTHORS`, add an About screen with credit and the full license, and state in the README that official builds are free and that third-party copies are not official.
- **Consequences:** anyone may still sell copies or forks, as MIT allows. They must keep the copyright and license notice. The owner cannot stop resale, but the credit must travel with every copy.
- **Protecting the name:** the main tool is a separate brand or trademark policy for the "VibeForge" name and logo, such as "do not call a fork 'VibeForge' or imply endorsement." Trademark rights depend on actual use and registration, so get legal review. This memo does not claim that a trademark exists.
- **Compatibility:** compatible with all current dependencies.

### B. Use an OSI copyleft license for future versions (GPL-3.0, AGPL-3.0, or MPL-2.0)

- **What changes:** new versions after a chosen date use the new license. Earlier MIT releases stay MIT forever.
- **Consequences:** commercial use and resale remain allowed. Anyone who distributes a modified version must publish the source under the same license. AGPL also covers network use; MPL applies file by file. This discourages closed-source resale but does not prevent resale.
- **Checks needed:**
  - Every contributor must agree. Today that is only nurd0tid; a CLA or DCO would be needed before outside contributions arrive.
  - The dependencies are MIT, ISC, BSD, Apache-2.0, OFL and LGPL, and all can be combined into GPL-3.0 or AGPL-3.0 works. Apache-2.0 is incompatible with GPL-2.0-only, so avoid that license.
  - Distribution obligations apply to the Electron and Chromium binaries.
- **Still open source:** yes.

### C. Use a source-available license that bans commercial use or resale for future versions (for example PolyForm Noncommercial 1.0.0, or a reviewed custom license)

- **What changes:** new versions after a chosen date use the new license. VibeForge can no longer be called "open source" in the OSI sense; describe it as "source available."
- **Consequences:**
  - This is the only option that forbids resale.
  - It may discourage contributors and distributors such as Linux package repositories, and it may conflict with community expectations.
  - Enforcement is the owner's responsibility.
  - Earlier MIT releases (v0.1.18 and before) stay MIT forever. Anyone may fork from them and sell those copies.
- **Checks needed:**
  - Every copyright holder must consent. Currently that is only nurd0tid.
  - Confirm that the dependencies allow this kind of combined distribution. Permissive licenses do; for LGPL libvips, relinking and source rules still apply.
  - Wording across the project must change: README, About, the contract text ("open source"), and package metadata.
  - Legal review is strongly recommended.

## Facts that apply to every option

- A license change applies only to versions released after the change. It cannot take back MIT rights already granted for v0.1.18 and earlier.
- Copyright, trademark and patents are separate. None of them is created by this memo or by the contract.
- Applications that users build with VibeForge are not covered by VibeForge's license. Generated code must not receive VibeForge's license or credit by default.

## Decision needed from the owner

Choose A, B or C. For B or C, also choose:

1. The effective version or date.
2. The exact license text.
3. A contribution policy (CLA or DCO).

Until the owner decides, all work continues under option A's current state (MIT, unchanged).

| Field | Value |
|---|---|
| Owner decision | Pending |
| Decided on | — |
| Legal review | — |
