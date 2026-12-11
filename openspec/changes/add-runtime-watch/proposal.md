# Proposal

## Why

Stage 01 closed without watch mode: every config edit needs a manual restart, which makes iterating on args, options, defaults and help text slow. The roadmap tracks watch as deferred after the stage-01 MVP; this change picks it up.

## What Changes

- Add a runner flag `decli --watch <config> <command> [args...]` (short `-w`) that runs the command immediately and reruns it after the config file changes.
- Watch the config's directory and filter by file name, so editors that save by rename-and-replace still trigger a rerun.
- Run one invocation at a time: changes during a run are coalesced into one follow-up run with a short debounce.
- Keep watching after load, spec, usage or handler errors; each failure keeps the usual `1`/`2` exit code and does not stop the watcher.
- Stop on Ctrl+C; library embedders can pass an `AbortSignal` and receive the last run's exit code.
- Expose `watchCli` and `WatchOptions` from the public API.

**MVP:** config-file watch for JSON, TOML, YAML and XML, rerun in-process, abort signal, error resilience, tests and docs.

**Deferred:** reloading changed TS/JS config and handler modules (Bun caches imports), watching `$include` targets and handler files, polling fallback for filesystems without change events, and parallel or queued run policies beyond one coalesced rerun.

**BREAKING:** none. Watch is an additive runner flag before the config path; the described CLI grammar, help format and `0/1/2` exit codes are unchanged.

## Capabilities

### New Capabilities

- `cli/watch`: invocation, reload, rerun and stop contract of the watch mode.

### Modified Capabilities

None.

## Impact

- `packages/core/src/runtime/watch.ts`: new watch loop over `runCli`.
- `packages/core/src/runtime/run.ts`: leading runner flag parsing and dispatch.
- `packages/core/src/index.ts`: public `watchCli` and `WatchOptions` exports.
- `tests/runtime/watch.test.ts`: reload, error recovery and abort coverage.
- `docs/commands.md` and `docs/roadmap.md`: usage and deferred-item status.
- No new dependency: `node:fs` watch and ordinary timers.

**Out of scope:** reloading imported modules, watching arbitrary project files, hot replacement inside a running handler, and changing execution or exit-code semantics.
