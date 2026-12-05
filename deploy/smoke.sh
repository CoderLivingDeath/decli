#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

docker compose run --rm --no-deps \
  -e DECLI_SMOKE_URL=http://registry:8080 \
  -e SMOKE_KEY_FILE=/smoke-key.json \
  -v "$PWD/smoke-key.json:/smoke-key.json:ro" \
  registry bun scripts/smoke.ts
