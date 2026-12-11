# Команды

Справочник по текущим командам `decli`: runtime, platform-клиент, сборка, registry и разработка.

В репозитории `decli` можно заменить на:

```bash
bun run cli
# или
bun apps/client/src/bin/decli.ts
```

## Runtime CLI

| Команда | Назначение |
|---|---|
| `decli --help`, `decli -h` | Справка runner’а |
| `decli --version`, `decli -V` | Версия runner’а |
| `decli <config>` | Top-level справка описанного CLI |
| `decli <config> --help` | Справка по конфигу |
| `decli <config> --version` | Имя и версия из конфига |
| `decli <config> <command> [args...]` | Выполнить команду |
| `decli <config> <command> --help` | Справка по команде |
| `decli <config> <command> --version` | Версия CLI |
| `decli --watch <config> <command> [args...]` | Перезапускать команду при изменении конфига |
| `decli <config> <command> --dry-run` | Показать разрешённые значения без вызова handler |
| `-v`, `--verbose` | Подробный вывод |
| `-q`, `--quiet` | Тихий режим |

Примеры:

```bash
decli spec/example.json --help
decli spec/example.json greet World
decli spec/example.json hi World --times 3 --shout
decli spec/example.json build ./manifest.json --out ./dist
```

`--help`/`--version` до пути к конфигу относятся к runner’у, после — к описанному CLI.

### Watch, dry-run и язык

- `--watch` (`-w`) ставится до пути к конфигу: `decli --watch ./cli.json greet World`. Команда выполняется сразу, затем повторно после каждого изменения файла конфига (каталог наблюдается, поэтому атомарные сохранения тоже ловятся). Ошибка конфига не останавливает наблюдение. Ctrl+C завершает процесс.
- Watch перечитывает JSON, TOML, YAML и XML. TS/JS-конфиги и handler-модули кэшируются Bun: их правки требуют перезапуска процесса.
- `--dry-run` можно ставить до или после имени команды (до `--`). Печатаются разрешённая команда и значения аргументов/опций, включая env и defaults; handler, `afterParse`/`beforeRun`/`afterRun` и фазы storages (`onLoad`/`onRun`) не выполняются. Валидаторы значений и команды по-прежнему работают: неверное значение даёт код `2`. Успешный dry-run завершается с кодом `0`.
- Язык справки и ошибок: `DECLI_LANG=ru` (или `LANG`/`LC_ALL`/`LC_MESSAGES` с префиксом `ru`). По умолчанию английский. Тексты из конфига (описания команд) не переводятся; диагностика schema и storages остаётся английской.

## Platform-команды

| Команда | Назначение |
|---|---|
| `decli pack --config <path> --key <key.json> [--out <archive>] [--include <path>]... [--version <v>]` | Собрать и подписать пакет |
| `decli login <registry> --token <token>` | Сохранить токен registry |
| `decli logout <registry>` | Удалить сохранённый токен |
| `decli search <query> [--json] [--registry <url>]` | Поиск пакетов |
| `decli publish <archive> [--registry <url>] [--token <token>]` | Опубликовать пакет |
| `decli install <archive\|name[@version]> [--registry <url>] [--ui-source <url>]` | Установить пакет и предзагрузить UI-сборку |
| `decli update <name[@version]> [--channel stable\|beta] [--registry <url>]` | Обновить установленный пакет |
| `decli update --all [--channel stable\|beta] [--registry <url>]` | Обновить все установленные пакеты |
| `decli list` | Показать установленные пакеты |
| `decli uninstall <name[@version]>` | Удалить установленный пакет |
| `decli run <name[@version]> <command> [args...]` | Запустить команду установленного пакета |
| `decli workflow run <workflow-file>` | Запустить workflow с новым run id |
| `decli workflow resume <workflow-file> [--run <id>]` | Продолжить прерванный workflow |
| `decli ui [--host <loopback>] [--port <port>] [--ui-source <url>]` | Поднять локальный клиентский интерфейс |

Особенности:

