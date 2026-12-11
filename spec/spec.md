# decli — спецификация формата, версия 1

Формат описания CLI: **чистый JSON** (RFC 8259), обработчики — **TypeScript**.

| Артефакт | Назначение |
|---|---|
| `spec.md` | Нормативное описание (этот файл) |
| `schema.json` | JSON Schema 2020-12 для валидации |
| `example.json` | Эталонный пример, валидный по схеме |
| `example.config.ts` + `config-types.ts` | Тот же CLI в виде TS-конфига, обработчики — функции |
| `example.toml` | Тот же CLI в TOML |
| `example.yaml` | Тот же CLI в YAML |
| `spec.draft.md` | Исходный черновик (архив, не нормативен) |

Все четыре примера семантически эквивалентны: `example.toml` и `example.yaml` после парсинга дают ровно тот же объект, что `example.json` (проверяется сравнением), а `example.config.ts` отличается только способом задать обработчик.

Версия формата — целое число `specVersion`. Несовместимые изменения → `specVersion: 2`.

---

## 1. Комментарии в чистом JSON

JSON не поддерживает `//` и висячие запятые, поэтому комментарии оформляются тремя способами:

1. **`description`** — штатный способ: попадает в `--help`, обязателен для команд, аргументов и опций.
2. **`$comment`** — свободная заметка в любом узле (как в JSON Schema). Валидна, загрузчиком игнорируется и в `--help` не выводится. Предназначена для авторов спеки, не для пользователей CLI.
3. **Этот документ** — объяснения «почему так» живут в `spec.md`, а не в данных.

Пример легального комментария внутри валидного JSON:

```json
{
  "$comment": "Пути резолвятся относительно этого файла.",
  "specVersion": 1,
  "name": "example-cli",
  "commands": {
    "greet": {
      "$comment": "Один обязательный аргумент, одна вариадическая, три опции.",
      "description": "Print a greeting for the given name.",
      "handler": "./handlers/greet.ts#run"
    }
  }
}
```

Запрещено: `//`, `/* */`, запятая перед `}` или `]`, `NaN`, `Infinity`, ключи без кавычек.

В TOML и YAML ограничения нет — там `#`-комментарии нативные (см. §12).

---

## 2. Общие правила

- Кодировка UTF-8, один объект в корне.
- Неизвестные поля запрещены (`additionalProperties: false`) — опечатка в имени поля является ошибкой загрузки.
- Имена команд, опций (`long`) и spec-а — `kebab-case`; имена аргументов и опций (`name`) — `camelCase`.
- Все обработчики — экспортируемые функции TypeScript-модулей, вызываются как `async`.

### Сниппеты (`$include`)

Конфиг можно дробить на файлы. Объект вида `{ "$include": "..." }` заменяется содержимым указанного файла. Директива может стоять в любом месте, где ожидается значение: вместо команды, массива `args`, объекта `commands`, элемента массива и т.д.

```json
"commands": {
  "$include": ["./commands/core.json", "./commands/extra.json"]
}
```

Правила:

- `$include` — единственный ключ своего объекта; при наличии других ключей — ошибка загрузки.
- Значение — строка или непустой массив строк. Пути только относительные; они резолвятся относительно файла, в котором находится директива, а вложенные сниппеты — относительно своего файла.
- Формат сниппета определяется расширением и поддерживает те же `.json`, `.toml`, `.yaml/.yml`, `.ts/.mts/.cts`, `.js/.mjs/.cjs`. Файл содержит фрагмент и не обязан быть полным конфигом.
- Один путь подставляет значение как есть. Несколько путей: все объекты — поверхностное слияние (дубли ключей — ошибка), все массивы — конкатенация, смешанные типы — ошибка.
- В массиве `$include`, раскрывшийся в массив, вставляет его элементы, а не вложенный массив.
- Вложенные включения поддерживаются; циклические ссылки — ошибка загрузки.
- Включения раскрываются до валидации схемы; `$include` в итоговом конфиге отсутствует. Поэтому `schema.json` описывает уже раскрытый конфиг; файлы с `$include` проверяйте через `bun packages/core/src/validate.ts`.
- Ссылки `handler` и `validate` внутри сниппетов по-прежнему резолвятся относительно каталога **корневого** конфига, а не файла сниппета.

---

