# @decli/registry

HTTP registry backend for DeclI packages: catalogue, publish, token authentication and PostgreSQL persistence.

## Requirements

- Bun 1.4+
- PostgreSQL 16+
- A trusted Ed25519 public key for package verification

## Environment

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | — | PostgreSQL connection string |
| `DECLI_ADMIN_TOKEN` | for the server | — | Bootstrap publish token |
| `DECLI_DATA_DIR` | no | `./data` | Archive blob storage |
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

`GET /v1/packages/{name}` returns all versions; `GET /v1/packages/{name}/{version}` returns one version.

## Package verification

The archive must be a `tar.gz` with `manifest.json` at the root. The manifest lists every file with its size and SHA-256 digest and carries at least one signature:

```json
{
  "keyId": "release-key",
  "algorithm": "ed25519",
  "value": "base64-signature"
}
```

The signed payload is the manifest digest: SHA-256 over canonical JSON with `signatures` and `revision` omitted. The registry stores the archive under `DECLI_DATA_DIR/blobs/<digest>.tar.gz`.

## Tests

Unit tests do not need a database:

```bash
bun test apps/registry/tests/unit.test.ts
```

Integration tests require `DATABASE_URL`:

```bash
DATABASE_URL=postgres://user:pass@host:5432/decli_registry \
  bun test apps/registry/tests/integration.test.ts
```