- `decli pack` без `--key` берёт `DECLI_SIGNING_KEY`.
- `--include` можно повторять.
- `decli install name` ставит `latest` — старшую стабильную видимую версию.
- `decli update <name>@beta` и `decli update --all --channel beta` разрешают `beta` в старшую версию канала, включая prerelease. Точная ссылка `name@version` каналы не использует.
- Повторный `decli update` той же версии печатает `is up to date` и не меняет store; при ошибке скачивания или проверки рабочая версия остаётся установленной.
- `decli install` после проверки пакета скачивает совместимую UI-сборку из `--ui-source` / `DECLI_UI_SOURCE`, чтобы первый `decli ui` работал офлайн. Уже проверенный кеш переиспользуется; сбой предзагрузки печатается предупреждением и не меняет код установки.
- Registry выбирается так: `--registry` → `DECLI_REGISTRY` → `http://127.0.0.1:8080`.
- Если токен сохранён через `decli login`, `search`, `install` и `update` отправляют его автоматически. Это нужно для internal-пакетов.
- `decli ui` слушает только loopback: `127.0.0.1` (по умолчанию), `localhost` или `::1`; другой host — usage error с кодом `2`. Порт по умолчанию `7373`.
- UI-сборка берётся из `--ui-source` / `DECLI_UI_SOURCE` или из проверенного кеша `DECLI_HOME/ui`. Вне loopback источник обязан использовать `https:`.
- HTML содержит одноразовый `<meta name="decli-session">`; токен требуется в заголовке `X-Decli-Session` на каждом `/api/v1`-запросе и не пишется в логи или файлы.

## Workflow

Workflow-документ описывает последовательные шаги, которые вызывают команды существующих конфигов. Формат — JSON, TOML, YAML или TS; шаги ссылаются на конфиг через `config` (общий для workflow или отдельный у шага).

```json
{
  "specVersion": 1,
  "name": "release",
  "config": "./cli.json",
  "steps": [
    { "id": "inspect", "command": "status" },
    { "id": "prepare", "command": "bundle", "options": { "minify": true } },
    { "id": "verify", "command": "check", "args": { "target": "${steps.prepare.stdout}" } }
  ]
}
```

```bash
decli workflow run ./workflow.json
decli workflow resume ./workflow.json
decli workflow resume ./workflow.json --run 0f5c2b1e-...
```

- `run` всегда создаёт новый запуск и печатает его run id.
- `resume` без `--run` продолжает самый свежий запуск этого workflow со статусом `running`; с `--run` — указанный.
- Шаги выполняются строго по порядку; `args`/`options` переводятся в argv по описанию команды, а `${steps.<id>.exitCode|stdout|stderr}` подставляет результат более раннего шага.
- Состояние лежит вне проекта: `%LOCALAPPDATA%\decli\workflows` (Windows), `~/Library/Application Support/decli/workflows` (macOS), `$XDG_DATA_HOME/decli/workflows` или `~/.local/share/decli/workflows` (Unix). Запуск хранится как `<workflow-id>/<run-id>.json` и пишется атомарно после каждого шага.
- Повторный `resume` завершённого или failed-запуска отклоняется.
- Публичный API: `runWorkflow` и `resumeWorkflow` из `decli/workflow`.

Коды выхода workflow:

| Код | Значение |
|---|---|
| `0` | Все шаги выполнены |
| `1` | Шаг завершился с ненулевым кодом; следующие шаги не запускались |
| `2` | Неверный workflow, команда, зависимость или ссылка, неизвестный run, несовместимое состояние |

## Adaptive generation

Адаптивный документ — тот же workflow-документ с обязательным блоком `generation`. После каждого успешного шага клиент отправляет один запрос настроенному генератору и выполняет предложенный шаг, пока генератор не ответит `stop` или не будет достигнут `maxSteps`.

```json
{
  "specVersion": 1,
  "name": "release",
  "config": "./cli.json",
  "steps": [{ "id": "inspect", "command": "status" }],
  "generation": {
    "adapter": "http",
    "endpoint": "https://generator.example/v1/next-step",
    "tokenEnv": "DECLI_GENERATION_TOKEN",
    "timeoutMs": 30000,
    "maxSteps": 8
  }
}
```

