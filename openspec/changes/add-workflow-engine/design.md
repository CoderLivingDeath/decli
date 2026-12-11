# Design

## Context

See `proposal.md` — Why.

- `openspec/specs/workflow/steps/spec.md` and `state/spec.md` define the external behaviour; this design fills the gaps they leave open.
- `platform/contracts` fixes local execution, the `decli <config> <command>` grammar and the `0/1/2` exit-code meanings; `platform/delivery` requires the MVP cut, the deferred list and criterion coverage.
- `runCli` already loads a config, binds arguments and options, runs hooks, validators and the handler in-process, accepts `stdout`/`stderr` sinks and never calls `process.exit` (`packages/core/src/runtime/run.ts`). Steps reuse that path instead of introducing a second dispatcher.
- The schema loader `loadConfig` in `packages/schema/src/formats.ts` already selects a parser by extension and expands `$include`; it returns raw data, so a workflow document can use it without touching the CLI config schema.
- ADR-0006 fixes the reserved-verb rule: a token is a platform verb only when it matches the set and no file exists at that path. Adding a verb is allowed through an OpenSpec change and updates help/README.

## Goals / Non-Goals

**Goals:**

- A small, declarative workflow document that references existing commands instead of duplicating the CLI specification.
- Strictly sequential execution with no hidden concurrency.
- Durable state after every step, so an interrupted process loses at most the running step.
- Resume that provably skips completed steps and refuses an incompatible workflow or state.
- One clear exit code per outcome and a report a human can act on.

**Non-Goals:**

- Adaptive branching, generation, retries and parallel or distributed execution.
- Inline handler or script bodies in the workflow document; steps call commands that already exist in a config.
- Expression evaluation beyond literal result references; no conditions, loops or arithmetic.
- State migration, retention policies, encryption, locking or cross-machine state.
- A workflow editor, a server-side workflow store or workflow events on the streaming protocol.

## Decisions

### D1. Workflow document

A workflow is a standalone data document, not a CLI config. It uses the same extensions and loader rules as a config (`.json`, `.toml`, `.yaml`/`.yml`, `.ts`/`.mts`/`.cts`, `.js`/`.mjs`/`.cjs`) and the same `$include` expansion. The resolved document is validated by a dedicated strict schema:

```json
{
  "specVersion": 1,
  "name": "release",
  "config": "./decli.json",
  "steps": [
    { "id": "inspect", "command": "status" },
    { "id": "prepare", "command": "bundle", "options": { "minify": true } },
    {
      "id": "verify",
      "command": "check",
      "args": { "target": "${steps.prepare.stdout}" },
      "dependsOn": ["prepare"]
    }
  ]
}
```

- `specVersion` is `1`; `name` is kebab-case and identifies the workflow in state paths and reports.
- `config` is the default config path for every step, relative to the workflow file. A step MAY override it with its own `config`.
- `steps` is a non-empty ordered array. `id` is unique within the workflow. `command` is a command path only (`"db migrate"`), never arguments.
- `args` and `options` map declared names to JSON values; arrays mean variadic or repeatable values.
- `dependsOn` lists earlier step ids. Because the MVP is linear, it does not change execution order; it documents ordering and is validated (strictly earlier, no cycles).
- Unknown fields are load errors. TS/JS documents export data (default or named `workflow`); handler functions stay in the referenced CLI config.

Alternative: embed workflows in the CLI config — rejected; it would change `cli/config`, which stage 05 does not modify, and a workflow spans commands that already have their own config.

Alternative: a separate `specVersion` per document type — rejected; `specVersion: 1` plus `stateVersion: 1` is enough for a first version.

### D2. Step execution through the existing runtime

A step is executed by calling `runCli({ configPath, argv, cwd, appDir, tempDir, env, stdout, stderr })` in-process. No second command dispatcher is written.

`args` and `options` are translated to argv using the command specification loaded by `loadConfig`:

- `args` are emitted in declaration order as positional tokens; strings as-is, numbers and booleans stringified, arrays flattened in order.
- options are emitted as `--name value`; booleans as `--name` or `--no-name`; repeated values repeat `--name value`; JSON-typed values are emitted as JSON text.
- a declared option or argument name that the command does not have is a definition error, not a runtime surprise.

The command's own binding still applies after translation: defaults, environment, required checks, choices and validators run exactly as for `decli <config> <command>`. A binding failure is the inner command's usage error and therefore a failed step, not a workflow definition error.

