# Spec Delta

## ADDED Requirements

### Requirement: Reserved dry-run flag

The configuration schema SHALL treat `--dry-run` as a reserved global flag. A described option whose long name is `dry-run` SHALL be a load error, alongside the existing reserved flags.

#### Scenario: Config declares dry-run

- **WHEN** a command declares the long option `dry-run`
- **THEN** configuration validation fails and names the reserved flag
