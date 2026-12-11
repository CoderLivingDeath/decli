# Tasks

## 1. Watch loop

- [x] 1.1 Add `watchCli` with `RunOptions` plus `signal` and `debounceMs`; run once immediately and return the last exit code on abort.
- [x] 1.2 Watch the config's directory, filter events by the config base name and debounce matching changes.
- [x] 1.3 Run one invocation at a time; coalesce changes that arrive during a run into one follow-up.
- [x] 1.4 Keep watching after load, spec, usage and handler errors; report each run with the existing exit codes.
- [x] 1.5 Stop the watcher and cancel a pending debounce on `AbortSignal`; leave Ctrl+C to the default process behaviour.

## 2. Runner and API

- [x] 2.1 Accept `-w`/`--watch` before the config path in `runProgram` and dispatch to `watchCli`.
- [x] 2.2 Export `watchCli` and `WatchOptions` from `packages/core/src/index.ts`.
- [x] 2.3 Add the watch option to the runner help and document the TS module-cache limit.

## 3. Tests and docs

- [x] 3.1 Test reload and rerun with a JSON config whose default changes.
- [x] 3.2 Test recovery after an invalid config and abort with the last exit code.
- [x] 3.3 Update `docs/commands.md` and mark the deferred roadmap item as closed by this change.
- [x] 3.4 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`.

## Criterion coverage

| Acceptance criterion | Tasks |
|---|---|
| Watch restarts the command on a config change | 1.1, 1.2, 1.3, 3.1 |
| Watch stops on Ctrl+C / abort | 1.5, 3.2 |
| Exit codes and help format unchanged | 1.4, 2.1 |
| No new dependency | 1.1, 1.2 |
