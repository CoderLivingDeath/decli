# Design

## Context

- `installFromBytes` verifies the archive digest and signature, installs it into the local store and returns `0`. The UI build cache (`resolveUiBuild`) already downloads, verifies, caches by version and reuses a verified build offline.
- The registry writes `audit_log` rows for visibility changes, version hiding and refused deletions. `audit_log` already joins to `tokens` for the actor name and has a `(package_name, created_at DESC)` index.
- Stage 03 specs already require an audit record for administrative actions but do not expose it in the interface.
- The roadmap defers stage 03 items "after the MVP"; `platform/delivery` requires every deferred item to name when it returns.

## Decisions

### D1. Preload after a successful install, outside the store transaction

`installFromBytes` keeps its current verification and install path, then calls `preloadUiBuild`. The preload uses `--ui-source` when given, otherwise `DECLI_UI_SOURCE`, and otherwise does nothing. `resolveUiBuild` already prefers a verified cached build, so repeated installs do not redownload.

A preload error is written to stderr as `warning: UI preload failed: ...` and the install still returns `0`. Rationale: the archive is verified and installed before the preload runs, and an offline first launch is a cache concern, not a package-integrity concern. Failing the install would make the package unavailable because an unrelated distribution host was down.

Alternatives: preload before install (rejected — a slow or broken UI source would delay or fail a package that is already valid); make preload failure fatal (rejected — couples package installation to UI distribution); add a separate `decli ui --preload` command (rejected — the first offline launch is exactly the moment the user has not run `decli ui` yet).

### D2. Audit view is a read-only administrator page

`listAudit(sql, { packageName?, limit? })` selects `audit_log` left-joined to `tokens`, newest first by `created_at, id`, and defaults to 200 rows. `handleWeb` serves `GET /ui/audit` next to the other administrator routes: anonymous requests redirect to login, tokens without `admin` get `403`, and the page filters by the `package` query parameter. The package page links to the filtered view for administrators.

No new storage or write path is added: the records are the existing ones written by visibility, hide and delete-attempt actions. Pagination and export stay out of scope for a single-operator administrative view.

Alternatives: a JSON API (rejected — the server UI is server-rendered and administrators already use HTML routes); a separate audit table or event stream (rejected — duplicates the existing records without a need).

### D3. Editor and form designer return after stage 07

The configuration/TypeScript editor and the form designer are editing surfaces, not read models: they need safe read/write of local files, conflict handling, validation feedback and, for forms, a persisted visual model that does not exist in the specification. Building either inside this change would add a new capability without a spec delta or a design of its own. The roadmap keeps both visible as deferred items with named changes `add-config-editor` and `add-form-designer` after stage 07, the next planning horizon after the last current stage.

Alternatives: a one-line "not now" note (rejected — `platform/delivery` requires a return point); shipping a read-only config viewer (rejected — it does not satisfy the deferred editing capability and would create a half-feature to replace later).

## Risks / Trade-offs

- **Extra install latency** → the preload runs only after a successful install and only when a source is configured; a verified cache short-circuits the download.
- **A typo in `--ui-source` produces only a warning** → documented behaviour; the next `decli ui` still reports the missing build explicitly.
- **Audit page grows unbounded** → fixed 200-row limit and a package filter; pagination can be added when an operator needs it.
- **Actor name disappears when a token is deleted** → the page shows an empty actor instead of failing; the action, package and time stay visible.