## 3. Верхний уровень

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `$schema` | string | нет | Путь к `schema.json` для автодополнения в IDE |
| `$comment` | string | нет | Заметка для автора спеки |
| `specVersion` | `1` | да | Версия формата |
| `name` | string | да | Имя CLI, `kebab-case` |
| `version` | string | нет | SemVer, выводится по `--version` |
| `description` | string | нет | Краткое описание для `--help` |
| `variables` | object | нет | Константы, доступные обработчикам |
| `storages` | object | нет | Именованные файловые/директорные хранилища (§15) |
| `commands` | object | да | Карта `имя → команда`, минимум одна |
| `hooks` | array | нет | Перехватчики жизненного цикла |
| `bundle` | object | нет | Сборка всех обработчиков в один файл (§11) |

---

## 4. `variables`

Произвольные JSON-значения, доступные только через `ctx.variables` — **без строковой интерполяции** в v1 (никаких `$name`, `${name}`). Тип выводится из значения, ссылки между переменными не поддерживаются.

```json
"variables": {
  "greeting": "Hello",
  "defaultRetries": 3,
  "theme": { "color": true, "emoji": false }
}
```

---

## 5. `commands`

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `description` | string | да | Строка в списке команд и в `--help` |
| `handler` | string | да* | `./path/file.ts#export` — обработчик листовой команды; в `.decli.xml` — `script:<id>#<export>` |
| `commands` | object | да* | Вложенные команды: `имя → команда` (рекурсивно) |
| `validate` | string | нет | `./path/file.ts#export` — валидатор команды; в `.decli.xml` — `script:<id>#<export>` |
| `aliases` | string[] | нет | Синонимы имени внутри своей группы |
| `args` | array | нет | Позиционные аргументы, порядок = порядок в массиве |
| `options` | array | нет | Именованные опции |
| `examples` | string[] | нет | Примеры вызова для `--help` |
| `hidden` | boolean | нет | Скрыть из списка (по умолчанию `false`) |
| `deprecated` | string | нет | Текст предупреждения при вызове |
| `$comment` | string | нет | Заметка автора |

\* Ровно одно из `handler` / `commands`: листовая команда или группа.

Правила:

- Имена команд и алиасов уникальны внутри своей группы, регистрозависимы, не могут быть `help` или `version`.
- Команды вкладываются на любую глубину: `cli db migrate --to 2`.
- У группы нет своих `args`, `options` и `validate` — только `description`, `aliases`, `commands`, `hidden`, `deprecated`.
- `cli <group>` без подкоманды — ошибка использования (`2`) с usage группы; `cli <group> --help` показывает список подкоманд.
- `ctx.command` содержит полный путь через пробел: `"db migrate"`.
- Команда без аргументов запускается как `cli <command>`; при отсутствии команды печатается usage и код выхода `2`.

Пример:

```json
"commands": {
  "db": {
    "description": "Database tools",
    "aliases": ["data"],
    "commands": {
      "migrate": {
        "description": "Run migrations",
        "handler": "./handlers/db/migrate.ts#run",
        "options": [
          { "name": "to", "long": "to", "type": "string", "description": "Target" }
        ]
      },
      "seed": { "description": "Seed data", "handler": "./handlers/db/seed.ts#run" }
    }
  }
}
```

---

## 6. `args`

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `name` | string | да | Ключ в `ctx.namedArgs`, `camelCase` |
| `type` | enum | да | `string \| int \| float \| boolean \| path \| json` |
| `description` | string | да | Описание для usage |
| `required` | boolean | нет | Обязательность (по умолчанию `false`) |
| `default` | JSON | нет | Значение по умолчанию; запрещено вместе с `required: true` |
| `choices` | JSON[] | нет | Допустимые значения (аналог enum) |
| `variadic` | boolean | нет | Съедает остаток позиционных; только последний аргумент |
| `secret` | boolean | нет | Маскировать в логах и в `--help` |
| `validate` | string | нет | `./path/file.ts#export` — валидатор значения |

Правила:

- Порядок позиционных аргументов задаётся **массивом**, а не порядком ключей объекта (порядок ключей JSON не гарантирован).
- Обязательные идут перед опциональными, `variadic` — только последним.
- `variadic` без значения даёт `[]`; `path` нормализуется в абсолютный; `json` разбирается через `JSON.parse`.

---

