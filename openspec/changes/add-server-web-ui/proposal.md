# Proposal

## Why

The registry has a complete JSON API and a working CLI client, but no server-side interface. Publishers and administrators must use `curl` or the CLI, and anonymous users cannot browse the catalogue in a browser. Stage 03 of the roadmap requires a server web interface for catalogue browsing, package inspection, publication and visibility administration.

The behaviour is already specified in `web/server-ui` and `web/package-admin`. This change implements those specifications without changing them.

## What Changes

- Add a server-rendered web interface at `/ui`:
  - catalogue with search;
  - package details with every visible version, revision, digest, publication time and signature state;
  - token login and logout;
  - archive upload for authenticated publishers.
- Add package administration:
  - package visibility `public` / `internal`;
  - hiding and unhiding individual versions;
  - deletion attempts are refused and audited;
  - audit records for every visibility, hiding and deletion action.
- Extend the registry schema with package visibility, version hidden state and an audit log.
- Make catalogue `latest` resolution choose the highest stable, visible version.
- Keep public catalogue access anonymous; publication and administration require an authenticated token.
- Keep the existing JSON API and CLI behaviour compatible. Internal packages require authentication for metadata and downloads.

**BREAKING**: none for public packages. Internal packages stop being discoverable anonymously, as required by `web/package-admin`.

Out of scope: client web UI, UI kit, audit screens, release channels, deletion of released versions.

## Capabilities

### New Capabilities
- None. The change implements the existing `web/server-ui` and `web/package-admin` specifications.

### Modified Capabilities
- None at the specification level. Registry internals gain visibility, hidden-version and audit storage to satisfy the existing web specifications.

## Impact

- `apps/registry/src/`: migrations, catalogue queries, auth bootstrap, HTTP routes and a new web renderer.
- `apps/registry/tests/`: unit coverage for rendering and integration coverage for visibility, hiding, audit and HTTP routes.
- `apps/registry/README.md`, `docs/registry-client.md` and `docs/roadmap.md`.
- Existing deployments need the new migration; `docker compose up -d` applies it automatically.
