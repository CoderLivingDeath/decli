export class PlatformError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = 1,
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

export class UsageError extends PlatformError {
  constructor(message: string) {
    super(message, 2);
    this.name = "UsageError";
  }
}
