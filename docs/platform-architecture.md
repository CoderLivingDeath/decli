# Целевая архитектура платформы DeclI

Модель компонентов и раскладка монорепозитория, к которой платформа движется по [дорожной карте](./roadmap.md). Документ описывает границы и направление зависимостей, а не текущую реализацию; сегодняшнее устройство runtime — в [architecture.md](./architecture.md).

## 1. Принципы

- **Направление зависимостей — от поздних этапов к ранним.** Компонент этапа N может зависеть только от компонентов этапов ≤ N. Обратные стрелки запрещены.
- **Ядро не знает о платформе.** `core` и `schema` не импортируют клиент, реестр, протокол или UI.
- **Протокол не знает о кодеках.** Семантика событий определяется один раз; JSONL, CBOR и YAML — сменные адаптеры.
- **Приложения собираются из пакетов.** `apps/*` — точки входа и композиция; логика живёт в `packages/*`.
- **Одна спецификация — много интерфейсов.** CLI, формы, SDK и AI-адаптеры читают одно нормализованное представление.
- **Границы доверия явные.** Локальный UI — только loopback; реестр — удалённая сторона; подпись не заменяет изоляцию.

## 2. Компоненты

| Компонент | Ответственность | Этап | Зависит от |
|---|---|---|---|
| **Schema** | Нормализованная спецификация CLI, Zod-схема, загрузчики JSON/TOML/YAML/TS, `$include`, валидация конфига | 01 | внешние парсеры (`zod`, `yaml`, `smol-toml`) |
| **Core** | Разбор argv, приведение типов, хуки, help, логирование, реестр хранилищ, исполнение обработчиков, публичный API | 01 | Schema |
| **Builder** | Сборка приложения в один ESM-файл: сбор ссылок, virtual entry, `Bun.build`, `runEmbedded` | 01 | Core, Schema |
| **Package Manager** | Манифест пакета, архив, digest, подпись, локальный кэш, установка/обновление/удаление | 02 | Schema, Core |
| **Registry** | Каталог, версии, публикация, поиск, аутентификация, хранение пакетов, аудит | 02 | Package Manager, PostgreSQL, файловое хранилище |
| **Client** | Процесс `decli`: грамматика платформенных команд, связывание Core и Package Manager, локальный API для UI | 02 | Core, Schema, Package Manager |
| **Protocol** | Конверт событий, идентификаторы, последовательности, ревизии, правила целостности и идемпотентности | 04 | — |
| **Codecs** | JSONL (этап 04), CBOR sequences и YAML stream (этап 07) | 04 / 07 | Protocol |
| **Transports** | stdio и HTTP streaming (этап 04), SSE и WebSocket (этап 07) | 04 / 07 | Protocol |
| **Streaming** | Сборка приложения из событий: assembler, динамический реестр команд, граф зависимостей, фиксация ревизий | 04 | Protocol, Core, Schema |
| **Workflow** | Планировщик шагов, исполнитель, сохранение и восстановление состояния | 05 | Core, Streaming |
| **Generation** | Генерация следующего шага по результату исполнения, контракт AI-адаптера | 06 | Workflow, Protocol |
| **SDK** | Программные дескрипторы команд, аргументов и опций для внешних интерфейсов | 03 | Schema |
| **UI Kit** | Общие компоненты интерфейсов (React + Tailwind/shadcn) | 03 | — |
| **UI Forms** | Генерация форм из спецификации | 03 | Schema, SDK, UI Kit |
| **UI Terminal** | Терминальное представление (xterm.js) внутри клиентского UI | 03 | UI Kit |
| **Server Web UI** | Каталог, публикация, версии, пользователи, аудит | 03 | SDK, Registry HTTP API, UI Kit |
| **Client Web UI** | Каталог, установка, запуск, формы, история, потоковое создание; поставляется отдельной статической сборкой, которая скачивается и кэшируется | 03 | SDK, Client API, UI Kit, UI Forms, UI Terminal |

Пояснения:

- **Builder** пока живёт внутри `packages/core` как модуль сборки. Отдельный `packages/builder` появляется только если этапу 02 понадобится независимая сборка пакетов; до этого отдельный пакет не создаётся.
- **Registry** — серверное приложение (`apps/registry`), а не библиотека; Server Web UI обращается к нему по HTTP.
- **Client** — приложение (`apps/client`), которое использует пакеты; сам `decli` остаётся одной точкой входа.
- **SDK** не исполняет команды: он только описывает спецификацию для генераторов интерфейсов.

