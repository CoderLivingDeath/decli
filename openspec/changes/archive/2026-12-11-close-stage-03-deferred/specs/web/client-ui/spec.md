## ADDED Requirements

### Requirement: UI preload during install

When a UI source is configured through `--ui-source` or `DECLI_UI_SOURCE`, `decli install` SHALL preload a compatible UI build after the package is verified and installed, so the first `decli ui` launch can run offline. A preload failure SHALL NOT fail the installation, remove the installed package or change the install exit code; it SHALL be reported as a warning. Without a configured source the install SHALL NOT attempt a download.

#### Scenario: First offline launch after install

- **WHEN** `decli install` runs with a reachable UI source and no cached build
- **THEN** the verified build is cached under `DECLI_HOME/ui`
- **AND** `decli ui` starts from that cache without network access

#### Scenario: Preload failure keeps the install successful

- **WHEN** the UI source is unreachable during `decli install`
- **THEN** the package stays installed and the command exits with code `0`
- **AND** a warning names the failed preload

#### Scenario: No configured source

- **WHEN** neither `--ui-source` nor `DECLI_UI_SOURCE` is set
- **THEN** the install performs no UI download and reports no warning

#### Scenario: Verified cache is reused

- **WHEN** a compatible verified build is already cached
- **THEN** the preload verifies and reuses it without downloading files again