## 7. `options`

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `name` | string | да | Ключ в `ctx.options`, `camelCase` |
| `type` | enum | да | Те же типы, что у аргументов |
| `description` | string | да | Описание для `--help` |
| `short` | string | нет* | Один символ без дефиса (`s` → `-s`) |
| `long` | string | нет* | Имя без дефисов (`shout` → `--shout`) |
| `required` | boolean | нет | Обязательность; запрещено вместе с `default` |
| `default` | JSON | нет | Значение при отсутствии флага и env |
| `choices` | JSON[] | нет | Допустимые значения |
| `repeatable` | boolean | нет | Накопление в массив (`-D a -D b`) |
| `env` | string | нет | Имя переменной окружения, `UPPER_SNAKE` |
| `secret` | boolean | нет | Маскировать значение в логах |
| `validate` | string | нет | `./path/file.ts#export` — валидатор значения |
| `$comment` | string | нет | Заметка автора |

\* Нужен хотя бы один из `short`/`long`.

Правила:

- Дефисы в JSON **не пишутся** — их добавляет парсер.
- `boolean` — флаг без значения; при `default: true` автоматически доступен `--no-<long>`.
- Приоритет источника: **CLI > `env` > `default`**.
- `repeatable` + `boolean` — ошибка загрузки спеки.
- Глобальные опции `-h/--help`, `-V/--version`, `-v/--verbose`, `-q/--quiet`, `--dry-run` и терминатор `--` зарезервированы; конфликт с ними — ошибка загрузки.

---

## 8. Валидация

Порядок обработки вызова:

1. Разбор argv согласно типам (`--`, повторяемые опции, `--opt=value`, отрицательные числа).
2. Приведение типов (`string → int`, `JSON.parse` для `json`, `path.resolve` для `path`).
3. Проверка `required`, `choices`, `variadic`.
4. Валидаторы аргументов и опций — в порядке объявления.
5. Валидатор команды (`validate`), если задан.
6. `handler`.

Контракт валидатора значения (аргумент или опция):

- возвращает `undefined` — значение корректно;
- возвращает `string` — текст ошибки для пользователя;
- бросает исключение — используется `error.message`;
- любая ошибка → `stderr`, код выхода `2`, `handler` не вызывается.

Валидатор значения получает уже приведённое значение. Валидатор команды (`validate`) той же сигнатуры, но получает `RunContext` целиком. Ни тот, ни другой не должны менять аргументы.

Валидаторы аргументов вызываются в порядке объявления, затем валидаторы опций — тоже в порядке объявления. Для `variadic`-аргумента и `repeatable`-опции валидатор получает массив. Если необязательное значение отсутствует (`undefined`), его валидатор не вызывается. Ссылки `validate` резолвятся так же, как `handler`; в TS-конфиге вместо ссылки можно передать функцию.

---

## 9. `hooks`

| `event` | Когда | Возврат |
|---|---|---|
| `beforeParse` | до разбора argv | `void` |
| `afterParse` | после разбора и валидации | `void` |
| `beforeRun` | перед `handler` | `void` |
| `afterRun` | после `handler` | `void` |
| `help` | запрошен `--help` | `string` — текст справки |
| `log` | `ctx.log(...)` | `false` — подавить вывод |
| `onError` | необработанная ошибка | `{ message?, exitCode? }` |

- Порядок: по убыванию `priority`, затем по порядку объявления.
- Обработчиков одного события может быть несколько, они вызываются цепочкой.
- Если `help`-хука нет, используется встроенный рендерер.
- `--verbose` и `--quiet` — поведение ядра; хуки читают их из `ctx`.

---

## 10. Контракт TypeScript