**Текущая реализация этапа 03:** Server Web UI сделан server-rendered внутри `apps/registry` (`app.ts`, `web.ts`); Client Web UI собран в `apps/client-web`, обслуживается `apps/client/src/ui` и использует `packages/sdk` и `packages/ui-forms`. Отдельных `apps/server-web` и `packages/ui-kit` пока нет: разделение из таблицы остаётся целевой архитектурой.

### Направление зависимостей

Стрелка означает «зависит от». Все стрелки идут от позднего этапа к раннему или внутри одного этапа.

```mermaid
flowchart TB
  subgraph L01["Этап 01"]
    schema["Schema"]
    core["Core"]
    builder["Builder"]
  end

  subgraph L02["Этап 02"]
    pm["Package Manager"]
    client["Client"]
    registry["Registry"]
  end

  subgraph L03["Этап 03"]
    sdk["SDK"]
    uikit["UI Kit"]
    uiforms["UI Forms"]
    uiterm["UI Terminal"]
    serverweb["Server Web UI"]
    clientweb["Client Web UI"]
  end

  subgraph L04["Этап 04"]
    protocol["Protocol"]
    codecs["Codecs"]
    transports["Transports"]
    streaming["Streaming"]
  end

  subgraph L05["Этап 05"]
    workflow["Workflow"]
  end

  subgraph L06["Этап 06"]
    generation["Generation"]
  end

  schema --> core
  core --> builder
  core --> pm
  schema --> pm
  pm --> client
  pm --> registry
  schema --> sdk
  sdk --> uiforms
  uikit --> uiforms
  sdk --> serverweb
  uikit --> serverweb
  client --> clientweb
  uiforms --> clientweb
  uiterm --> clientweb
  uikit --> uiterm
  protocol --> codecs
  protocol --> transports
  protocol --> streaming
  core --> streaming
  schema --> streaming
  core --> workflow
  streaming --> workflow
  workflow --> generation
  protocol --> generation
```

Зависимости внутри одного этапа разрешены (Client → Package Manager, Streaming → Protocol). Зависимость «ранний этап → поздний» — архитектурная ошибка. Codecs и Transports показаны на этапе 04 в базовом виде; их расширение на этапе 07 не меняет направление стрелок.

## 3. Целевая раскладка

```
decli/
├── apps/
│   ├── client/            # процесс decli: платформенные команды, локальный API
│   ├── registry/          # сервер реестра (Hono)
│   ├── server-web/        # серверный веб-интерфейс (React + Vite)
│   └── client-web/        # клиентский веб-интерфейс (React + Vite)
│
├── packages/
│   ├── schema/            # спецификация, схема, форматы, $include
│   ├── core/              # runtime, хранилища, сборка (build), публичный API
│   ├── package-manager/   # манифест, архив, digest, установка, кэш
│   ├── sdk/               # дескрипторы для интерфейсов
│   ├── protocol/          # конверт событий и правила ревизий
│   ├── streaming/         # assembler, command-registry, dependency-graph, event-bus
│   ├── workflow/          # scheduler, executor, state
│   ├── codecs/            # jsonl, cbor, yaml
│   ├── transports/        # stdio, http, sse, websocket
│   ├── security/          # подписи, политики исполнения, ключи
│   ├── ui-kit/            # общие компоненты
│   ├── ui-forms/          # генерация форм
│   └── ui-terminal/       # терминальное представление
│
├── spec/                  # нормативная спецификация формата
├── docs/                  # документация, дорожная карта, ADR
├── examples/
├── tests/                 # межпакетные интеграционные тесты
├── deploy/                # docker-compose, Caddy
└── package.json           # Bun workspaces
```

Пакеты создаются по мере начала этапа, а не все сразу: `schema`, `core` — этап 01; `package-manager` — этап 02; `sdk`, `ui-*` — этап 03; `protocol`, `streaming` — этап 04; `workflow` — этап 05; `generation` — этап 06; `codecs` и `transports` расширяются на этапе 07. `security` появляется вместе с подписями на этапе 02 и расширяется политиками на этапе 07.

Client Web UI собирается в статический бандл и поставляется отдельно: `apps/client-web` — исходники сборки, а клиент скачивает совместимую сборку, проверяет digest и кэширует её (ADR-0010). Метаданные реестра живут в PostgreSQL (ADR-0009).

