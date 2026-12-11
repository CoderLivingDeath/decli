# Tasks

## 1. Flag and resolution

- [x] 1.1 Add `dryRun` to `GlobalFlags`, recognize `--dry-run` in `parseArguments` and `resolvePath`, and stop at `--`.
- [x] 1.2 Reserve `--dry-run` in `RESERVED_FLAGS` and update the configuration spec.
- [x] 1.3 Detect the flag in the leaf arguments before storage phases.

## 2. Execution path

- [x] 2.1 Skip storage preflight, `onLoad` and `onRun` when dry-run is active.
- [x] 2.2 Run `beforeParse`, binding and both validator kinds, then print the resolved values and return `0`.
- [x] 2.3 Skip `afterParse`, `beforeRun`, the handler and `afterRun`.
- [x] 2.4 Render `Command`, `Arguments` and `Options` with JSON-encoded values and localized labels.

## 3. Tests and docs

- [x] 3.1 Test output, flag positions, env and default values, and validator failure.
- [x] 3.2 Test that a dry run neither calls the handler nor creates a storage, while a normal run does.
- [x] 3.3 Test that `--dry-run` is a reserved config flag.
- [x] 3.4 Update `docs/commands.md` and mark the deferred roadmap item as closed by this change.
- [x] 3.5 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`.

## Criterion coverage

| Acceptance criterion | Tasks |
|---|---|
| Dry run does not call the handler | 2.2, 2.3, 3.1 |
| Dry run does not write storage | 1.3, 2.1, 3.2 |
| Exit codes and help format unchanged | 1.1, 2.2, 3.1 |
| Resolved values are visible | 2.4, 3.1 |
