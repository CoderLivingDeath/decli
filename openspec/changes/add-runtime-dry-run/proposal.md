# Proposal

## Why

Stage 01 deferred `--dry-run`. Without it, checking what a command will receive means running the handler, which can write storages, call remote services or otherwise change state. A user needs a way to inspect the resolved invocation first.

## What Changes

- Add the global `--dry-run` flag to the described CLI. It is recognized before or after the command name and before the `--` terminator, like `-v` and `-q`.
- Print the resolved command name plus every bound argument and option value, including values from env and defaults, to stdout.
- Run argument, option and command validators before printing; invalid values keep exit code `2`.
- Do not call the handler. Do not run `afterParse`, `beforeRun` or `afterRun` hooks, and skip storage preflight, `onLoad` and `onRun` creation, so a dry run writes no storage.
- Reserve `--dry-run` as a global flag in the configuration schema so a described option cannot silently shadow it.
- Return `0` on a successful dry run; all existing usage and execution exit codes are unchanged.

**MVP:** resolved command and values, validator behaviour, no handler, no storage writes, tests and docs.

**Deferred:** machine-readable dry-run output (for example JSON), masking secret values, and showing the exact storage paths that would be touched.

**BREAKING:** none for CLIs that did not declare `--dry-run`. A config that already declared `--dry-run` on a command now fails schema validation because the name is reserved, like `--verbose` and `--quiet`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/execution`: dry-run resolution, output shape, skipped phases and exit code.
- `cli/config`: `--dry-run` joins the reserved global flags.

## Impact

- `packages/core/src/runtime/parse.ts`: `dryRun` in `GlobalFlags` and `--dry-run` recognition.
- `packages/core/src/runtime/run.ts`: resolve, skip storage phases and hooks, print and return.
- `packages/core/src/runtime/help.ts`: dry-run rendering and help row.
- `packages/schema/src/schema.ts` and `spec/spec.md`: reserved flag.
- `tests/runtime/dry-run.test.ts`, `tests/schema.test.ts`, `docs/commands.md`.
- No new dependency.

**Out of scope:** JSON output, secret masking, a preview of storage or network side effects inside hooks, and changing normal execution.
