import type { ResolvedHook } from "./hooks";
import { runLogHooks } from "./hooks";
import type { Context, LogLevel, Sink } from "./types";

export interface LogSink {
  readonly name: string;
  write(level: LogLevel, message: string): void;
}

export interface LoggerOptions {
  base: Omit<Context, "log">;
  stderr: Sink;
  hooks: readonly ResolvedHook[];
  sinks?: readonly LogSink[];
}

export interface Logger {
  log(level: LogLevel, message: string): void;
}

export function createLogger(options: LoggerOptions): Logger {
  const write = (level: LogLevel, message: string): void => {
    options.stderr.write(`${level}: ${message}\n`);
  };

  return {
    log(level, message) {
      // `--quiet` сильнее `--verbose`: глушит и debug, и info.
      if (options.base.quiet && (level === "debug" || level === "info")) {
        return;
      }
      if (level === "debug" && !options.base.verbose) {
        return;
      }

      const suppressed = runLogHooks(options.hooks, {
        ...options.base,
        level,
        message,
        log: write,
      });

      if (!suppressed) {
        write(level, message);

        for (const sink of options.sinks ?? []) {
          try {
            sink.write(level, message);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            options.stderr.write(
              `warning: log sink "${sink.name}" failed: ${reason}\n`,
            );
          }
        }
      }
    },
  };
}
