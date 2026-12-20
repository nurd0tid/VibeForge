# P0-PKG-0003 — packaged dependency regression after staging fix

Run: 20 December 2026, Windows 11 x64, after the desktop server staging fix that plants the full `pg` dependency graph. The previous installer failed before startup because `pg-types` could not find `postgres-array` outside the repository's pnpm store.

The rebuilt NSIS packages were installed silently with the same compression benchmark. The installed `resources/server/node_modules` now contains `postgres-array`, and [`packaged-database-drivers.mjs`](../../../../../scripts/packaged-database-drivers.mjs) passed against the installed `maximum` package:

- `mysql2/promise`, `sql-escaper`, and `pg` resolved inside the installed `resources/server` tree.
- MySQL and PostgreSQL protocol fixtures both accepted real queries.
- `store` installer: 155.03 MiB; silent install 56.978 s.
- `maximum` installer: 154.09 MiB; silent install 57.511 s.

Raw package configs, hashes and installed-file manifests are in [`report.json`](report.json), [`store.json`](store.json), [`maximum.json`](maximum.json), and [`source-manifest.json`](source-manifest.json). The dependency fix is in [`desktop/stage-server.cjs`](../../../../../desktop/stage-server.cjs).

The packaged runtime dependency load is fixed and proven on Windows. The remaining P0-PKG-0003 work is the complete architecture-specific dependency/version/license manifest, so this row remains in progress.
