# Архитектура рантайма decli

План скелета, который принимает загруженную и провалидированную конфигурацию и исполняет её как CLI.

## 1. Границы

**Входит в рантайм:**

- загрузка конфига в любом синтаксисе (уже есть: `packages/schema/src/formats.ts`, `packages/schema/src/schema.ts`);
- разбор argv, приведение типов, проверки `required`/`choices`;
- вызов `validate`-обработчиков и `handler`;
- контекст, логирование, хуки, help/version, коды выхода.

**Не входит (отдельные этапы):**

- бандлинг (`bundle`) — M5;
- вложенные команды, i18n, watch-режим.

**Допущение:** dev-рантайм — Bun, обработчики грузятся как TS-модули напрямую. Node-совместимость появляется только в собранном бандле (`platform`).

---

## 2. Поток исполнения

```
process.argv
   │
   ├─ bootstrap: первый позиционный аргумент = путь к конфигу
   │            (decli <config> <command> [args...])
   ▼
loadConfig(file) ──► validateConfig(raw) ──► CliConfig
   │  читает файл и рекурсивно раскрывает $include
   │                        └─ ошибки → exit 2 (stderr)
   ▼
StorageRegistry: resolve paths
   │  (создаётся до разбора argv)
   ▼
resolveInvocation(argv)
   │  global flags: -h/--help, -V/--version, -v/--verbose, -q/--quiet, --dry-run
   │  первый не-флаг = команда или алиас
   │  --help/--version → early exit без storage I/O
   ▼
storage preflight ─► create onLoad
   │  required/format/env/validate → ошибки → exit 2
   ▼
parseArgs(command, tokens) ──► raw { positionals, options }
   ▼
coerce + bind ──► { args[], namedArgs{}, options{} }
   │  required / choices / типы → ошибки → exit 2
   ▼
hooks: beforeParse ─► afterParse
   ▼
validate (значения) ─► command.validate ─► create onRun
   ▼
beforeRun ─► handler(ctx.storages)
   │                                └─ throw/number → exit 1/его код
   ▼
hooks: afterRun ─► cleanup storages ─► exit code
```

`onError` вызывается на любой необработанной ошибке (и на usage-ошибки, если задан).

### Режимы запуска

| Команда | Поведение |
|---|---|
| `decli` | usage раннера, exit 2 |
| `decli --help` | справка раннера (форматы, синтаксис), exit 0 |
| `decli --version` | версия decli, exit 0 |
| `decli <config>` | конфиг без команды → usage спеки, exit 2 |
| `decli <config> <command> ...` | загрузка конфига и делегирование |

Грамматика:

```bash
decli <config> <command> [args...] [options...]

decli ./cli.json greet World --times 3
decli ./cli.toml greet World
decli ./cli.yaml greet World
decli ./cli.ts   greet World
```

- `<config>` — обязательный первый позиционный аргумент, путь относительно `cwd`.
- Расширение выбирает загрузчик: `.json`, `.toml`, `.yaml/.yml`, `.ts/.js`.
- Всё после `<config>` — пространство имён CLI из спеки; путь к конфигу в `ctx` не попадает (только `ctx.specPath`).
- `--help`/`--version` **до** конфига относятся к раннеру, **после** — к спеке.
- Собранный артефакт (`build`) использует ту же грамматику без `<config>`: `mycli <command> ...`.

---

## 3. Карта модулей

Текущая фактическая раскладка workspace описана в [development.md](./development.md). Эта карта — устройство runtime; часть путей в ней историческая, а `invocation.ts` уже не выделен: поиск команды и глобальные флаги живут в `run.ts`.