## 4. Отображение бывшего `src/`

Перенос выполнен изменением `add-workspace-layout`.

| Было | Куда переехало | Примечание |
|---|---|---|
| `src/config/schema.ts`, `src/config/formats.ts`, `src/config/issues.ts` | `packages/schema` | Схема, загрузчики и `$include`; без runtime-зависимостей |
| `src/runtime/` | `packages/core` | argv, bind, hooks, validators, help, logger, context, handlers, run |
| `src/storage/` | `packages/core` | Реестр хранилищ и пути остаются частью runtime |
| `src/build/` | `packages/core` | Модуль сборки; выделение в `packages/builder` — только при необходимости |
| `src/bin/decli.ts` | `apps/client` | Точка входа процесса; грамматика платформенных команд добавляется здесь |
| `src/index.ts` | `packages/core` (публичный вход) | Реэкспорт публичного API сохраняется |
| `src/validate.ts` | `packages/core` (служебный CLI) | Валидация конфигов и хранилищ |
| `tests/` | `tests/` + unit-тесты рядом с пакетами | Интеграционные сценарии остаются в корне |
| `spec/`, `examples/`, `docs/` | без переезда | Остаются в корне репозитория |

## 5. Перенос в workspace

Перенос выполнен отдельным механическим изменением `add-workspace-layout` после описания поведения этапа 02 и до роста серверного кода реестра.

Выполненные шаги:

1. Включить Bun workspaces (`apps/*`, `packages/*`), сохранить корневые скрипты `test`, `typecheck`, `validate`, `build`.
2. Переместить модули по таблице раздела 4 без изменения содержимого.
3. Сохранить bin `decli` и публичный API: `runCli`, `runProgram`, `loadConfig`, `validateConfig`, `buildBundle`, а также экспортируемые типы.
4. Прогнать `bun test tests`, `bun x tsc --noEmit`, `bun run validate:examples` до и после переноса; результаты должны совпасть.
5. Только после зелёного прогона добавлять новые пакеты этапов.

Правила:

- **Никаких поведенческих изменений в механическом переносе.** Если тест требует правки кода, перенос разделяется на два изменения.
- **`packages/core` остаётся Node-совместимым.** Сборка бандла поддерживает `platform: "node" | "bun"`; `bun:sqlite`, `Bun.*` и другие Bun-only API в core не попадают.
- **Bun-only допустим только в клиентских пакетах.** `package-manager` может использовать `bun:sqlite`; это фиксируется в его документации.
- **Откат** — revert механического изменения: старые пути восстанавливаются, поведение не менялось.

## 6. Границы доверия

- **Клиент** исполняет код локально и имеет полные права процесса. Изоляция недоверенных обработчиков не входит в MVP: это отдельная будущая задача `add-execution-sandbox` после этапа 07.
- **Реестр** — удалённая сторона: публикация, каталог и подписи. Метаданные хранятся в PostgreSQL, токены — только в виде hash; доступа к локальным файлам клиента нет.
- **Клиентский веб-интерфейс** слушает только `127.0.0.1:7373`, проверяет Origin/CSRF и использует токен сессии; его статическая сборка скачивается с проверкой digest и кэшируется.
- **Server Web UI** использует cookie с registry-токеном (`HttpOnly`, `SameSite=Strict`), проверяет права `publish`/`admin` и не получает доступа к локальным файлам клиента.
- **Секреты** (токены реестра, ключи подписи) не попадают в манифест, логи, help и сообщения об ошибках.
- **Подпись** подтверждает происхождение и целостность ревизии, но не безопасность кода.

Схема границ доверия:

```mermaid
flowchart LR
  user["Пользователь"] --> browser["Браузер"]
  browser -->|"127.0.0.1:7373<br/>Origin/CSRF + токен сессии"| api["Локальный API"]
  api --> runtime["Runtime / Client"]
  runtime -->|"локальные файлы"| local[("Локальное CAS-хранилище")]
  runtime -->|"HTTPS"| registry["Registry"]
  registry --> remote[("PostgreSQL и хранилище пакетов")]
```

## 7. Ссылки

- [Дорожная карта](./roadmap.md)
- [ADR: решения платформы](./adr/README.md)
- [Текущая архитектура runtime](./architecture.md)
- [Публичный API](./api.md)
