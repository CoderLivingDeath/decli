# Развёртывание registry

One-command развёртывание registry backend: PostgreSQL, миграции и HTTP-сервис.

## Требования

- Docker Engine с Compose v2
- Свободный loopback-порт (по умолчанию `8080`)

## Запуск

```bash
cd deploy
cp .env.example .env
# замените POSTGRES_PASSWORD, DECLI_ADMIN_TOKEN и DECLI_TRUSTED_KEYS
docker compose up -d
```

Проверка:

```bash
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
docker compose ps
```

Smoke-проверка (health, readiness, UI, publish, search):

```bash
./smoke.sh
```

## Переменные

| Переменная | Назначение |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | PostgreSQL |
| `DECLI_ADMIN_TOKEN` | Bootstrap-токен с правами `publish` и `admin` |
| `DECLI_TRUSTED_KEYS` | JSON `keyId` → base64 Ed25519 public key |
| `DECLI_REGISTRY_IMAGE`, `DECLI_VERSION` | Pinned image и тег |
| `REGISTRY_BIND`, `REGISTRY_PORT` | Публикация порта (по умолчанию `127.0.0.1:8080`) |
| `DECLI_MAX_PACKAGE_BYTES` | Лимит тела пакета |
| `DECLI_STORAGE` | `local` (по умолчанию) или `s3` |
| `DECLI_S3_BUCKET` | Бакет для архивов при `DECLI_STORAGE=s3` |
| `DECLI_S3_ENDPOINT`, `DECLI_S3_REGION` | Endpoint и регион S3-совместимого хранилища |
| `DECLI_S3_ACCESS_KEY_ID`, `DECLI_S3_SECRET_ACCESS_KEY`, `DECLI_S3_SESSION_TOKEN` | Учётные данные S3; передаются только через env и не логируются |
| `DECLI_OIDC_ISSUER`, `DECLI_OIDC_CLIENT_ID` | Включают OIDC-провайдер вместо статических токенов (задаются вместе) |
| `DECLI_OIDC_AUDIENCE`, `DECLI_OIDC_PERMISSIONS` | Ожидаемая audience (по умолчанию client id) и права OIDC-пользователя (по умолчанию `publish`) |

`deploy/.env` не коммитится. `deploy/smoke-key.json` — **только для разработки**; для реального развёртывания замените ключ и `DECLI_TRUSTED_KEYS`.

## Данные

- `registry-db` — PostgreSQL.
- `registry-data` — архивы пакетов в режиме `local` (по умолчанию).
- `DECLI_S3_BUCKET` — архивы, опубликованные после переключения на `s3`.

Режим `s3` пишет новые архивы в бакет (`blobs/<digest>.tar.gz`) и продолжает читать уже опубликованные локальные архивы из `registry-data`. Поэтому включение S3 и откат на `local` не теряют существующие данные; архивы, опубликованные только в S3, при откате требуют доступа к тому же бакету. Секреты S3 не попадают в образ и логи.

Данные переживают `docker compose down` и обновление образа. Полный сброс:

```bash
docker compose down -v
```

## Обновление и откат

```bash
# обновление
DECLI_VERSION=v2 docker compose up -d

# откат на совместимую схему
DECLI_VERSION=v1 docker compose up -d
```

Миграции выполняются one-shot сервисом `migrate` до старта registry. Если миграция несовместима назад, откат требует backup/restore, а не смены тега.

## Логи и диагностика

```bash
docker compose logs -f registry
docker compose logs migrate
docker compose ps
```

Если `readyz` возвращает `503`, проверьте `docker compose logs db migrate registry`: причина в поле `reason` (`database`, `migrations`, `storage`).

## Внешний доступ

Server Web UI доступен по адресу `http://127.0.0.1:${REGISTRY_PORT:-8080}/ui`. По умолчанию стек публикует только loopback-порт.

Для внешнего доступа нужен reverse proxy с TLS перед registry. Текущий стенд `myContabo-1` использует отдельный Caddy-контейнер на порту `18084` с автоматическим Let's Encrypt-сертификатом; эта конфигурация пока не входит в репозиторий и должна быть оформлена отдельным deployment-изменением.

Client Web UI, Client Web UI bundling и UI Kit в этот стек не входят.