```
packages/
├── schema/                 # @decli/schema
│   ├── schema.ts           # Zod-схема
│   ├── formats.ts          # json/toml/yaml/ts + $include
│   └── issues.ts
└── core/                   # @decli/core
    ├── runtime/
    │   ├── run.ts              # runProgram / runCli, resolvePath, lifecycle
    │   ├── parse.ts            # токенизация argv (без знания типов)
    │   ├── bind.ts             # coercion + required/choices → BoundCommand
    │   ├── validators.ts       # вызов validate-скриптов
    │   ├── handlers.ts         # резолв ./x.ts#export, кэш модулей
    │   ├── context.ts          # Context / RunContext
    │   ├── hooks.ts            # реестр и запуск хуков
    │   ├── logger.ts           # уровни, sink, перехват log-хуком
    │   ├── help.ts             # рендер справки и usage
    │   ├── errors.ts           # UsageError / RuntimeFailure / коды
    │   └── types.ts            # внутренние типы рантайма
    ├── storage/
    │   ├── types.ts            # Storage / StorageHandle
    │   ├── paths.ts            # app/cwd/config/temp + проверка границ
    │   ├── registry.ts         # реестр, lifecycle, preflight/validate/cleanup
    │   ├── storages.ts         # config/env/log/temp/custom
    │   ├── content.ts          # чтение/запись и сериализация форматов
    │   ├── env.ts              # .env-парсер/сериализатор
    │   └── errors.ts           # StorageError
    ├── build/
    │   ├── cli.ts              # decli build
    │   ├── build.ts            # buildBundle + Bun.build
    │   ├── config.ts           # bundle defaults/ограничения
    │   ├── collect.ts          # handler-ссылки и include
    │   └── entry.ts            # virtual entry
    └── index.ts                # публичный API

apps/
├── client/
│   ├── bin/decli.ts        # #!/usr/bin/env bun, argv → runCli()
│   └── platform/           # pack, publish, install, run
└── registry/               # registry service
```

`packages/core/src/index.ts` переэкспортирует `runCli`, `validateConfig`, `loadConfig`, типы; корневой пакет `decli` реэкспортирует его для self-import.

---

## 4. Публичный API

```ts
export interface RunOptions {
  configPath: string;
  argv?: readonly string[];              // без process.argv[0..1]
  cwd?: string;
  stdout?: { write(chunk: string): void };
  stderr?: { write(chunk: string): void };
  env?: Record<string, string | undefined>;
}

/** Возвращает код выхода, не вызывает process.exit(). */
export function runCli(options: RunOptions): Promise<number>;
```

`bin/decli.ts` — тонкая обёртка:

```ts
#!/usr/bin/env bun
import { runCli } from "../runtime/run";
import { splitConfigArgument } from "../runtime/invocation";

const { configPath, argv } = splitConfigArgument(process.argv.slice(2));
process.exitCode = await runCli({ configPath, argv });
```

Возвращаемый код вместо `process.exit()` — чтобы тесты и библиотечное использование не убивали процесс.

---

## 5. Разбор argv

Правила (совпадают со `spec.md` §7, §13):

| Вход | Поведение |
|---|---|
| `--name value` / `--name=value` | значение опции |
| `--no-name` | `false` для boolean с `default: true` |
| `-s` | короткий флаг |
| `-t3`, `-t 3` | значение короткой опции |
| `-sq` | группа boolean-флагов |
| `--` | всё дальше — позиционные |
| `-5` | позиционное, если аргумент числовой, иначе unknown option |
| лишние позиционные | `UsageError: unexpected argument` |
| неизвестная опция | `UsageError: unknown option '--foo'` |

Парсер **не знает типов** — он возвращает сырые строки и флаги. Типы применяет `bind.ts`.

```ts
interface RawArguments {
  positionals: string[];
  options: Map<string, string[] | true>;  // true = флаг без значения
}
```

Ошибки парсера содержат `command` и `token` — для сообщения и usage-подсказки.

---

## 6. Приведение и привязка

`bind.ts` — единственное место, где строки становятся `JsonValue`:

1. `int` — `/^[+-]?\d+$/` + `Number.isSafeInteger`;
2. `float` — `Number(...)` и `Number.isFinite`;
3. `boolean` — наличие флага / `--no-`;
4. `path` — `path.resolve(cwd, value)` (в контексте — абсолютный);
5. `json` — `JSON.parse`, ошибка с позицией;
6. `choices` — после приведения;
7. источники значений: **CLI > env > default**;
8. `required` — после применения env/default;
9. вариадик — массив; repeatable — массив; иначе скаляр.

Результат:

```ts
interface BoundCommand {
  name: string;
  args: JsonValue[];                      // порядок объявления
  namedArgs: Record<string, JsonValue>;
  options: Record<string, JsonValue | JsonValue[] | undefined>;
}
```

---

## 7. Обработчики

```ts
// ./handlers/greet.ts#run
async function resolveHandler(
  ref: HandlerTarget,
  specDir: string,
  cache: Map<string, Promise<HandlerFunction>>,
): Promise<HandlerFunction>;
```

- функция (TS-конфиг) — используется как есть;
- `./path.ts#export` — `import(pathToFileURL(resolve(specDir, path)))`, затем `module[export]`;
- `#default` — `module.default`;
- модуль кэшируется по абсолютному пути (один импорт на процесс);
- нет файла/экспорта или экспорт не функция → `UsageError`-класс с кодом `2` (ошибка спеки, не пользователя);
- исключение внутри обработчика → `RuntimeFailure`, `onError`, код `1`;
- `return number` → код выхода `0–255`, `void` → `0`.

---

## 8. Контекст

```ts
interface Context {
  command: string;
  variables: Readonly<Record<string, JsonValue>>;
  cwd: string;
  specPath: string;
  verbose: boolean;
  quiet: boolean;
  log(level: LogLevel, message: string): void;
}

interface RunContext extends Context {
  args: readonly JsonValue[];
  namedArgs: Readonly<Record<string, JsonValue>>;
  options: Readonly<Record<string, JsonValue | JsonValue[] | undefined>>;
}
```

Объект создаётся один раз после `bind`, замораживается (`Object.freeze` на уровне полей), чтобы обработчики не меняли аргументы.

---

## 9. Логирование

- `ctx.log(level, message)` → цепочка `log`-хуков; если хоть один вернул `false` — вывод подавлен;
- без хуков: `stderr`, формат `level: message`;
- `debug` скрыт без `--verbose`; `quiet` глушит `info`;
- stdout зарезервирован под результат команды;
- `secret`-опции в сообщения ядра не попадают.

---

## 10. Хуки

Порядок: `priority` по убыванию, затем порядок объявления. Все хуки одного события вызываются цепочкой.

| Событие | Контекст | Возможности |
|---|---|---|
| `beforeParse` | `Context & { argv }` | изменить/проверить argv (пока без мутации) |
| `afterParse` | `RunContext` | проверки после связывания |
| `beforeRun` / `afterRun` | `RunContext` | побочные эффекты, телеметрия |
| `help` | `Context & { command?, error? }` | вернуть строку вместо встроенной справки |
| `log` | `Context & { level, message }` | `false` — подавить |
| `onError` | `Context & { error, exitCode }` | `{ message?, exitCode? }` |

**Уточнение спеки:** в текущем `spec.md` §9 у `beforeParse` нет `argv`, а `afterParse`/`beforeRun` получают `Context` вместо `RunContext`. Нужно поправить §9 и `spec/config-types.ts` при реализации M4.

---

## 11. Справка и версия

- `decli <config> --version` → `name version` (или только `name`, если `version` не задан), stdout, код `0`.
- `decli <config> --help` → справка верхнего уровня; `decli <config> <command> --help` → справка команды.
- Встроенный рендер:
  - usage: `name <command> [options]` / `name cmd <arg> [arg] [variadic...]`;
  - список команд с `description`, скрытые (`hidden`) не показываются;
  - опции: `-s, --long <type>` + `default` + `env`;
  - `examples`, предупреждение `deprecated`.
- Если есть `help`-хук — его строка печатается вместо встроенной.

---