```ts
export type JsonValue =
  | string | number | boolean | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type LogLevel = "debug" | "info" | "warn" | "error";
export type ValueType = "string" | "int" | "float" | "boolean" | "path" | "json";

export interface Context {
  readonly command: string;
  readonly variables: Readonly<Record<string, JsonValue>>;
  readonly cwd: string;
  readonly specPath: string;
  readonly verbose: boolean;
  readonly quiet: boolean;
  log(level: LogLevel, message: string): void;
}

export interface RunContext extends Context {
  readonly args: readonly JsonValue[];                       // позиционные, в порядке объявления
  readonly namedArgs: Readonly<Record<string, JsonValue>>;   // { name, words }
  readonly options: Readonly<Record<string, JsonValue | JsonValue[] | undefined>>;
}

export type Handler = (ctx: RunContext) => void | number | Promise<void | number>;
export type Validator = (value: JsonValue, ctx: Context) => void | string | Promise<void | string>;
export type CommandValidator = (ctx: RunContext) => void | string | Promise<void | string>;

export type HelpHook = (ctx: Context & { command?: string; error?: string }) => string | Promise<string>;
export type LogHook = (ctx: Context & { level: LogLevel; message: string }) => void | false | Promise<void | false>;
export type ErrorHook = (
  ctx: Context & { error: Error; exitCode: number },
) => void | { message?: string; exitCode?: number } | Promise<void | { message?: string; exitCode?: number }>;
```

`Handler` может вернуть код выхода (`0–255`); `void` означает `0`.

---

## 11. Бандлинг

Секция `bundle` собирает все обработчики и ассеты в **один минифицированный JS-файл**, чтобы распространять CLI без исходников и без разрешения путей на диске.

### Что попадает в бандл

- модули, на которые ссылаются `handler` и `validate` (статические ссылки `./x.ts#export`);
- модули из `bundle.include` — для динамических импортов и плагинов (glob-маски);
- ассеты по правилам `bundle.assets` (`.txt → text`, `.json → json`, `.bin → file`, `dataurl`, `base64`);
- сама спека при `embedSpec: true` — тогда конфиг рядом с бандлом не нужен; при `embedSpec: false` бандл читает конфиг при запуске.

### Поля

| Поле | Тип | По умолчанию | Описание | Поддержка |
|---|---|---|---|---|
| `output` | string | `./dist/<name>.bundle.js` | Путь к результату, `.js`/`.mjs` для ESM и `.js`/`.cjs` для CJS | да |
| `format` | `esm \| cjs` | `esm` | Модульный формат выхода | да |
| `platform` | `node \| bun \| deno \| neutral` | `node` | Целевая платформа; builtins всегда external | да |
| `target` | string | `node20` | Синтаксический таргет (стиль esbuild) | принимается, не используется |
| `minify` | boolean | `true` | Минификация | да |
| `sourcemap` | boolean \| `inline` \| `external` | `false` | Source map | да: `external` даёт `.map` и `sourceMappingURL` |
| `embedSpec` | boolean | `true` | Вшить спеку в бандл | да |
| `legalComments` | `none \| inline \| eof` | `none` | Лицензионные комментарии | да |
| `external` | string[] | `[]` | Пакеты, которые не бандлятся | да |
| `define` | object | `{}` | Compile-time подстановки | да |
| `include` | string[] | `[]` | Дополнительные модули (glob) | да |
| `assets` | object | `{}` | Расширение → loader | `text`, `json`, `file`, `dataurl`, `base64` |

### Правила

- Код выхода — один файл: code splitting не поддерживается. Дополнительные файлы создают только `file`-ассеты (копия рядом с бандлом) и `sourcemap: "external"` (`.map`).
- Встроенные модули платформы (`node:fs`, `node:path`, …) всегда external.
- Пакеты из `external` должны быть установлены у пользователя.
- Ссылки `./handlers/greet.ts#run` остаются в спеке как есть; бандлер строит реестр и заменяет их внутренними id. При `embedSpec: true` файлы с диска не читаются.
- Если ссылка на обработчик вычисляется в рантайме, её модуль обязан попасть в `include`, иначе — ошибка сборки.
- `format: esm` требует `.js`/`.mjs`; `format: cjs` требует `.js`/`.cjs`.
- `platform: deno` и `neutral` собираются как node-совместимый ESM: у Bun нет отдельных target’ов для них.
- `embedSpec: false` читает конфиг при запуске относительно каталога бандла; обработчики остаются вшитыми.
- `legalComments: eof` переносит комментарии `/*! ... */` в конец файла, `inline` оставляет на месте, `none` удаляет.
- Минимальный размер: минификация + `legalComments: none` + `define` для `NODE_ENV` + tree-shaking неиспользуемых экспортов.

### Сборка и запуск

```bash
decli build --config ./example.json   # → ./dist/example-cli.bundle.js + raw/gzip размер
node ./dist/example-cli.bundle.js greet World
```

Флаги `--minify/--no-minify` и `--sourcemap` переопределяют значения из спеки.

