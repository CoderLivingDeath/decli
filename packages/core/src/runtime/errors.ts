export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.name = new.target.name;
    this.exitCode = exitCode;
  }
}

/** Ошибка использования: argv, required, choices, неизвестная команда. Код 2. */
export class UsageError extends CliError {
  readonly usage?: string;

  constructor(message: string, usage?: string) {
    super(message, 2);
    this.usage = usage;
  }
}

/** Ошибка конфигурации: битая спека, нет обработчика или экспорта. Код 2. */
export class SpecError extends CliError {
  constructor(message: string) {
    super(message, 2);
  }
}

/** Ошибка выполнения: throw в handler/validate/hook. Код 1. */
export class RuntimeFailure extends CliError {
  constructor(message: string) {
    super(message, 1);
  }
}
