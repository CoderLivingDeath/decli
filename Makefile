BUN ?= bun
CONFIG ?= spec/example.json
ARGS ?=

.DEFAULT_GOAL := help
.PHONY: help install typecheck test validate examples cli build clean clean-logs

help:
	@echo "decli targets:"
	@echo "  make install     install dependencies"
	@echo "  make typecheck   tsc --noEmit"
	@echo "  make test        run bun tests"
	@echo "  make validate    validate reference and example configs"
	@echo "  make examples    show help of both example CLIs"
	@echo "  make cli         run CONFIG with ARGS, e.g. make cli CONFIG=spec/example.json ARGS=\"greet World\""
	@echo "  make build       build CONFIG into a single ESM bundle"
	@echo "  make clean       remove generated data/export files, preserve logs"
	@echo "  make clean-logs  remove example log files"

install:
	$(BUN) install

typecheck:
	$(BUN) x tsc --noEmit

test:
	$(BUN) test tests

validate:
	$(BUN) run validate spec/example.json spec/example.toml spec/example.yaml spec/example.config.ts examples/tasks/cli.json examples/project-management/cli.json

examples:
	$(BUN) run cli examples/tasks/cli.json --help
	$(BUN) run cli examples/project-management/cli.json --help

cli:
	$(BUN) apps/client/src/bin/decli.ts $(CONFIG) $(ARGS)

build:
	$(BUN) apps/client/src/bin/decli.ts build --config $(CONFIG)

clean:
	rm -f examples/tasks/tasks.json examples/tasks/tasks-export.json examples/project-management/projects.json
	rm -f examples/tasks/storages/tasks.json examples/tasks/storages/tasks-export.json examples/project-management/storages/projects.json
	rm -rf spec/dist

clean-logs:
	rm -rf examples/tasks/logs examples/project-management/logs
	rm -rf examples/tasks/storages/logs examples/project-management/storages/logs