- Блок и сам документ строгие: неизвестные поля — ошибка загрузки (`2`). Документ без `generation` остаётся статическим workflow.
- `adapter` в MVP только `"http"`. `endpoint` обязателен и должен быть абсолютным URL; HTTPS обязателен вне loopback, plain HTTP разрешён только для `localhost`, `127.0.0.1` и `::1`.
- `timeoutMs` — целое `1000..300000`, по умолчанию `30000`; `maxSteps` — целое `1..64`, по умолчанию `8` и считает только сгенерированные шаги. Достижение лимита завершает запуск с причиной `max-steps`.
- `tokenEnv` необязателен и должен совпадать с `^[A-Z_][A-Z0-9_]*$`. Токен читается из env при каждом запросе и уходит только в заголовке `authorization`; `DECLI_TOKEN`, `DECLI_ADMIN_TOKEN`, `DECLI_SIGNING_KEY` и `DECLI_PRIVATE_KEY` запрещены.
- Запрос — JSON с `protocolVersion: 1`, `runId`, нормализованным `workflow` (имя, канонический digest, id/command/source объявленных шагов), каталогом `commands`, `history`, `lastResult`, `remainingSteps` и `limits`. Пути конфигов, значения статических входов, env, cwd и абсолютные пути не отправляются.
- Ответ — строго `{"protocolVersion":1,"decision":"step","step":{...}}` или `{"protocolVersion":1,"decision":"stop","reason"?}`. Свободный текст, `status`, селекторы ревизии и неизвестные поля отклоняются; завершение шага определяется только локальным exit code.
- Транспорт: один `POST` с `content-type: application/json`, `accept: application/json`, `redirect: "error"` и `AbortSignal.timeout`. Повторов нет. Non-2xx, timeout, сетевая ошибка, не-JSON content type, тело больше 256 KiB и битый JSON — ошибка generation.
- Предложенный шаг проверяется теми же правилами, что и объявленный (id, команда, аргументы, опции, зависимости и `${steps.<id>.<field>}`), и тем же закреплённым снимком конфига. Изменение документа или конфига во время запуска отклоняет шаг.
- Вывод завершённых шагов уходит на endpoint: каждый поток обрезается до 16 KiB, весь запрос — до 1 MiB (сначала обрезаются самые старые выводы). Редактирования секретов в выводе нет — не включайте generation для workflow, чей вывод нельзя отправлять.
- Отчёт: строка на шаг (`declared`/`generated`, статус, exit code), затем строка с именем workflow, run id, статусом и причиной остановки; при сбое generation печатается его kind без токена и тела ответа.
- `decli workflow resume` адаптивный документ не продолжает (exit `2`); adaptive resume отложен. Публичный API: `runAdaptiveWorkflow`, `HttpGenerationAdapter` и `createAdapter` из `decli/generation`.

## Сборка и валидация

| Команда | Назначение |
|---|---|
| `decli build --config <path>` | Собрать single-file ESM или CJS bundle |
| `decli build --config <path> --no-minify` | Собрать без минификации |
| `decli build --config <path> --sourcemap` | Добавить inline source map |
| `bun packages/core/src/validate.ts <config...>` | Проверить конфиги |
| `bun packages/core/src/validate.ts --json <config...>` | JSON-отчёт для CI |
| `bun packages/core/src/validate.ts --storages <config...>` | Проверить хранилища read-only |
| `bun run validate:examples` | Проверить четыре эталонных конфига |
| `bun run validate <files...>` | Проверить переданные файлы |

`bun run validate` без файлов печатает usage и завершается с кодом `2`.

## Streaming (библиотека)

Streaming не добавляет CLI-команду и не меняет конфиг: `decli` по-прежнему запускает только описанные в конфиге команды. Поток событий встраивается в хост как библиотека из четырёх пакетов.

