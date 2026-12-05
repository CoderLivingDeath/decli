# Пример: `hello-bundle`

Минимальный CLI для демонстрации `decli build`: конфиг + один обработчик собираются
в один ESM-файл, который работает без исходного `cli.json`.

## Сборка

Из этой папки:

```bash
bun ../../apps/client/src/bin/decli.ts build --config ./cli.json
```

Из корня репозитория:

```bash
bun apps/client/src/bin/decli.ts build --config examples/bundle/cli.json
```

Ожидаемый результат:

```text
built examples/bundle/dist/hello-bundle.js
raw: ... KB
gzip: ... KB
```

## Запуск

Исходный конфиг и `handlers/` больше не нужны:

```bash
node ./dist/hello-bundle.js greet World
node ./dist/hello-bundle.js greet World --shout
node ./dist/hello-bundle.js --help
node ./dist/hello-bundle.js --version
```

```text
Hello, World!
HELLO, WORLD!

hello-bundle 1.0.0

Usage: hello-bundle <command> [options]
...
```

## Что показывает

- `bundle.embedSpec: true` — конфиг внутри бандла;
- `format: esm` и `platform: node`;
- минификацию;
- сборку только используемого handler;
- запуск без `cli.json` и `handlers/`;
- `--help`/`--version` из встроенного конфига.

## Ограничения

Это ESM single-file MVP. CJS, deno/neutral, `embedSpec: false`, external sourcemap
и `file`-assets пока не поддерживаются.