## 12. Ошибки и коды

| Класс | Когда | stderr | Код |
|---|---|---|---|
| `UsageError` | argv, required, choices, неизвестная команда | `error: ...` + usage | 2 |
| `SpecError` | битый конфиг, нет обработчика/экспорта | `error: ...` | 2 |
| `RuntimeFailure` | throw в handler/validate/hook | `error: ...` | 1 |
| `HookExit` | `onError` вернул `exitCode` | по хуку | 0–255 |

`runCli()` ловит всё, прогоняет `onError`, возвращает код. Внутри — никаких `process.exit`.

---

## 13. Бандлинг (ESM MVP)

Реализовано в `packages/core/src/build/`:

1. собрать все `handler`/`validate`-ссылки из конфига + `include`;
2. сгенерировать virtual entry, который импортирует только эти модули;
3. для JSON/TOML/YAML вшить итоговый конфиг, для TS — импортировать модуль конфига с inline-функциями;
4. `Bun.build({ entrypoints: [virtualEntry], target, format, minify, external })`;
5. entry вызывает `runEmbedded` со статическим реестром `ref → function`;
6. проверить: один выходной файл, расширение соответствует `format`, размер печатается raw/gzip.

Текущие ограничения: ESM, `platform: "node" | "bun"`, `embedSpec: true`, inline sourcemap, `text`/`json` assets. CJS, deno/neutral, `embedSpec: false`, external sourcemap и loader `file` отклоняются.

---

## 14. Streaming runtime (этап 04)

Потоковое создание CLI не добавляет команды в `decli` и не меняет формат конфига: это библиотечный слой, который хост встраивает в свой процесс. Код живёт в отдельных workspace-пакетах, а не в `packages/core`.

### Слои

```
байты производителя
   │
   ▼
@decli/codecs      JsonlDecoder / encodeJsonl
   │
   ▼
@decli/protocol    StreamEvent: seq/type/id/payload, handshake 1.x, sequence/replay
   │
   ▼
@decli/streaming   Assembler.accept → CommandRegistry + RevisionStore
   │
   ▼
@decli/transports  StdioTransport / handleStreamRequest → байты результата
```

По зависимостям это не одна цепочка: `protocol` — общая основа, `codecs` зависит от него, `transports` — от обоих, `streaming` — только от `protocol`. Транспорт и ассемблер связывает хост: транспорт отдаёт готовые `StreamEvent`, а результат пишет обратно.

- **Protocol** не знает ни о кодеках, ни о транспорте: только конверт ADR-0003, SemVer-версия `1.x`, согласование возможностей и защита от повторов по `streamId` + `seq` + `id`.
- **Codecs** отвечают за кадрирование JSONL: пустые строки пропускаются, последняя строка без перевода строки входит в EOF, после ошибки декодер терминален.
- **Transports** владеют байтовым I/O: stdio читает stdin до EOF и пишет только JSONL в stdout (диагностика — в stderr), HTTP принимает `POST /v1/streams` с `application/x-ndjson` в режиме `one-way`.
- **Streaming** не видит транспорт: он получает готовые `StreamEvent` и применяет их транзакционно. Команда попадает в `CommandRegistry` только после `command.commit`; ревизии и digest хранит `RevisionStore`.

Оба транспорта передают события в один и тот же `Assembler`, поэтому одинаковый поток даёт одинаковые `stream.ready`, `command.committed` и последний `stream.summary`.

### Точки входа