**Текущая реализация:** поддержаны ESM и CJS, `platform: "node" | "bun" | "deno" | "neutral"`, `embedSpec: true | false`, `minify`, sourcemap (`false`/`inline`/`external`), `legalComments: "none" | "inline" | "eof"`, `external`, `define`, `include` и ассеты `text`/`json`/`file`/`dataurl`/`base64`. `deno` и `neutral` собираются как node-совместимый ESM, потому что у Bun нет отдельных target’ов для них. `sourcemap: "external"` создаёт `.map` рядом с бандлом, `file`-ассеты — копию файла; остальные форматы остаются одним файлом. Поле `target` схема принимает, но сборка его не использует: target определяется `platform`. Неподдерживаемая опция или несовместимая пара формат/расширение по-прежнему дают код `2`.

### Пример

```json
"bundle": {
  "output": "./dist/example-cli.bundle.js",
  "format": "esm",
  "minify": true,
  "embedSpec": true,
  "legalComments": "none",
  "define": { "process.env.NODE_ENV": "\"production\"" },
  "external": ["sharp"],
  "include": ["./handlers/plugins/**/*.ts"],
  "assets": { ".txt": "text" }
}
```

---

## 12. Альтернативные синтаксисы

Один и тот же формат записывается в четырёх основных видах. Семантика полей не меняется — меняется синтаксис и способ задать обработчик. `.decli.xml` не добавляет пятый синтаксис: это однофайловая упаковка тела JSON, TOML или YAML вместе со скриптами.

| Синтаксис | Файл | Комментарии | Обработчик | Проверка |
|---|---|---|---|---|
| JSON | `example.json` | `$comment` / `description` | строка-ссылка | `schema.json` |
| TOML | `example.toml` | `#` | строка-ссылка | `schema.json` после конвертации |
| YAML | `example.yaml` | `#` | строка-ссылка | то же |
| TypeScript | `example.config.ts` | `//` | функция или ссылка | `tsc` + `config-types.ts` |
| XML SFC | `example.decli.xml` | XML-комментарии вокруг элементов | `script:<id>#<export>` | строгий XML subset + `schema.json` |

`example.toml` и `example.yaml` дают ровно тот же объект, что и `example.json`.

### TOML

```toml
specVersion = 1
name = "example-cli"

[commands.greet]
description = "Print a greeting for the given name."
handler = "./handlers/greet.ts#run"

[[commands.greet.args]]
name = "name"
type = "string"
description = "Person to greet."
required = true
```

Плюсы: нативные комментарии, нет висячих запятых. Минусы: позиционные аргументы — повторяющиеся `[[...args]]`, глубокая вложенность читается хуже.

### YAML

```yaml
specVersion: 1
name: example-cli

commands:
  greet:
    description: Print a greeting for the given name.
    handler: "./handlers/greet.ts#run"
    args:
      - name: name
        type: string
        description: Person to greet.
        required: true
```

Плюсы: самый компактный, якоря для переиспользования. Минусы: неоднозначности типов (`no` → boolean), чувствительность к отступам.

### TypeScript

```ts
import { defineConfig } from "decli";

export default defineConfig({
  specVersion: 1,
  name: "example-cli",
  commands: {
    greet: {
      description: "Print a greeting for the given name.",
      handler: (ctx) => {
        ctx.log("info", String(ctx.namedArgs.name));
      },
    },
  },
});
```

Плюсы: обработчики — функции, проверка типов, вычисляемые значения, обычные комментарии. Минусы: нужен TS-загрузчик (`tsx`, `jiti`, `esbuild`), конфиг нельзя прочитать стандартным JSON-парсером.

### XML single-file application (`.decli.xml`)

Файл с расширением `.decli.xml` — одно приложение: тело конфига и его скрипты в одном документе. Другие расширения XML не поддерживаются; обычный `.xml` — ошибка загрузки с кодом `2`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<decli>
  <config lang="yaml"><![CDATA[
specVersion: 1
name: hello
commands:
  greet:
    description: Greet somebody
    handler: "script:main#greet"
  ]]></config>
  <script id="main" lang="ts"><![CDATA[
export function greet(ctx) {
  return `Hello ${String(ctx.namedArgs.name)}\n`;
}
  ]]></script>
