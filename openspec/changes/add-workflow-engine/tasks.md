# Tasks

## 1. Workflow document and definition validation

- [ ] 1.1 Add `packages/workflow` with the strict workflow schema (`specVersion`, kebab-case `name`, optional shared `config`, non-empty `steps`, step `id`/`command`/`config`/`args`/`options`/`dependsOn`, unknown fields rejected) and load documents with the existing extension-based loader and `$include` expansion; verify JSON, TOML, YAML and TS fixtures yield the same run plan.
- [ ] 1.2 Validate the whole plan before the first step: unique ids, `dependsOn` names existing strictly earlier with no cycle, each config loading, each command path resolving, each `args`/`options` name declared by that command, and each `${steps.<id>.<field>}` reference naming an earlier step and a known field; verify each definition-error fixture in design D10 fails with exit `2` and runs no handler.
- [ ] 1.3 Implement step input translation and result references: positional args in declaration order, options as `--name value`/`--no-name` with repeats and JSON values, and literal `${steps.<id>.exitCode|stdout|stderr}` substitution trimmed of one trailing newline; verify a step receives bound values and a value built from an earlier result.

## 2. Execution

- [ ] 2.1 Execute steps strictly in declared order through `runCli` with the shared sinks and pass-through `cwd`/`appDir`/`tempDir`/`env`; verify the three step handlers observe `inspect → prepare → verify` and never overlap (criterion 1).
- [ ] 2.2 Capture each step's inner exit code, stdout and stderr with the 1 MiB cap and `truncated` flag, and record the result before the next step starts; verify a step result is present in state and readable by the following step (criterion 1).
- [ ] 2.3 Stop on the first step whose inner command exits non-zero: run no later step, keep the failing step and its result in state, and never rerun it; verify `failing-middle.json` leaves the third handler uncalled and reports step two with its exit code and output (criterion 3).
- [ ] 2.4 Map outcomes to exit codes `0`/`1`/`2` and ensure a step's inner `2` (its own usage error) is a failed step (`1`) while workflow definition and state errors are `2` with no step executed.

## 3. State store

- [ ] 3.1 Implement the state document (`stateVersion: 1`, `runId`, `workflowId`, `workflowDigest`, `status`, timestamps, completed step records) with the canonical workflow digest; verify a written document round-trips and a newer `stateVersion` is refused with the version named.
- [ ] 3.2 Write state after every completed step and for the final status using a temporary file and atomic rename in the same directory; verify an interrupted write leaves the previous complete document and no partial file is ever read.
- [ ] 3.3 Resolve the default state root per platform (LOCALAPPDATA, Application Support, XDG data or `~/.local/share`) with a `stateDir` override and store each run at `<root>/<workflowId>/<runId>.json`; verify a run started inside a project writes nothing into the project and an override is honoured.
- [ ] 3.4 Ensure state isolation: run the same workflow twice with different run ids and a second workflow with the same step ids; verify separate files, separate completed sets and no cross-read or cross-write (criterion 4).

## 4. Resume

- [ ] 4.1 Implement `resumeWorkflow` and run selection: an explicit `runId` or the newest `running` run for the workflow; verify an interrupted run continues with the first step not recorded as completed and completed steps are not invoked again (criterion 2).
- [ ] 4.2 Verify the run against the current document: matching `workflowId` and `workflowDigest`; refuse a changed workflow, a corrupt document, an unknown run id, and a `completed` or `failed` run with exit `2`, naming the run and path, and leave the file untouched.
- [ ] 4.3 Prove repeated resume is safe: resume an interrupted fixture twice, verify the completed set is never duplicated, and verify a second resume after completion is refused.

## 5. Entry points, report and documents

- [ ] 5.1 Export `runWorkflow`, `resumeWorkflow`, `WorkflowOptions` and `WorkflowResult` from `packages/workflow` and the root package as `decli/workflow`; verify `@decli/core` gains no import of the workflow package and `bun x tsc --noEmit` passes.
- [ ] 5.2 Add the reserved `workflow` verb with `run <file>` and `resume <file> [--run <id>]`, keeping the ADR-0006 rule that an existing file wins; verify `decli workflow run` starts a run and a config named `workflow` still runs through `decli ./workflow`.
- [ ] 5.3 Emit the report: one line per step with id and outcome, a final line with workflow name, run id and status, the failing step's result on failure and skipped markers on resume; verify the run id and failing step are visible.
- [ ] 5.4 Add `workflow` to the roadmap §5 verb list, runner help and README; verify no stage-05 criterion text changes and no new config field or dependency is documented.

## 6. Tests, validation and scope guardrails

- [ ] 6.1 Add the `tests/fixtures/workflow/` fixtures from design D10 and run every workflow test with a temporary `stateDir`, offline and without a database; verify `bun test tests/workflow` passes on a clean checkout.
- [ ] 6.2 Prove criterion 1 end to end: a three-step workflow runs sequentially and a step observes the previous step already recorded in state.
- [ ] 6.3 Prove criterion 2 end to end: an interrupted run resumes at the last completed step and completed handlers are not called again.
- [ ] 6.4 Prove criterion 3 end to end: a failing middle step stops the workflow, the third step does not run and the report returns the failing step's result.
- [ ] 6.5 Prove criterion 4 end to end: two runs and two workflows with identical step ids keep separate state and results.
- [ ] 6.6 Run `bun x tsc --noEmit`, `bun test tests` and `openspec validate --all --strict`; verify all pass.
- [ ] 6.7 Verify the change introduces no stage-06 behaviour (no generated steps, no adapters) and no code in this planning change; the workflow plan and step results stay static.

## Criterion coverage

| Stage-05 criterion | Tasks |
|---|---|
| 1. A three-step workflow runs sequentially and saves state after every step | 2.1, 2.2, 6.2 |
| 2. An interrupted workflow continues from the last completed step | 4.1, 4.3, 6.3 |
| 3. A failed step stops the workflow and returns its result | 2.3, 2.4, 5.3, 6.4 |
| 4. Workflow state is not mixed between different runs | 3.4, 4.1, 6.5 |

## Workflow follow-up

- Archive the change after verification.
- Update the stage-05 status and tick its criteria in a separate step once they are genuinely met, without changing their text.
