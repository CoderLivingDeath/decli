# @decli/registry

HTTP registry backend for DeclI packages: catalogue, publish, token authentication and PostgreSQL persistence.

## Requirements

- Bun 1.4+
- PostgreSQL 16+
- A trusted Ed25519 public key for package verification

## Web interface

The server exposes a server-rendered interface at `/ui`:

- anonymous catalogue and package pages;
- search by package name;
- token login and logout;
- archive upload for publishers with the `publish` permission;
- package visibility and version hiding for tokens with the `admin` permission;
- issuing API tokens and revoking them for administrators with the `admin` permission;
- creating permission groups and assigning or removing them from tokens for administrators;
- the audit log of administrative actions with a package filter, at `/ui/audit`, for administrators.

The bootstrap `DECLI_ADMIN_TOKEN` receives both `publish` and `admin` and is assigned the `admins` group. Anonymous users can inspect public packages. Internal packages require any valid token for metadata and downloads. Hiding a version removes it from `latest` resolution but keeps exact `name@version` installs working.

Administrative actions write to `audit_log`; released versions cannot be deleted.

Tokens are issued for a name and a non-empty set of permissions (`publish`, `admin`). A token's effective permissions are its legacy permissions plus the permissions of every group assigned to it. The server stores only the SHA-256 hash of a token and returns the raw value exactly once, at issuance. Revoked tokens stop authenticating with `401`; the bootstrap token stays idempotent, so a restart re-enables it if it was revoked.

## Environment

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | — | PostgreSQL connection string |
| `DECLI_ADMIN_TOKEN` | for the server | — | Bootstrap token with `publish` and `admin` permissions |
| `DECLI_DATA_DIR` | no | `./data` | Local archive blob storage |
| `DECLI_STORAGE` | no | `local` | Archive storage backend: `local` or `s3` |
| `DECLI_S3_BUCKET` | for `s3` | — | S3-compatible bucket for new archives |
| `DECLI_S3_ENDPOINT`, `DECLI_S3_REGION` | no | — | S3 endpoint and region |
| `DECLI_S3_ACCESS_KEY_ID`, `DECLI_S3_SECRET_ACCESS_KEY`, `DECLI_S3_SESSION_TOKEN` | no | — | S3 credentials; never logged |
| `DECLI_TRUSTED_KEYS` | for publishing | `{}` | JSON object `keyId` → base64 raw 32-byte Ed25519 public key |
| `PORT` | no | `8080` | HTTP port |
| `DECLI_MAX_PACKAGE_BYTES` | no | `67108864` | Request body limit |

## Run

```bash
bun run apps/registry/src/migrate.ts
DATABASE_URL=postgres://... DECLI_ADMIN_TOKEN=... bun run apps/registry/src/server.ts
```

## API

```bash
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
curl http://127.0.0.1:8080/v1/packages
curl -X POST http://127.0.0.1:8080/v1/packages \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN" \
  --data-binary @package.tar.gz
```

`GET /v1/packages/{name}` returns visible versions; `GET /v1/packages/{name}/{version}` returns one version, including a hidden one. Internal packages and their archives require a valid bearer token. `GET /ui` serves the web interface.

Tokens are managed by an administrator token (the `admin` permission):

```bash
curl -X POST http://127.0.0.1:8080/v1/tokens \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{"name":"ci","permissions":["publish"]}'
curl http://127.0.0.1:8080/v1/tokens \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN"
curl -X POST http://127.0.0.1:8080/v1/tokens/2/revoke \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN"
```

`POST /v1/tokens` returns the raw token once; `GET /v1/tokens` lists names, permissions, groups and revocation state without raw values or hashes. `POST /v1/tokens/{id}/revoke` accepts a repeated call and marks the token revoked. The same operations are available at `/ui/tokens` for signed-in administrators.

Permission groups are managed by an administrator token:

```bash
curl -X POST http://127.0.0.1:8080/v1/groups \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{"name":"publishers","permissions":["publish"]}'
curl http://127.0.0.1:8080/v1/groups \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN"
curl -X POST http://127.0.0.1:8080/v1/tokens/2/groups \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{"group":"publishers"}'
curl -X POST http://127.0.0.1:8080/v1/tokens/2/groups/publishers/remove \
  -H "Authorization: Bearer $DECLI_ADMIN_TOKEN"
```

A token's effective permissions are the union of its legacy `permissions` and the permissions of its groups. Group names are 1-64 characters of letters, digits, dot, dash or underscore; creating a duplicate group returns `409`. The same operations are available at `/ui/groups`.

## Package verification

The archive must be a `tar.gz` with `manifest.json` at the root. The manifest lists every file with its size and SHA-256 digest and carries at least one signature:

```json
{
  "keyId": "release-key",
  "algorithm": "ed25519",
  "value": "base64-signature"
}
```

The signed payload is the manifest digest: SHA-256 over canonical JSON with `signatures` and `revision` omitted. By default the registry stores the archive under `DECLI_DATA_DIR/blobs/<digest>.tar.gz`. With `DECLI_STORAGE=s3` it writes `blobs/<digest>.tar.gz` to `DECLI_S3_BUCKET` and records an `s3://` locator; existing absolute local paths keep working. Downloads verify the archive manifest digest before returning the stored bytes.

## Tests

Unit and web-rendering tests do not need a database:

```bash
bun test apps/registry/tests/unit.test.ts apps/registry/tests/web.test.ts
```

PostgreSQL integration tests cover publication, visibility, hidden versions, audit, token groups, effective permissions and HTTP/UI routes. They require `DATABASE_URL` and are skipped without it:

```bash
DATABASE_URL=postgres://user:pass@host:5432/decli_registry \
  bun test apps/registry/tests/integration.test.ts
```

The full registry suite is `bun test apps/registry/tests`.
