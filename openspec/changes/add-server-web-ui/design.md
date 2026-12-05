# Design

## Context

See `proposal.md` — Why. The registry is a `Bun.serve` application in `apps/registry/src/server.ts`. Catalogue reads live in `catalog.ts`, publication in `publish.ts`, tokens in `auth.ts`, and migrations in `apps/registry/migrations/`. The web interface must satisfy `web/server-ui` and `web/package-admin`.

## Goals / Non-Goals

**Goals:**

- Server-rendered HTML that works without a build step or client-side framework.
- Anonymous catalogue and package pages.
- Authenticated publication and administration using the existing token store.
- Visibility and hidden-version semantics that do not mutate published revisions.
- Audit records for administrative actions.
- Existing JSON API and CLI stay compatible.

**Non-Goals:**

- SPA, client-side routing or a shared UI kit.
- OIDC/SSO, RBAC groups or token management UI.
- Deleting packages or versions.
- Audit browsing UI.
- Client Web UI or form generation.

## Decisions

### D1. Server-rendered HTML, no build step

The UI is rendered by `apps/registry/src/web.ts` and returned as `text/html`. Forms use standard `GET`/`POST`. No JavaScript bundle is required.

Alternative: a SPA in `apps/server-web` — rejected for the MVP because it adds a build pipeline, asset serving and a second source of truth for forms before the client UI exists.

### D2. Token cookie as the browser session

`POST /ui/login` accepts a registry token, verifies it with `authenticate()`, and sets an `HttpOnly`, `SameSite=Strict` cookie. Logout clears it. The cookie is marked `Secure` when the request is HTTPS. Every protected request re-authenticates the token, so revocation takes effect immediately.

Alternative: a separate sessions table — deferred. The existing token store already provides revocation and permissions; a dedicated session store adds no MVP value.

### D3. Visibility and hidden state are additive columns

Migration `002_web_admin.sql` adds:

- `packages.visibility` (`public` | `internal`, default `public`);
- `versions.hidden` (boolean, default `false`);
- `audit_log` with actor token, action, package, version and time.

Published rows are never updated except for visibility and hidden flags. Digests, manifests and archives stay immutable.

### D4. Catalogue resolution

`listPackages` computes `latestVersion` as the highest non-prerelease, non-hidden version of a package. Internal packages are excluded unless the caller explicitly includes them. `getPackage` returns only visible versions by default; administrators can request hidden versions. Exact `getVersion` and archive access ignore the hidden flag, so rollback and audit installs keep working.

The version comparison is implemented locally in `catalog.ts`; it follows the same stable-version rule as the client.

### D5. Authorization model

The bootstrap token receives `publish` and `admin`. Publishing requires `publish`; visibility, hiding and deletion attempts require `admin`. Anonymous catalogue reads are allowed. Internal package metadata and downloads require any valid token.

### D6. Web routes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/ui` | catalogue and search |
| `GET` | `/ui/packages/{name}` | package details |
| `GET` | `/ui/login` | login form |
| `POST` | `/ui/login` | verify token and set cookie |
| `POST` | `/ui/logout` | clear cookie |
| `GET` | `/ui/publish` | publish form |
| `POST` | `/ui/publish` | upload and publish an archive |
| `POST` | `/ui/packages/{name}/visibility` | change visibility |
| `POST` | `/ui/packages/{name}/{version}/hide` | hide or unhide a version |
| `POST` | `/ui/packages/{name}/{version}/delete` | refuse deletion and audit the attempt |

`GET /` redirects to `/ui`. The existing `/v1` API is unchanged.

### D7. Error rendering

Web errors render an HTML page with the registry error code and message. Publish failures keep the form visible with the failing check. API errors keep the existing JSON shape. Authorization failures return `401` or `403` with an explanatory page.

## Risks / Trade-offs

- **Cookie token theft** → `HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS; tokens remain revocable.
- **CSRF** → `SameSite=Strict` on the session cookie; no cross-site form posts.
- **Hidden version accidentally chosen as latest** → `latest` resolution filters hidden and prerelease versions; exact versions still resolve.
- **Internal package leakage** → list and details exclude internal packages for anonymous callers.
- **Audit growth** → append-only table; retention policy is future work.
- **HTML injection** → every dynamic value is escaped by the renderer.
- **Migration on existing data** → additive columns with defaults; no rewrite of published revisions.

## Migration Plan

1. Apply `002_web_admin.sql`; existing packages become public and existing versions visible.
2. Deploy the new server; `/ui` becomes available, `/v1` stays compatible.
3. Rollback: stop the new server and revert the code; the additive columns and audit table can stay without affecting the old server. Removing them is not required.
