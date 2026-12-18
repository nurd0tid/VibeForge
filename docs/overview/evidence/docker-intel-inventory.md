# Intel Docker inventory evidence

Run date December 13, 2026. macOS 15.8.3 (24H241), Intel x86_64, Docker CLI 29.8.2. Used the native VibeForge 0.1.18 candidate extracted from `release/master-contract-lazy/VibeForge-0.1.18-mac-x64.DMG`. [Installer inventory and checksum](desktop-final-intel-bytes.json)

- Read the machine's real `default` and `orbstack` contexts. OrbStack was stopped. The VibeForge workbench showed an offline error when switching to that engine and retained the selection during refresh. The system Docker context remained `orbstack`.
- With the real Docker CLI and a separate `DOCKER_CONFIG`, opened the read-only Unix-socket protocol fixture in the native workbench. The table showed the fixture container, image, health text and port. Its inspector showed health, restart count, network and mount destination. The inspected fixture environment, mount source, labels and IP address stayed outside the returned fields.
- Switching from the fixture to the stopped OrbStack context cleared the prior rows and inspector. Relaunching the desktop with the same test profile restored OrbStack even though the isolated CLI configuration still selected the fixture. The regular Docker configuration was never used for a context write.
- The [fixture script](../../../scripts/desktop-docker-fixture.mjs) prepares a temporary CLI configuration and protocol socket. The [unit tests](../../../desktop/docker-inventory.test.cjs) exercise argument validation, remote endpoint denial, redaction, and malformed CLI output. The rendered preview fixture also reported that Node and the desktop bridge were absent.

Live container state, Compose groups, engine management operations and other platforms remain unverified. The socket fixture exercises the actual CLI and native path with deterministic protocol responses. Start real verification on an isolated running development engine.