| Пакет | Что даёт |
|---|---|
| `@decli/protocol` | `StreamEvent`, `StreamHello`, `parseStreamHello`, `StreamSession`, `ReplayGuard`, `ProtocolError`, capabilities `codec.cbor`/`codec.yaml` |
| `@decli/codecs` | общая граница `encodeEvent`/`decodeStream`/`createCodec`, JSONL, CBOR и YAML кодеки, `CodecError` |
| `@decli/transports` | `StdioTransport`, `runStreamSession`, `handleStreamRequest`, `handleWebSocketRequest` и `streamWebSocketHandler` |
| `@decli/streaming` | `Assembler`, `CommandRegistry`, `RevisionStore`, `DependencyGraph` |

Событие остаётся одним и тем же конвертом независимо от кодека и транспорта. Кодек кодирует и разбирает события, но не добавляет, не переименовывает и не переосмысливает поля конверта.

### Выбор кодека

Кодеки взаимозаменяемы: `"jsonl" | "cbor" | "yaml"`. JSONL — значение по умолчанию и единственный кодек, который не требует отдельного объявления.

```ts
import { createCodec, decodeStream, encodeEvent } from "@decli/codecs";

const bytes = encodeEvent(event);                 // JSONL, как в stage 04
const cbor = encodeEvent(event, { codec: "cbor" });
const codec = createCodec("yaml");                // encode(event) и decode(chunks)
```

- `encode(event) => Uint8Array` возвращает байты; JSONL-строку по-прежнему даёт `encodeJsonl`.
- `decode(chunks) => events` инкрементален и выдаёт только целые события.
- Ошибка любого кодека — `CodecError` с стабильным `code` и позицией: строка, элемент или документ. После ошибки кодек терминален, следующие события не применяются.
- Селектор никогда не угадывается по байтам: HTTP берёт его из `content-type`/`accept`, stdio — из опции `codec`, WebSocket — из тех же заголовков upgrade-запроса.

### Capabilities

- `codec.cbor` и `codec.yaml` — имена возможностей из handshake. Они сохраняются в `StreamSession.capabilities` и попадают в `stream.ready`.
- JSONL не требует capability.
- Незнакомые capabilities игнорируются и не открывают типы событий.
- Потребитель не применяет CBOR или YAML, если `stream.hello` не объявил соответствующий `codec.*`: поток отклоняется с `codec_not_announced` до первого применённого события.

### Content types и Accept

| Направление | Заголовок | Кодек |
|---|---|---|
| Запрос | `content-type: application/x-ndjson` | JSONL |
| Запрос | `content-type: application/cbor-seq` | CBOR sequence |
| Запрос | `content-type: application/yaml` | YAML documents |
| Ответ | `accept: application/x-ndjson`, пусто, `application/*`, `*/*` | NDJSON |
| Ответ | `accept: application/cbor-seq` | CBOR sequence |
| Ответ | `accept: application/yaml` | YAML documents |
| Ответ | `accept: text/event-stream` | SSE (JSON-записи) |

- Чужой `content-type` — `415` до чтения тела.
- `accept`, который не допускает ни SSE, ни один из кодеков, — `406` до чтения тела.
- `stream.ready` — первое событие результата, `stream.summary` — последнее при любом кодеке.

### CBOR profile

- RFC 8949 sequence: одно событие — ровно один data item, без внешнего массива, тега или префикса длины.
- Encoder пишет только definite-length items, shortest-form integers и lengths, UTF-8 text keys и finite binary64 для нецелых чисел.
- Принимается только JSON data model: `null`, booleans, safe integers, finite numbers, UTF-8 strings, arrays и maps со строковыми ключами.
- Отклоняются теги, indefinite-length items, byte strings, bignums, другие simple values, `NaN`/`Infinity` и нестроковые ключи.
- Один item ограничен 1 MiB; ошибки — `codec_malformed_item`, `codec_truncated_item`, `codec_unsupported_item`, `codec_item_too_long` с 1-based item index и 0-based offset.

### YAML profile

- Одно событие — один YAML-документ; encoder пишет `---` перед каждым документом и не пишет `...`.
- Используется core schema и только JSON-совместимые значения: strings, booleans, null, finite numbers, arrays и mappings со строковыми ключами.
- Отклоняются custom tags, anchors, aliases, merge keys, duplicate keys и не-JSON-конструкции (timestamp, binary, set, ordered map, complex key). Application objects не конструируются.
- Timestamp-подобная строка должна быть в кавычках; encoder сам кавычит такие строки.
- Один документ ограничен 1 MiB; ошибки — `codec_malformed_document`, `codec_unsupported_construct`, `codec_duplicate_key`, `codec_document_too_long` с 1-based document index.

