# Registry client

Команды `decli`, которые связывают локальный runtime с registry: упаковка, публикация, поиск, установка и запуск.

## Команды

| Команда | Назначение |
|---|---|
| `decli pack --config <path> --key <key.json> [--out <archive>] [--include <path>]... [--version <v>]` | Собрать и подписать пакет |
| `decli login <registry> --token <token>` | Сохранить токен |
| `decli logout <registry>` | Удалить токен |
| `decli search <query> [--json] [--registry <url>]` | Поиск в каталоге |
| `decli publish <archive> [--registry <url>] [--token <token>]` | Опубликовать пакет |
| `decli install <archive\|name[@version]> [--registry <url>] [--ui-source <url>]` | Установить пакет и предзагрузить UI-сборку |
| `decli list` | Показать установленные пакеты |
| `decli uninstall <name[@version]>` | Удалить установленный пакет |
| `decli run <name[@version]> <command> [args...]` | Запустить установленную команду |

В репозитории вместо установленного `decli` используйте `bun apps/client/src/bin/decli.ts`.

Registry берётся из `--registry`, затем `DECLI_REGISTRY`, затем `http://127.0.0.1:8080`. `decli install name` без версии ставит `latest` — старшую стабильную видимую версию.

Если для registry сохранён токен через `decli login`, команды `search` и `install` отправляют его автоматически. Это нужно для internal-пакетов и не мешает публичным.

После успешной установки `decli install` предзагружает совместимую UI-сборку из `--ui-source` или `DECLI_UI_SOURCE`, чтобы первый `decli ui` работал офлайн. Недоступный источник даёт предупреждение, а не ошибку установки.

## Быстрый старт

```bash
# 1. Собрать пакет
decli pack --config ./cli.json --key ./signing-key.json --out ./dist/infra-1.0.0.tar.gz

# 2. Войти в registry
decli login http://127.0.0.1:8080 --token "$DECLI_ADMIN_TOKEN"

# 3. Опубликовать
decli publish ./dist/infra-1.0.0.tar.gz

# 4. Найти и установить
decli search infra
decli install infra@1.0.0

# 5. Запустить
decli run infra status

# 6. Удалить
decli uninstall infra@1.0.0
```

## Видимость и скрытые версии

- Пакет может быть `public` или `internal`. Internal-пакеты не попадают в анонимный каталог и требуют токен для метаданных и скачивания.
- Версию можно скрыть. Скрытая версия не участвует в разрешении `latest`, но устанавливается по точной ссылке `name@version`.
- `latest` выбирает старшую стабильную версию; prerelease-версии пропускаются.
- Опубликованные версии не удаляются. Удаление отклоняется, версия остаётся доступной.

Видимостью и скрытием управляет серверный UI `http://<registry>/ui`; для этого нужен токен с правом `admin`.

## Ключ подписи

`pack` подписывает digest манифеста Ed25519-ключом. Формат файла:

```json
{
  "keyId": "release-key",
  "privateKey": "base64 PKCS#8"
}
```

Сгенерировать ключ можно так:

```bash
bun -e "const kp=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']); console.log(JSON.stringify({keyId:'release-key',privateKey:Buffer.from(await crypto.subtle.exportKey('pkcs8',kp.privateKey)).toString('base64'),publicKey:Buffer.from(await crypto.subtle.exportKey('raw',kp.publicKey)).toString('base64')}))"
```

Публичный ключ добавляется в `DECLI_TRUSTED_KEYS` registry:

```bash
DECLI_TRUSTED_KEYS='{"release-key":"<base64 public key>"}'
```

## Переменные

| Переменная | Назначение |
|---|---|
| `DECLI_HOME` | Каталог клиента, по умолчанию `~/.decli` |
| `DECLI_REGISTRY` | Registry по умолчанию |
| `DECLI_SIGNING_KEY` | JSON ключа вместо `--key` |
| `DECLI_TRUSTED_KEYS` | Доверенные public keys для проверки при установке |
| `SOURCE_DATE_EPOCH` | Детерминированный `createdAt` и timestamp архива |

## Что лежит в пакете

```text
manifest.json
decli.json
handlers/...
assets/...        # через --include
```

`decli.json` — нормализованный конфиг. Handler/validator ссылки копируются относительно каталога конфига. Inline-функции запрещены: их нельзя сериализовать.

## Локальное хранилище

```text
$DECLI_HOME/
├── credentials.json
├── store.db
├── blobs/<archive-sha256>.tar.gz
└── apps/<name>/<version>/
```

Установка сначала пишет blob, затем распаковывает объявленные файлы и только после этого коммитит запись в SQLite.

## Ограничения

- Нет разрешения зависимостей между пакетами.
- Нет garbage collection: удаление версии не удаляет общий blob.
- TS-конфиги с inline-функциями не упаковываются.
- Подпись проверяется при установке только если задан `DECLI_TRUSTED_KEYS`; registry проверяет её всегда.
- Sandbox для установленных handler'ов отсутствует.