| Пакет | Экспорт | Назначение |
|---|---|---|
| `@decli/protocol` | `StreamEvent`, `StreamHello`, `parseStreamHello`, `StreamSession`, `ReplayGuard`, `ProtocolError` | Конверт, handshake, последовательности и коды протокола |
| `@decli/codecs` | `JsonlDecoder`, `encodeJsonl`, `JsonlDecodeError` | JSONL-кодек для обоих транспортов |
| `@decli/transports` | `StdioTransport` | stdio-привязка: `read(onEvent)`, `write(event)`, `flush()`, `diagnostic()` |
| `@decli/transports` | `handleStreamRequest(request, options)` | HTTP-привязка: возвращает потоковый `Response`; `onEvent`/`onEnd`/`onError` получают `HttpStreamSession` |
| `@decli/streaming` | `Assembler` | `accept(input, { position })`, `finish()`, `toCliConfig()`, `resolveRevision()`, `pinRevision()`, `exitCode` |
| `@decli/streaming` | `CommandRegistry`, `RevisionStore`, `DependencyGraph` | Динамический реестр, ревизии с digest/подписью и граф зависимостей |

Хост сам поднимает процесс или порт и связывает транспорт с ассемблером. `Assembler.toCliConfig()` отдаёт закоммиченные команды в формате Core, поэтому они сразу видны в help; незакоммиченные команды в него не попадают. `pinRevision()` проверяет digest (и подпись при политике `require`) и фиксирует ревизию на время запуска.

HTTP отклоняет запрос до чтения тела JSON-ответом: `404` неизвестный путь, `405` не POST, `415` не NDJSON, `400` режим кроме `one-way` или отсутствующее тело. После начала потока протокольные и сборочные ошибки приходят в теле как `stream.error`, а ответ завершается `stream.summary`. Успешный поток даёт код `0`, любое отклонение — `2`; `1` остаётся за ошибкой хоста или обработчика.

---

## 15. Тестовая стратегия

- **Юнит:** `parse.ts`, `bind.ts`, `help.ts`, `commands` — чистые функции, без spawn.
- **Интеграция:** фикстура `tests/fixtures/runtime/` с реальными обработчиками (`greet.ts`, `check-env.ts`, `validation.ts`) и конфигами во всех синтаксисах; запуск через `runCli()` и через spawn `apps/client/src/bin/decli.ts`.
- **Контрактные:** каждый пункт `spec.md` §13 → тест.
- **Без сети и без реальных внешних бинарей.**

Минимальный набор кейсов для парсера: `--`, `--no-`, `-t3`, `-t 3`, `-sq`, `-5`, повторяемая опция, `--opt=value`, лишний позиционный, неизвестный флаг.

---

## 16. Этапы

| Этап | Объём | Критерий готовности |
|---|---|---|
| **M1. Каркас** | `runCli`, `resolvePath`, `help`, `--version` | `bun apps/client/src/bin/decli.ts spec/example.json --help` печатает справку, код `0`; ошибки конфига → `2` |
| **M2. Парсинг** | `parse`, `bind` | 20+ юнит-тестов на argv и типы; `required`/`choices`/`env`/`default` работают |
| **M3. Исполнение** | `handlers`, `context`, `logger` | фикстура `greet` исполняется, `ctx` соответствует `spec.md` §10, коды `0/1` |
| **M4. Валидация и хуки** | `validators`, `hooks`, `onError` | порядок проверок из §8, `help`-хук переопределяет справку |
| **M5. Бандлинг** | `packages/core/src/build/*` | `decli build` даёт один ESM-файл, он запускается без `spec/`; CJS/deno/neutral отложены |

---

## 17. Риски

- **Windows-пути в ссылках** — резолвить через `path.resolve` + `pathToFileURL`, не склеивать строками.
- **Кэш модулей** — Bun кэширует импорт; при будущем watch-режиме понадобится `?v=` в URL.
- **TOML/YAML и числа** — `8080` и `8080.0` могут прийти разными типами; `bind` приводит по объявленному типу.
- **Инлайн-обработчики** нельзя сериализовать в JSON — бандлер должен идти от модуля конфига, а не от JSON-представления.
- **Секреты** могут попасть в `ctx.options` — не логировать их в help/ошибках.

---

## 18. Открытые вопросы

1. Нужна ли команда `decli <config> help <command>` в дополнение к `--help`?
2. Нужен ли `--dry-run` (показать, что было бы выполнено, без вызова handler)?
