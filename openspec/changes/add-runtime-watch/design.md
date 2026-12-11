# Design

## Context

See `proposal.md` — Why. `runCli` already loads, validates and executes one invocation and returns an exit code without calling `process.exit()`. The runner parses its own flags before the config path. Watch must reuse both without changing the execution contract.

## Goals / Non-Goals

**Goals:**

- A single command that reruns when the config changes.
- One run at a time with coalesced changes.
- Errors stay visible and do not kill the watcher.
- Ctrl+C stops the process; embedders stop through an `AbortSignal`.

**Non-Goals:**

- Hot reload of imported TS/JS modules.
- Watching handler files, `$include` targets or storage files.
- Parallel runs, run queues or retry policies.
- A new configuration flag or a change to the described CLI.

## Decisions

### D1. Runner flag before the config path

`decli --watch <config> <command>` keeps watch a runner concern. It does not add a reserved flag to the config format, so configs that declare `--watch` on a command keep working, and `--help`/`--version` scope stays as specified.

Alternative: a config-level global flag — rejected; it would reserve another name and change the config schema for a tooling concern.

### D2. In-process rerun

`watchCli` calls `runCli` again for each rerun with the same options, argv, env and sinks. State is not shared between runs; storages, hooks and handlers are recreated by the existing runtime.

Alternative: spawn a child process per run — rejected; the public API cannot reliably locate the CLI entry point for bundles and installed packages, and the library use case would need a subprocess just to reload JSON.

### D3. Change detection and coalescing

The watcher observes `dirname(configPath)` with `node:fs` and compares the event file name with the config's base name. Directory watch survives rename-and-replace saves. A 100 ms debounce resets on each matching event. A change that arrives during a run sets a rerun flag and schedules exactly one follow-up run after the current one finishes.

### D4. Errors and exit codes

Each run keeps `runCli` semantics: `0` success, `2` usage/spec/config errors, `1` handler failures. The watcher records the last code and keeps watching. When the watcher itself fails to start, the config is still run once and the error is reported on stderr.

### D5. Stop

The runner installs no signal handler: the default Ctrl+C behaviour terminates the process. Embedders pass `signal`; abort clears the debounce timer, closes the watcher and resolves with the last exit code.

### D6. Module cache limit

Bun caches imported ESM modules for the process lifetime. Watch therefore reloads JSON, TOML, YAML and XML configs, but not TS/JS configs or handler modules. This is recorded as a `shortcut:` comment in `watch.ts` and in `docs/commands.md`; a true hot reload needs a process boundary or a Bun cache API.

## Risks / Trade-offs

- **TS configs appear stale.** Users editing a TS config expect reload. The docs state the limit; the alternative is a subprocess design that breaks bundles.
- **Directory watch can see unrelated events.** Filtering by base name keeps reruns tied to the config.
- **Long handlers delay reruns.** Coalescing avoids overlap but the follow-up waits for the current run; this is the intended single-run policy.
