import type { Assembler } from "@decli/streaming";
import { runCli } from "../runtime/run";
import type { Sink } from "../runtime/types";

export interface ExecuteRevisionOptions {
  readonly commandId: string;
  /** `latest` (по умолчанию) или явный `sha256:...`; снимок берётся до запуска. */
  readonly reference?: string;
  /** Аргументы Core CLI, начиная с имени команды. */
  readonly argv?: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly stdout?: Sink;
  readonly stderr?: Sink;
  readonly tempDir?: string;
  readonly appDir?: string;
}

export interface ExecutionResult {
  readonly exitCode: number;
  readonly revision: string;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Запускает закоммиченную ревизию через Core `runCli`.
 * Ревизия проверяется и пришпиливается до материализации, поэтому новый commit
 * во время запуска не меняет код; следующий вызов снова разрешает `latest`.
 */
export async function executeRevision(
  assembler: Assembler,
  options: ExecuteRevisionOptions,
): Promise<ExecutionResult> {
  const revision = await assembler.pinRevision(options.commandId, options.reference);
  const materialized = await assembler.materializeRevision(
    options.commandId,
    revision.digest,
    options.tempDir,
  );
  const stdout: string[] = [];
  const stderr: string[] = [];

  try {
    const exitCode = await runCli({
      configPath: materialized.configPath,
      argv: options.argv ?? [],
      stdout: tee(options.stdout, stdout),
      stderr: tee(options.stderr, stderr),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.tempDir === undefined ? {} : { tempDir: options.tempDir }),
      ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
    });

    return {
      exitCode,
      revision: revision.digest,
      stdout: stdout.join(""),
      stderr: stderr.join(""),
    };
  } finally {
    await materialized.cleanup();
  }
}

function tee(sink: Sink | undefined, captured: string[]): Sink {
  return {
    write(chunk: string): void {
      captured.push(chunk);
      sink?.write(chunk);
    },
  };
}