### stdio

```ts
import { Assembler } from "@decli/streaming";
import { StdioTransport } from "@decli/transports";

const assembler = new Assembler();
const transport = new StdioTransport({ codec: "jsonl" }); // JSONL по умолчанию

await transport.read(async (value, position) => {
  for (const result of (await assembler.accept(value, { position })).results) {
    await transport.write(result);
  }
});

for (const result of assembler.finish().results) {
  await transport.write(result);
}

process.exitCode = assembler.exitCode;
```

Одна сессия на процесс: stdin — события производителя, stdout — только события выбранного кодека, stderr — диагностика. Конец stdin завершает поток. `runStreamSession({ codec })` делает то же с обработкой `CodecError` и кодами выхода.

### HTTP

```ts
import { Assembler } from "@decli/streaming";
import { handleStreamRequest } from "@decli/transports";

const assembler = new Assembler();

const server = Bun.serve({
  fetch: (request) =>
    handleStreamRequest(request, {
      async onEvent(value, position, session) {
        for (const result of (await assembler.accept(value, { position })).results) {
          await session.write(result);
        }
      },
      async onEnd(session) {
        for (const result of assembler.finish().results) {
          await session.write(result);
        }
      },
    }),
});
```

Ошибку чтения или разбора транспорт отдаёт в `onError`; хост сам формирует по ней `stream.error`. Контракт запроса:

- `POST /v1/streams`, режим `one-way` (заголовок `X-Decli-Stream-Mode` можно не передавать); `duplex` отклоняется.
- До чтения тела: `404` неизвестный путь, `405` не POST, `415` чужой `content-type`, `400` неподдерживаемый режим или пустое тело, `406` неприемлемый `accept`. Это JSON-ответы `{ code, message }`.
- Тело запроса и тело ответа выбираются независимо: например, CBOR-запрос может получить NDJSON-ответ.
- После старта потока ошибки протокола и сборки идут в теле как `stream.error`, последним событием всегда приходит `stream.summary`.

### SSE

Тот же `POST /v1/streams` отвечает SSE, если клиент просит `Accept: text/event-stream`. Каждый результат — одна запись:

```text
event: decli
data: {"seq":1,"type":"stream.ready","id":"stream.ready-1","payload":{...}}

```

- `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store`.
- SSE всегда переносит JSON-записи, независимо от кодека тела запроса.
- `stream.ready` — первая запись, `stream.summary` — последняя; после неё ответ закрывается.
- `id:` и `retry:` не отправляются. Реконнект и resume в MVP не поддержаны; клиент повторяет сессию целиком.
- `Accept`, который не допускает ни SSE, ни один из кодеков, отклоняется с `406` до чтения тела.

```ts
const response = await fetch("http://127.0.0.1:8080/v1/streams", {
  method: "POST",
  headers: { "content-type": "application/x-ndjson", accept: "text/event-stream" },
  body: producerNdjson,
});
```

### WebSocket

Одна сессия на соединение: `GET /v1/streams/ws` с сабпротоколом `decli.stream.v1`.

- Кодек производителя выбирается `content-type` upgrade-запроса, кодек результатов — `accept`. Без заголовков обе стороны работают в JSONL.
- JSONL: один текстовый кадр — одна JSON-строка события; binary-кадр — `stream.error` `codec_unsupported_construct`, затем `stream.summary` и закрытие `1003`.
- CBOR: один бинарный кадр — один item; YAML: один текстовый кадр — один документ.
- Пустой текстовый кадр завершает события производителя (у WebSocket нет half-close).
- Сервер отправляет по одному кадру на результат и закрывает соединение кодом `1000` после `stream.summary`.
- Неразобранный или oversized кадр — `stream.error` с кодом кодека, затем `stream.summary` и закрытие `1002`.
- Неподдерживаемый `content-type` — HTTP `415`, неподдерживаемый `accept` — `406`, нет сабпротокола или он другой — `400` до upgrade.
- Переполнение буфера отправки закрывает сессию кодом `1011`; события не теряются молча. Реконнект, resume, мультиплексирование и вторая сессия на соединении не поддержаны.