</decli>
```

Грамматика:

- Документ содержит необязательный XML declaration, комментарии и пробелы, затем ровно один корень `<decli>` без атрибутов.
- Внутри корня ровно один `<config lang="json|toml|yaml">`, затем ноль или больше `<script id="..." lang="ts|js">`. Другой порядок, лишние элементы и повторный `<config>` — ошибка структуры.
- У `<config>` ровно один атрибут `lang`; у `<script>` ровно `id` и `lang`. `id` соответствует `^[a-z][a-z0-9-]*$` и уникален в документе.
- Тело `<config>` и `<script>` — ровно одна CDATA-секция. Пустое тело, вложенный элемент, вторая CDATA и непустой текст вне CDATA — ошибка структуры.
- Пространства имён (`xmlns`), DOCTYPE, ENTITY, XInclude, XSLT и другие processing instructions не поддерживаются; сущности не раскрываются, внешние ссылки не загружаются.
- Тело конфига парсится объявленным синтаксисом, проходит ту же строгую схему и поддерживает `$include` относительно каталога XML-файла.
- Ссылки `handler`, `validate` и валидаторов аргументов/опций имеют вид `script:<id>#<export>`, где `export` соответствует `^[A-Za-z_$][A-Za-z0-9_$]*$`. Все скрипты компилируются и регистрируются до разрешения ссылок; неизвестный `id`, отсутствующий экспорт или неверная ссылка — ошибка `2` до запуска handler'а. Ссылка `./file.ts#export` в XML-конфиге не разрешается.
- Импорты внутри скрипта резолвятся относительно каталога XML-файла. `script:<id>` — не module specifier и не может использоваться в `import`.
- Значения `type: "path"` и storages сохраняют обычные базы (`cwd`/конфиг) и не перебазируются на каталог XML.

Пределы и ошибки: документ — не больше 8 MiB, одно CDATA-тело — не больше 1 MiB. Ошибки загрузки: `xml_parse_error` (строка и колонка), `xml_structure_error` (элемент и позиция), `xml_unsupported_construct`, `xml_limit_exceeded`, `xml_script_error`. Любая из них завершает загрузку с кодом `2`; частичный документ не регистрирует команды и не вызывает handler.

### Правила

- `specVersion`, имена и семантика полей идентичны JSON-формату.
- В TOML/YAML/TS поля `$schema` и `$comment` не используются.
- TOML/YAML приводятся загрузчиком к тому же объекту и валидируются по `schema.json`.
- В TS-конфиге `handler` и `validate` принимают функцию либо строку `./file.ts#export`.
- Локальный `./config-types` в примере заменяет публичный экспорт пакета `decli`.

---

## 13. Поведение CLI

| Ситуация | stdout | stderr | Код |
|---|---|---|---|
| Успех | вывод команды | — | `0` |
| Ошибка разбора/валидации | — | `error: <message>` + usage | `2` |
| Ошибка выполнения | — | `error: <message>` | `1` |
| `--help` | справка | — | `0` |
| `--version` | `name version` | — | `0` |

- stdout — только результат команды; логи и ошибки — в stderr.
- Неизвестная опция: `error: unknown option '--foo'`, код `2`.
- Ссылка на несуществующий файл или экспорт обработчика — ошибка загрузки спеки, код `2`.

---

## 14. Безопасность

- Ссылки на обработчики: только относительные пути от каталога спеки (`./`, `../`), расширения `.ts`/`.js`. URL, bare-спецификаторы (`npm:...`) и абсолютные пути запрещены.
- `$comment` и лишние поля не исполняются.
- Sandbox в v1 нет: обработчики имеют полные права процесса. Это ограничение задокументировано и должно быть снято в v2.

---

## 15. Хранилища (`storages`)

`storages` — карта `имя → хранилище`. Имена — `camelCase`, доступны через `ctx.storages`. Секцию можно собирать через `$include`.

### Общие поля

| Поле | Тип | По умолчанию | Описание |
|---|---|---|---|
| `type` | enum | — | `config`, `env`, `log`, `temp`, `custom` |
| `base` | enum | `cwd` (для `temp` — `temp`) | `app`, `cwd`, `config`, `temp` |
| `path` | string | — | Относительный путь внутри базы |
| `create` | enum | `never` (для `log` — `onLoad`, для `temp` — `onRun`) | `never`, `onLoad`, `onRun`, `onAccess` |
| `cleanup` | enum | `never` (для `temp` — `always`) | `never`, `always`, `onSuccess`, `onError` |
| `required` | boolean | `false` | Проверять наличие/содержимое до запуска |
| `validate` | string | нет | `./path/file.ts#export` — валидатор значения |

