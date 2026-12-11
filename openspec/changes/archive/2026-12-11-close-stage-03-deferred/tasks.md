# Tasks

## 1. UI preload during install

- [x] 1.1 Preload a compatible UI build after a successful install using `--ui-source` or `DECLI_UI_SOURCE`; verify `decli install` caches the build and a subsequent offline `resolveUiBuild` succeeds.
- [x] 1.2 Keep the install exit code and installed package unchanged when the UI source is unreachable; verify the command returns `0` and prints a warning.
- [x] 1.3 Skip the preload when no source is configured; verify no download and no warning.
- [x] 1.4 Prefer the `--ui-source` flag over `DECLI_UI_SOURCE`; verify the flag wins in a test.

## 2. Audit screens

- [x] 2.1 Add `listAudit` over `audit_log` joined to `tokens`, newest first, with an optional package filter and a bounded limit; verify the integration test reads hide/unhide/delete records and filters by package.
- [x] 2.2 Serve `GET /ui/audit` for administrators, redirect anonymous requests to login, refuse non-admins and link the view from the package page; verify the route statuses and rendered contents.
- [x] 2.3 Cover the audit page rendering with unit tests for records and the empty state.

## 3. Deferred decisions and roadmap

- [x] 3.1 Record the configuration/TypeScript editor and the form designer as deferred after stage 07 with their own change names in the roadmap.
- [x] 3.2 Mark UI preload and audit screens as closed after the stage 03 MVP and add the `close-stage-03-deferred` row to the changes table.
- [x] 3.3 Update the user-facing docs for `decli install --ui-source` and the audit view.

## 4. Verification

- [x] 4.1 Run `bun x tsc --noEmit`, `bun test tests` and `bun run validate:examples`; verify all pass.
- [x] 4.2 Run the affected suites on `myContabo-1` in an isolated copy (`/root/decli-verify-post-mvp-ui`) with a throwaway PostgreSQL container, without touching production `/root/decli-ui`: the applied tree matched commit `af02a57`, and typecheck, 648 repository tests, 57 registry tests and 4 example configs passed.
- [x] 4.3 Confirm the diff contains no stage removals, reordering or exit-criteria changes.

## Workflow follow-up

- Archive the change after review.