```ts
const callbacks = {
  async onEvent(value, frame, session) { /* assembler.accept → session.write */ },
  async onEnd(session) { /* assembler.finish → session.write */ },
};
const server = Bun.serve({
  fetch: (request, bunServer) =>
    handleWebSocketRequest(request, bunServer, callbacks),
  websocket: streamWebSocketHandler(callbacks),
});
```

### Пределы и ошибки

| Предел | Значение |
|---|---|
| Одна JSONL-строка | 1 MiB |
| Один CBOR item | 1 MiB |
| Один YAML-документ | 1 MiB |
| Один WebSocket-кадр | 1 MiB (payload limit Bun — 2 MiB) |
| XML-документ `.decli.xml` | 8 MiB |
| Одно CDATA-тело XML | 1 MiB |

Кодековые ошибки не меняют смысл конверта: транспорт переносит их в `stream.error` и завершает сессию. Коды: `codec_malformed_line`, `line_too_long`, `codec_malformed_item`, `codec_truncated_item`, `codec_unsupported_item`, `codec_item_too_long`, `codec_malformed_document`, `codec_unsupported_construct`, `codec_duplicate_key`, `codec_document_too_long`, `codec_not_announced`.

`Assembler` применяет события транзакционно и публикует команду только после `command.commit`. Для help хост берёт `assembler.toCliConfig()`, для запуска — `pinRevision(commandId, "latest")` (или явный `sha256:...`), который проверяет digest и, при политике `require`, подпись.

Успешный поток завершается кодом `0`, отклонение протокола, сборки или проверки — `2`; `1` остаётся за ошибкой хоста или обработчика.

### Offline guarantee

Кодеки работают только с байтовыми буферами: тесты `tests/codecs` не открывают сокетов, не обращаются к registry, базе данных или сети. Параллельные потоки и loopback-серверы допускаются только в транспортных тестах на `127.0.0.1`. CBOR и YAML не загружают внешние схемы и не выполняют конструкторы из входных данных.

## Локальный клиентский интерфейс

```bash
decli ui
decli ui --host localhost --port 8080
decli ui --ui-source https://example.com/decli-ui
```

Сервер раздаёт `/` и `/assets/*` из проверенной UI-сборки, отвечает на `GET /api/v1/health` и завершается по `SIGINT`/`SIGTERM` с освобождением порта и остановкой дочерних запусков. Мутирующие запросы требуют точный `Origin`, совпадающий с `Host`; CORS-заголовки не выдаются. Токен сессии передаётся в заголовке `X-Decli-Session`.

| Метод и путь | Назначение |
|---|---|
| `GET /api/v1/apps?q=` | установленные приложения плюс результаты registry; при недоступном registry — `registry.status: "unavailable"` |
| `GET /api/v1/apps/{name}` | установленные и доступные версии, непустые команды (hidden скрыты, deprecated помечены) |
| `GET /api/v1/apps/{name}/commands/{command}` | дескриптор команды из `@decli/sdk`; `runnable: false` и `reason` для неподдерживаемых полей |
| `POST /api/v1/installs` | установка `{name, version?}` через `decli install`; `400` для плохой ссылки, `502` для сбоя registry |
| `POST /api/v1/runs` | запуск `{app, version?, command, values}`, ответ `202 {runId}` |
| `GET /api/v1/runs/{id}` | `status`, `stdout`, `stderr`, `exitCode`, `truncated`, `startedAt`, `finishedAt` |
| `POST /api/v1/runs/{id}/cancel` | остановка дочернего процесса |

Запуск выполняется дочерним процессом `decli run <name>[@version] <command> ...argv` без shell, поэтому stdout, stderr и exit code совпадают с терминалом. Каждый поток ограничен 1 MiB; при переполнении выставляется `truncated`, процесс не останавливается. Ошибки API возвращаются в конверте `{"error":{"code","message"}}` со статусами `400`, `401`, `403`, `404` и `502`.