### Базы путей

| `base` | Каталог |
|---|---|
| `app` | Каталог приложения: `RunOptions.appDir`, иначе каталог корневого конфига |
| `cwd` | Каталог запуска (`RunOptions.cwd` / `process.cwd()`) |
| `config` | Каталог корневого конфига |
| `temp` | Системный temp (`RunOptions.tempDir` / `os.tmpdir()/decli`) |

Пути только относительные. Выход за пределы выбранной базы через `..` запрещён. Если у `temp` не задан `path`, имя генерируется из `prefix` (по умолчанию `decli-`).

### Типы

| Тип | Обязательные поля | Дополнительно |
|---|---|---|
| `config` | `path` | `format`: `json`, `toml`, `yaml`; `initial` |
| `env` | `path` | `requiredKeys`, `initial` (объект строк) |
| `log` | `path` | `format`: `text`/`jsonl`, `level`, `sink` |
| `temp` | — | `kind`: `file`/`dir`, `prefix`, `initial` |
| `custom` | `path` | `kind`, `format`, `initial` |

`format` для `config`/`custom` можно не указывать — он определяется по расширению `.json`/`.toml`/`.yaml`/`.yml`.

### Жизненный цикл

| `create` | Когда создаётся |
|---|---|
| `never` | Не создаётся; при обращении отсутствие — ошибка |
| `onLoad` | После загрузки и валидации конфига, после early-exit `--help`/`--version` |
| `onRun` | После разбора argv и валидаторов, перед `beforeRun` |
| `onAccess` | Лениво при первом обращении через `ctx.storages` |

| `cleanup` | Когда удаляется |
|---|---|
| `never` | Не удаляется |
| `always` | После выполнения, при успехе и при ошибке |
| `onSuccess` | Только при коде `0` |
| `onError` | Только при ненулевом коде |

Удаляются только ресурсы, созданные самим runner. Очистка выполняется после `onError`-хука; ошибка очистки не меняет код выхода.

### Валидация

- Схема конфига проверяет типы, обязательные поля и конфликтующие комбинации.
- `required: true` проверяет существующий ресурс до запуска; если `create` не `never`, проверка выполняется после создания на соответствующей фазе. Ошибка — код `2`.
- Форматы `config`/`custom` парсятся; у `env` проверяются `requiredKeys`; `log` проверяет путь/формат.
- `validate` получает значение и `Context`; возвращает `undefined`, строку ошибки или массив `{ path, message }`.
- `bun packages/core/src/validate.ts --storages <config...>` проверяет существующие хранилища без создания; отсутствующие ресурсы с `create != never` пропускаются.

### API

```ts
ctx.storages.<name>
```

- `config`: `read()`, `write(value)`.
- `env`: `read()`, `get(key)`, `requireKeys(keys?)`, `write(values)`.
- `log`: `write(level, message, meta?)`, `append(text)`; при `sink: true` туда дублируется `ctx.log`.
- `temp`/`custom`: `path`, `exists()`, `ensure()`, `remove()`; у файловых — `read()`/`write()`.
- Общее: `exists()`, `ensure()`, `validate()`, `remove()`, `createdByRunner`.

### Пример

```json
"storages": {
  "appConfig": {
    "type": "config",
    "format": "yaml",
    "base": "app",
    "path": "config/app.yaml",
    "required": true,
    "create": "never",
    "cleanup": "never"
  },
  "logs": {
    "type": "log",
    "base": "cwd",
    "path": "logs/cli.jsonl",
    "format": "jsonl",
    "sink": true,
    "create": "onLoad"
  },
  "scratch": {
    "type": "temp",
    "base": "temp",
    "kind": "dir",
    "create": "onRun",
    "cleanup": "always"
  }
}
```

---

## 16. Открытые вопросы (v2)

1. Строковая интерполяция переменных.
2. Локализация `description` и сообщений.
3. Песочница/allowlist для обработчиков, подпись спеки.
4. Кэширование скомпилированных TS-модулей.
5. Глобальные пользовательские опции на уровне спеки.
