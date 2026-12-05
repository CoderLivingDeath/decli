# Публичный API

Пакет экспортирует runtime, загрузчик конфигов, схему валидации и типы из `packages/core/src/index.ts`.

```ts
import {
  runCli,
  runEmbedded,
  runProgram,
  loadConfig,
  validateConfig,
  buildBundle,
  buildCli,
} from "decli";
```

## `runProgram(argv, options?)`

Полный раннер в стиле `decli <config> <command> ...`:

```ts
import { runProgram } from "decli";

const code = await runProgram(process.argv.slice(2), {
  cwd: process.cwd(),
});
process.exitCode = code;
```

`argv` включает путь к конфигу. Возвращает код выхода, не вызывает `process.exit()`.

## `runCli(options)`

Запуск уже известного конфига:

```ts
import { runCli } from "decli";

const code = await runCli({
  configPath: "./cli.json",
  argv: ["greet", "World", "--times", "2"],
  cwd: process.cwd(),
});
```

### `RunOptions`

| Поле | Описание |
|---|---|
| `configPath` | Путь к конфигу |
| `argv` | Аргументы CLI-спеки, без пути к конфигу |
| `cwd` | Рабочий каталог |
| `appDir` | Каталог для `base: "app"` |
| `tempDir` | Корень для `base: "temp"` |
| `stdout` | Sink с методом `write(chunk)` |
| `stderr` | Sink с методом `write(chunk)` |
| `env` | Карта переменных окружения для `env`-опций |

Возвращает `Promise<number>` — код выхода. Все ошибки перехватываются, `onError` выполняется, cleanup хранилищ происходит в `finally`.

Пример с перехватом вывода:

```ts
let stdout = "";
let stderr = "";

const code = await runCli({
  configPath: "./cli.json",
  argv: ["--help"],
  stdout: { write: (chunk) => { stdout += chunk; } },
  stderr: { write: (chunk) => { stderr += chunk; } },
});
```

## `runEmbedded(options)`

Исполняет уже загруженный конфиг без чтения файла. Используется собранным бандлом.

```ts
import { runEmbedded, StaticHandlerRegistry } from "decli";

const code = await runEmbedded({
  config,
  handlers: new StaticHandlerRegistry(handlerMap),
  argv: process.argv.slice(2),
});
```

## `buildBundle(options)`

Собирает ESM single-file бандл:

```ts
import { buildBundle } from "decli";

const code = await buildBundle({
  configPath: "./cli.json",
  cwd: process.cwd(),
  minify: true,
});
```

Возвращает `0` при успехе и `2` при ошибке сборки. Подробности — в [build.md](./build.md).

## `buildCli(argv, options?)`

Обёртка над `buildBundle` для команды `decli build`. Принимает argv после `build`, обрабатывает `--config`, `--minify`, `--no-minify`, `--sourcemap` и `--help`, возвращает код выхода. Используется `apps/client`; для встраивания обычно достаточно `buildBundle`.

## `loadConfig(file)`

Читает конфиг любого поддерживаемого формата и рекурсивно раскрывает `$include`.

```ts
import { loadConfig } from "decli";

const raw = await loadConfig("./cli.json");
```

- Поддерживаются `.json`, `.toml`, `.yaml/.yml`, `.ts/.mts/.cts`, `.js/.mjs/.cjs`.
- TS/JS должны экспортировать `default` или именованный `config`.
- Ошибки формата, отсутствующие include и циклы выбрасываются как исключения.

## `validateConfig(input)`

Проверяет уже загруженный объект по Zod-схеме:

```ts
import { validateConfig } from "decli";

const result = validateConfig(raw);

if (result.ok) {
  const config = result.config;
} else {
  for (const issue of result.issues) {
    console.error(issue.path, issue.message);
  }
}
```

`validateConfig` не раскрывает `$include` и не проверяет существование handler-файлов. Для полной проверки используйте `loadConfig` + `validateConfig` или CLI `bun packages/core/src/validate.ts`.

## Типы

```ts
import type {
  Context,
  RunContext,
  Handler,
  Validator,
  CommandValidator,
  LogLevel,
  OptionValue,
  Storage,
  StorageHandle,
  ConfigStorageHandle,
  EnvStorageHandle,
  LogStorageHandle,
  TempStorageHandle,
  CustomStorageHandle,
  StorageValidationIssue,
  StorageValidationResult,
  StorageValidator,
} from "decli";
```

- `Context` — базовый контекст (`command`, `variables`, `cwd`, `specPath`, `verbose`, `quiet`, `storages`, `log`).
- `RunContext` — контекст выполнения с `args`, `namedArgs`, `options`.
- `Handler` — `(ctx: RunContext) => void | number | Promise<...>`.
- `Validator` — валидатор значения `(value, ctx) => void | string | ...`.
- `CommandValidator` — валидатор команды `(ctx) => void | string | ...`.

## Коды выхода

| Код | Значение |
|---|---|
| `0` | Успех |
| `1` | Ошибка внутри handler |
| `2` | Ошибка argv, конфига, валидации или хранилища до handler |
| `0..255` | Числовой возврат handler |

`runCli` и `runProgram` всегда возвращают код; решение о `process.exitCode` остаётся за вызывающим кодом.
