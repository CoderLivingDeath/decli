# Proposal

## Why

Stage 04 delivered the streaming runtime and is accepted. Stage 05 is next in the roadmap, and its behaviour is already specified in `workflow/steps` and `workflow/state`: linear step order, persistence after every step, resume from the last completed step and a hard stop on failure. What is missing is a reviewable plan: the concrete workflow document format, the command-line and API entry points, the state layout, the exit-code mapping and the tests that prove the four stage-05 exit criteria. This change produces that plan before any code exists.

## What Changes

- Add a standalone workflow document in JSON, TOML, YAML or TS, loaded by the existing extension-based loader with `$include`, and validated against a dedicated strict schema before the first step runs.
- Execute the declared steps strictly in order: each step invokes one command of a DeclI config in-process through `runCli`, with step `args` and `options` translated to the command's argv, and captures the command's exit code, stdout and stderr.
- Make completed step results available to later steps through literal `${steps.<id>.<field>}` references in string `args` and `options` values.
- Persist run state after every completed step with an atomic replace, under a platform application-data directory keyed by workflow name and run id; state is never written into the project working directory by default.
- Resume an interrupted run from the last completed step without re-executing completed steps, verify that the workflow document has not changed since the run started, and refuse runs that are completed or failed.
- Stop the workflow on the first failed step, keep later steps unexecuted and report the failing step with its result; never rerun a failed step automatically.
- Add the API entry points `runWorkflow` and `resumeWorkflow` in `packages/workflow`, and the CLI surface `decli workflow run <file>` / `decli workflow resume <file> [--run <id>]` under the ADR-0006 reserved-verb rule.
- Keep exit codes as specified: `0` when every step completed, `1` when the workflow stopped on a failed step, `2` when the workflow document, the state or the invocation is invalid before any step runs.

**MVP:** linear execution, per-step state, resume, fail-stop, run isolation, CLI and API entry points.

**Deferred:** adaptive branching (stage 06), distributed executors and retry policies (both after the stage-05 MVP), exactly as recorded in the roadmap. Run locking, state retention, a `status`/`list` subcommand and state migration are outside stage 05 rather than deferred to a named later stage.

**BREAKING:** none. `decli <config> <command>`, its flag placement and the `0/1/2` exit-code meanings are unchanged. `workflow` joins the reserved platform verbs, so a config literally named `workflow` runs via `./workflow`, exactly like `run` or `install` today.

## Capabilities

### New Capabilities

None. The change implements the existing `workflow/steps` and `workflow/state` specifications and adds the requirements an implementation needs in order to be testable.

### Modified Capabilities

- `workflow/steps`: workflow document format, step input translation and result references, definition validation, entry points and the workflow report.
- `workflow/state`: state document and version, atomic writes, state location and naming, run selection for resume, and state failures as specification errors.

## Impact

- `packages/workflow/`: workflow schema and loader, plan validator, executor, state store, report and public entry points.
- `apps/client/src/platform/`: register the `workflow` verb and its `run`/`resume` subcommands; no change to the `decli <config> <command>` path.
- Root `package.json`: a `./workflow` workspace export; no new dependency, state and digest use built-ins already in the workspace.
- `docs/roadmap.md` §5 and runner help/README: add `workflow` to the reserved verb list.
- `tests/fixtures/workflow/` and `tests/workflow/`: offline fixtures, order, state, resume, failure and isolation tests; state uses a temporary `stateDir`.
- No change to `cli/config`, `packages/schema`, the registry, packaging or the streaming protocol.

**Out of scope:** any code in this change, generated or adaptive next steps, parallel or distributed execution, retries, workflow editing UI, state migration between versions, and sandboxing of step commands. No stage-06 capability is required: steps and results are static, and the engine knows nothing about generation or adapters.
