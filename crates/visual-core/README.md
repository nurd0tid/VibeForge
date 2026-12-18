# VibeForge Visual Core

The native visual core owns the versioned design document, transactional mutations, and projection of a neutral scene into page coordinates. The workbench owns file access, save conflicts, renderer interaction, and history retention. The engine can run as a Rust library for tests or as an on-demand native process with a JSON request on standard input and a JSON response on standard output.

## Build and verify

```sh
cargo build --release --locked --manifest-path crates/visual-core/Cargo.toml
cargo test --locked --manifest-path crates/visual-core/Cargo.toml
cargo clippy --locked --manifest-path crates/visual-core/Cargo.toml --all-targets -- -D warnings
```

The release executable is under `crates/visual-core/target/release/`. A cross-compilation build places it under the target triple instead. Use the locked dependency graph and ship only the relevant release executable. Run Cargo's license metadata inspection when auditing its dependencies. [serde and serde_json serialization](https://serde.rs/)

## Protocol 1

| Action | Input fields | Result |
| --- | --- | --- |
| `create` | Optional `name` | An editable document with one empty page |
| `inspect` | `document` or `documentJson` | Validated document and scene in paint order |
| `apply` | Document, `expectedRevision`, and `operations` | Entire valid transaction at the next revision |
| `restore` | Current document, `expectedRevision`, and `snapshot` or `snapshotJson` | Prior contents restored at a new revision |
| `hitTest` | Document, `pageId`, and `point` | Topmost node ID at the point, or null |

All requests include `protocolVersion: 1`. The workbench can provide source text as `documentJson` and request `includeDocumentJson: true` on file mutations. Persistence should use the returned `documentJson` string. Parsed convenience values can normalize numeric spellings and whitespace. Engine input is bounded to 10 MiB, and each document is bounded to 4 MiB. Errors include a stable code, a message and no replacement document.

Documents have ordered pages, stable keyed node and asset IDs, and optional application routes referencing page IDs. The engine resolves each parent-relative transform into an absolute page coordinate. Frames contain layers, and the scene preserves paint order and typed geometry. Application routing metadata is separate from the scene. A route does not imply a generated Flutter widget tree.

An operation batch advances revisions exactly once after all references and geometry validate. Undo and redo can pass an acknowledged document snapshot to the restore operation, which assigns a fresh revision. Snapshot storage belongs to the caller. Unknown record fields and unsupported schema versions reject before a document can be returned. Importers can use named `extensions` maps to retain opaque JSON value bytes through edits and saves.

The current scene model supports frames, rectangles, ellipses, editable text data and references to external asset bytes. Additional layout and paint semantics, rendering comparison, asset payload storage, migrations and reference fidelity remain tracked in the shared acceptance ledger.