## Registry и Server Web UI

| Команда | Назначение |
|---|---|
| `bun apps/registry/src/migrate.ts` | Применить миграции |
| `bun apps/registry/src/server.ts` | Запустить registry |
| `cd deploy && cp .env.example .env && docker compose up -d` | Поднять Docker Compose stack |
| `./smoke.sh` или `bash smoke.sh` | Smoke-проверка registry и UI |
| `docker compose ps` | Статус контейнеров |
| `docker compose logs -f registry` | Логи registry |
| `docker compose down` | Остановить, данные сохранить |
| `docker compose down -v` | Остановить и удалить данные |

Server Web UI:

```text
http://127.0.0.1:8080/ui
```

Для внешнего доступа нужен reverse proxy с TLS: стек по умолчанию публикует только loopback-порт. Текущий внешний стенд использует отдельный Caddy; его конфигурация пока не входит в репозиторий.

## HTTP API registry

| Метод и путь | Назначение |
|---|---|
| `GET /healthz` | Liveness |
| `GET /readyz` | Readiness |
| `GET /v1/packages?q=...` | Каталог и поиск |
| `GET /v1/packages/{name}` | Пакет и видимые версии |
| `GET /v1/packages/{name}/{version}` | Конкретная версия, включая скрытую |
| `GET /v1/packages/{name}/{version}/download` | Скачать архив |
| `POST /v1/packages` | Опубликовать архив, нужен `Bearer`-токен |
| `POST /v1/tokens` | Выдать токен (`name`, `permissions`), нужен `admin`; raw-значение возвращается один раз |
| `GET /v1/tokens` | Список токенов без raw и хешей, нужен `admin` |
| `POST /v1/tokens/{id}/revoke` | Отозвать токен, нужен `admin` |
| `GET /ui` | Server Web UI |
| `POST /ui/login` | Вход по токену |
| `POST /ui/logout` | Выход |
| `POST /ui/publish` | Публикация через UI |
| `POST /ui/packages/{name}/visibility` | Сменить `public`/`internal` |
| `POST /ui/packages/{name}/{version}/hide` | Скрыть или вернуть версию |
| `POST /ui/packages/{name}/{version}/delete` | Попытка удаления, всегда отклоняется |
| `GET /ui/tokens` | Выдача и отзыв токенов, нужен `admin` |
| `POST /ui/tokens` | Выдать токен, raw-значение показывается один раз |
| `POST /ui/tokens/{id}/revoke` | Отозвать токен |

Токены хранятся только в виде SHA-256-хеша. После отзыва запросы с токеном получают `401`; `DECLI_ADMIN_TOKEN` остаётся идемпотентным bootstrap-токеном и снова активируется при рестарте.

## Разработка

| Команда | Назначение |
|---|---|
| `bun install` | Установить зависимости |
| `bun test tests` | Основные тесты |
| `bun test tests/runtime/run.test.ts` | Один test-файл |
| `bun test tests/runtime/run.test.ts -t "renders top-level help"` | Один тест по имени |
| `bun test apps/registry/tests` | Тесты registry |
| `bun x tsc --noEmit` | Typecheck |
| `bun run check` | Typecheck + основные тесты |
| `make test` | Тесты |
| `make typecheck` | Typecheck |
| `make validate` | Validate spec + examples |
| `make examples` | Help example-проектов |
| `make build` | Собрать `spec/example.json` |
| `make clean` | Удалить данные/экспорт, логи сохранить |
| `make clean-logs` | Удалить логи примеров |

`bun test apps/registry/tests` без `DATABASE_URL` пропускает PostgreSQL-интеграцию; unit/web-тесты проходят без БД.

## Коды выхода

| Код | Значение |
|---|---|
| `0` | Успех |
| `1` | Ошибка handler’а, runtime или invalid config у validator’а |
| `2` | Ошибка usage/spec/validation |
| `0..255` | Число, возвращённое handler’ом, зажимается в диапазон |
