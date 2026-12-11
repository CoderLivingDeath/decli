# Design

## Context

See `proposal.md` — Why. `runConfig` already parses, binds and validates values before it resolves and calls the handler. Storages are created in `onLoad`/`onRun` phases after that. Dry-run must reuse binding and validation but stop before every side effect owned by the runtime.

## Goals / Non-Goals

**Goals:**

- Show exactly what the handler would receive.
- Keep validators, usage errors and exit codes.
- Guarantee no handler call and no storage write.
- Keep the existing help and execution formats.

**Non-Goals:**

- Machine-readable output or a stable JSON schema.
- Suppressing storage reads performed by user validators.
- Previewing handler side effects, network calls or hook output.
- Changing normal runs.

## Decisions

### D1. Global flag, same scope as verbose and quiet

`--dry-run` is parsed by both `resolvePath` (before command tokens) and `parseArguments` (inside the leaf command), and it stops at `--`. This matches `-v`/`-q`, so users can write either `decli cli.json --dry-run greet` or `decli cli.json greet --dry-run`. It has no short form, avoiding a collision with common `-n` count options.

### D2. Pre-scan for storage safety

Storage phases run before `parseArguments`, but the flag may appear after the command name. `hasDryRunFlag(rest)` scans the leaf arguments up to `--` before any storage phase, so `onLoad` and `onRun` never run in a dry run. If a value legitimately equals `--dry-run` (for example `--name --dry-run`), the dry run skips storage creation unnecessarily; that is harmless because the handler does not run either.

### D3. Phase boundary

A dry run executes: `beforeParse`, parsing and coercion, binding, value validators, command validator, then prints and returns `0`. It skips: storage preflight and creation, `afterParse`, `beforeRun`, the handler and `afterRun`. Storage objects are still constructed and passed to validators, so an existing storage can be read if a validator does so.

### D4. Output

The output is line-oriented and stable for humans:

```
Command: runtime-cli greet

Arguments:
  name: "World"
  words: []

Options:
  shout: false
  times: 2
```

Values are JSON-encoded, so strings are quoted and arrays/booleans are unambiguous. Absent optional arguments and undefined options are omitted. Labels follow the selected locale.

### D5. Exit codes

A successful dry run returns `0`. Validator failures, missing required values, unknown options and unknown commands keep their current `2`. Handler failures cannot occur because the handler is not called.

## Risks / Trade-offs

- **Reserving `--dry-run` invalidates existing configs that used it.** The alternative is silent interception by the runtime; reserving the name keeps the failure explicit, consistent with other globals.
- **Validators still run.** User validators may have side effects. The contract promises no handler and no storage write by the runtime, not a side-effect-free validator.
- **Pre-scan can over-trigger on a value equal to `--dry-run`.** The only effect is skipped storage creation in a run that would otherwise not execute the handler.