Captured `stdout` and `stderr` are stored as UTF-8 text with a 1 MiB cap per stream and a `truncated` flag; the step result records the inner exit code and both streams. Step execution is strictly sequential: the next step starts only after the previous step's state write has completed.

Alternative: bind step values directly and skip argv — rejected; it duplicates binding and would diverge from `cli/execution` on precedence, defaults and validators.

### D3. Result references

A string `args` or `options` value MAY contain `${steps.<id>.<field>}` with `field` in `exitCode`, `stdout`, `stderr`. The reference is replaced with the stored value of an earlier completed step before argv translation; `stdout` and `stderr` are trimmed of one trailing newline, and numbers are emitted as decimal text.

A reference to an unknown step or to a step that is not declared earlier is a definition error (`2`). References are not evaluated as expressions and may appear several times in one value. A reference is resolved when its step is about to run, so its target is always recorded in state, either completed in this run or skipped as completed by an earlier process.

Alternative: a full template language — rejected; it is a later feature and adds a second evaluation surface.

### D4. Definition validation

Before the first step runs, the engine resolves and checks the whole plan:

1. the document loads and passes the strict schema;
2. step ids are unique and `dependsOn` names exist, point strictly earlier and contain no cycles;
3. every step's config loads and its command path resolves, with every declared `args`/`options` name present in that command;
4. every result reference names an earlier step and a known field.

Any failure exits `2`, prints the offending step path and runs no step. A command that later fails its own binding is a failed step (`1`), not a definition error. An already-completed step recorded in state is not revalidated for references; its stored result is used.

### D5. API entry points

`packages/workflow/src/index.ts` exports:

- `runWorkflow(options)` — starts a new run and returns a `WorkflowResult`;
- `resumeWorkflow(options)` — continues an existing run selected by `runId` or the newest `running` run.

`WorkflowOptions` carries `workflowPath`, optional `runId`, `stateDir`, `cwd`, `appDir`, `tempDir`, `env` and output sinks. `WorkflowResult` carries `runId`, `workflowId`, `status` (`completed` | `failed` | `invalid`), `exitCode`, the per-step results and, on failure, `failedStep`. Neither function calls `process.exit`; the CLI entry point assigns `process.exitCode`.

The package is exported as `decli/workflow` from the root `package.json`. It depends on `@decli/core` and `@decli/schema`; `@decli/core` does not import it, so there is no cycle.

### D6. CLI entry point

`workflow` is added to the reserved platform verbs:

```bash
decli workflow run <workflow-file>
decli workflow resume <workflow-file> [--run <id>]
```

- `run` always starts a new run, generates a run id and prints it in the report.
- `resume` with `--run` continues that run; without it, it continues the newest run with status `running` for that workflow name.
- An unknown subcommand, a missing workflow file or an unknown option is a usage error (`2`).
- Resolution follows ADR-0006: because `workflow` becomes reserved, a config named `workflow` is invoked as `decli ./workflow ...`. Runner help, README and roadmap §5 are updated in the same step.

Alternative: API-only, like stage 04 — rejected; the stage criteria and `workflow/steps` require a process exit code, and users need a command to start and resume runs.

### D7. State layout and document

Default state root is the platform application-data directory selected by the runtime, never the project:

| Platform | Default root |
|---|---|
| Windows | `%LOCALAPPDATA%\decli\workflows` |
| macOS | `~/Library/Application Support/decli/workflows` |
| Linux and other Unix | `$XDG_DATA_HOME/decli/workflows`, else `~/.local/share/decli/workflows` |

`stateDir` overrides the root for tests and explicit configuration. A run is stored as `<root>/<workflowId>/<runId>.json`, so two runs and two workflows with identical step ids never collide. Run ids are UUID v4 (`crypto.randomUUID()`) unless supplied through the API.

Each document is:

```json
{
  "stateVersion": 1,
  "runId": "0f5c...",
  "workflowId": "release",
  "workflowDigest": "sha256:...",
  "status": "running",
  "startedAt": "2026-12-11T10:00:00.000Z",
  "updatedAt": "2026-12-11T10:00:03.000Z",
  "steps": [
    {
      "id": "inspect",
      "status": "completed",
      "exitCode": 0,
      "stdout": "",
      "stderr": "",
      "truncated": false,
      "startedAt": "2026-12-11T10:00:00.000Z",
      "finishedAt": "2026-12-11T10:00:01.000Z"
    }
  ]
}
```

