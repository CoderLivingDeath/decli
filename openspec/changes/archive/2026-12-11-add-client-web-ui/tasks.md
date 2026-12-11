# Tasks

## 1. Command and server skeleton

- [x] 1.1 Add `ui` to `PLATFORM_VERBS` and route it from `apps/client/src/bin/decli.ts`; verify `decli ui --help` prints usage and a config file named `ui` still runs as a config.
- [x] 1.2 Implement `--host`/`--port` parsing with loopback validation (defaults `127.0.0.1:7373`); verify a non-loopback host exits with code `2` and a test confirms the listener is reachable only on `127.0.0.1`.
- [x] 1.3 Add the `Bun.serve` server with `/api/v1/health` and graceful shutdown; verify a started server answers health and stops on SIGINT without leaving the port bound.

## 2. Request protection

- [x] 2.1 Generate a per-launch session token and inject it into the served HTML meta tag with `Cache-Control: no-store`; verify a unit test reads the token from the page and obtains it from no file or log.
- [x] 2.2 Require `X-Decli-Session` on every `/api/v1` request; verify a missing token returns `401` and a token from a restarted server returns `401`.
- [x] 2.3 Enforce the Host allowlist and exact Origin check for mutating methods; verify foreign and missing Origin requests return `403` with no side effect, and that no CORS headers are ever emitted.

## 3. Local API

- [x] 3.1 Implement `GET /api/v1/apps` and `GET /api/v1/apps/{name}` from the local store plus the registry client; verify installed applications are listed with a registry outage and that commands are read with `loadConfig`.
- [x] 3.2 Implement `GET /api/v1/apps/{name}/commands/{command}` descriptors, including `runnable` and `reason`; verify hidden commands are omitted and deprecated ones are marked.
- [x] 3.3 Implement `POST /api/v1/installs` through the existing install path with serialized execution; verify an install updates the catalogue without a server restart and a registry failure leaves the installed set unchanged.
- [x] 3.4 Return JSON error envelopes with stable codes for `400`, `401`, `403`, `404` and registry failures; verify each status is covered by an HTTP test.

## 4. Execution

- [x] 4.1 Resolve the current entry point for dev and compiled binaries and spawn `run <name>[@version] <command> ...argv` with an argument array; verify both shapes are covered by a test and an unresolvable entry fails with a clear message.
- [x] 4.2 Map submitted form values to argv (positional order, repeatable values, boolean negation, omitted optional fields); verify unit tests match the runtime parser for every value type.
- [x] 4.3 Capture stdout/stderr with the 1 MiB cap and report exit codes unchanged; verify CLI/UI parity on exit codes `0`, `1` and `2`, concurrent isolation and the truncation flag.
- [x] 4.4 Add `GET /api/v1/runs/{id}` polling, `POST /api/v1/runs/{id}/cancel` and shutdown cleanup; verify a cancelled run reports termination and no child process outlives the server.

## 5. UI build cache

- [x] 5.1 Implement source resolution (`--ui-source`, `DECLI_UI_SOURCE`) with HTTPS enforced off-loopback and an explicit error when no source and no cache exist; verify the missing-source case exits with code `1`.
- [x] 5.2 Implement manifest fetch, per-file digest verification, atomic temporary extraction and rename under `DECLI_HOME/ui/<version>/`; verify an interrupted download never becomes servable.
- [x] 5.3 Verify compatibility (`apiVersion`, `clientVersion`) and per-launch cache verification; verify offline startup from a verified cache and exit code `1` for corrupted or incompatible builds with the reason reported.
- [x] 5.4 Serve `/` and `/assets/*` from the verified build with traversal rejection, content types and security headers; verify traversal attempts return `404` and a missing asset is not masked by the SPA fallback.

## 6. Descriptors and forms

- [x] 6.1 Add `packages/sdk` with `describeApp(config)` over the loaded `CliConfig`; verify descriptor unit tests cover every value type, defaults, choices, required, variadic, repeatable, hidden and deprecated.
- [x] 6.2 Add `packages/ui-forms` rendering fields from descriptors; verify component tests cover each control mapping, pre-filled defaults and required markers.
- [x] 6.3 Wire the form client to submit values and display run output or the CLI validation message; verify a successful submit executes once and a rejected submit shows the runtime message without running.

## 7. Client web application

- [x] 7.1 Create `apps/client-web` with catalogue, application detail and form screens served from the cached build; verify the built bundle starts under `decli ui` and lists an installed application.
- [x] 7.2 Add install, run, output and unavailable-command views; verify installing a package updates the catalogue without reload and an unrepresentable command shows its CLI invocation.
- [x] 7.3 Verify forms contain no metadata authored outside the CLI specification by diffing the rendered fields with the built command help for a fixture app.

## 8. End-to-end verification and documentation

- [x] 8.1 Add a loopback fixture UI source and end-to-end tests for install and run through the API, first download, offline restart, corrupted cache and incompatible build; verify they run without a database or external network.
- [x] 8.2 Remove the `decli ui` limitation from `README.md` and document the command in `docs/commands.md`; verify the documented commands match the implemented flags.
- [x] 8.3 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`; verify all pass.
- [x] 8.4 Do not edit stage-03 exit criteria or roadmap criteria text in this change; verify the roadmap diff contains no criteria changes.

## Workflow follow-up

- Archive the change after verification.
- Update the roadmap stage-03 status and tick its criteria once the stage is genuinely complete, without changing their text.