`workflowDigest` is the canonical SHA-256 of the resolved workflow document (keys sorted, no insignificant whitespace), using the canonical JSON helper the streaming runtime already uses; it makes a resume with an edited workflow detectable. `status` is `running`, `completed` or `failed`; `failedStep` is present only for a failed run.

A write goes to a temporary file in the same directory and is then renamed over the target, so a crash leaves the previous complete document. State is written after every completed step, before the next step starts, and once for the final status.

### D8. Resume semantics

`resumeWorkflow` (and the CLI `resume`) loads the state, verifies `stateVersion`, `workflowId` and `workflowDigest`, then re-runs the plan from the first step not recorded as completed.

- A `running` run is treated as interrupted: completed steps are skipped and their stored results stay available for references and for the report.
- A `completed` or `failed` run is refused with exit `2`; the workflow does not reopen a finished or failed run, and a failed step is never rerun automatically.
- Resuming twice is safe: the second resume after completion is refused, and an interrupted resume leaves the completed set intact.
- The engine does not lock a run. Two processes resuming the same run are unsupported in the MVP; the last atomic write wins and the risk is documented. A later stage can add a lock without changing the state format.

### D9. Exit codes and report

- `0` — every step completed.
- `1` — the workflow stopped on a failed step. The failing step's inner exit code and captured streams are part of its result, so the caller still sees them, but the workflow's own exit code is `1`.
- `2` — invalid workflow document, unresolvable command or input name, bad dependency or reference, unreadable or incompatible state, digest mismatch, unknown run, resume of a finished run, or a usage error in the `workflow` subcommand. No step runs.

The CLI prints one line per step with its id and outcome, then a final line with the workflow name, run id and status. On failure it prints the failing step's id and result and forwards its captured `stderr`; on resume, already completed steps are marked as skipped. Exact formatting is not part of the contract; tests assert the presence of the step id, outcome and run id.

### D10. Tests and fixtures

Fixtures live under `tests/fixtures/workflow/` and state always uses a temporary `stateDir`; no network, no database.

- `three-steps.json` — commands that append their name to a file; a later step reads the state file to prove the previous step was already durable.
- `two-steps.toml`, `two-steps.yaml`, `two-steps.ts` — the same plan in the other formats, asserting the same run plan.
- `duplicate-id.json`, `forward-dependency.json`, `missing-command.json`, `bad-reference.json`, `unknown-field.json` — definition errors, each asserting exit `2` and no handler invoked.
- `failing-middle.json` — the second of three steps exits non-zero; asserts the third handler never runs, the report names step two and the workflow exits `1`.
- `interrupted-state.json` — a state document with two completed steps and status `running`; asserts resume runs only the third step and finishes as `completed`.
- `corrupt-state.json` and `newer-state.json` — corrupt JSON and `stateVersion: 2`; assert exit `2`, a message naming the run and the file left untouched.
- `stale-workflow.json` — state whose `workflowDigest` no longer matches the edited workflow; asserts refusal.
- isolation — the same workflow run twice with two run ids, and a second workflow with the same step ids; asserts separate files and results.

## Risks / Trade-offs

- **Data-only workflow documents** — steps cannot carry inline handler code. This keeps workflows shareable and validation honest; anything executable stays in the referenced config.
- **Strict before-run validation** — a step whose command needs an environment value that is missing at validation time is still accepted and fails at execution; the split is deliberate (structure at load, binding at run).
- **No run lock** — concurrent resume of one run can duplicate work; documented and deferred.
- **No state retention** — run files accumulate under the application-data directory; cleanup is deferred with the rest of the state lifecycle.
- **Output cap** — captured streams are truncated at 1 MiB each; a report can therefore be shorter than the command's real output, and the `truncated` flag tells the caller.
- **Digest compatibility** — the workflow digest is a resume-compatibility surface; any change in canonicalization needs a new `stateVersion` or an explicit rule.
- **Verb addition** — `workflow` enters the reserved set, so a config named `workflow` needs `./workflow`; this is the same rule as every other verb and is covered by a regression test.

## Migration Plan

1. Ship the `packages/workflow` entry points and the CLI verb behind the new export; existing configs, commands and exit codes are untouched.
2. Adopt in tests with a temporary `stateDir`; no stored data, config or package format changes.
3. Rollback is removing the export and the verb; run state files are disposable and can be deleted by the user.

## Open Questions

- Whether a later stage adds `workflow status`/`list` and state cleanup; neither is needed for the four stage-05 criteria.
- The exact terminal formatting of the report is left to implementation; the contract is the step id, outcome and run id.
