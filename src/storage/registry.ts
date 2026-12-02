import { dirname, resolve } from "node:path";
import type { CliConfig, StorageCreate, StorageSpec } from "../config/schema";
import type { HandlerResolver } from "../runtime/handlers";
import type { Context, Sink } from "../runtime/types";
import { StorageError } from "./errors";
import { defaultTempDir, resolveStoragePath, type StoragePathOptions } from "./paths";
import {
  BaseStorage,
  ConfigStorageImpl,
  CustomStorageImpl,
  EnvStorageImpl,
  LogStorageImpl,
  TempStorageImpl,
} from "./storages";
import { pathExists } from "./content";
import type { LogStorageHandle, Storage, StorageValidationIssue } from "./types";

export interface StorageRegistryOptions {
  configPath: string;
  cwd: string;
  appDir?: string;
  tempDir?: string;
  handlerRegistry: HandlerResolver;
  stderr?: Sink;
}

export interface StorageValidationEntry {
  name: string;
  type: StorageSpec["type"];
  path: string;
  checked: boolean;
  issues: StorageValidationIssue[];
}

interface StorageEntry {
  spec: StorageSpec;
  storage: BaseStorage;
}

export class StorageRegistry {
  private readonly entries: StorageEntry[] = [];
  private readonly byName = new Map<string, BaseStorage>();
  private readonly stderr?: Sink;
  private context: Context | undefined;

  constructor(config: CliConfig, options: StorageRegistryOptions) {
    const configPath = resolve(options.configPath);
    const cwd = resolve(options.cwd);
    const configDir = dirname(configPath);
    const pathOptions: StoragePathOptions = {
      appDir: resolve(cwd, options.appDir ?? configDir),
      cwd,
      configDir,
      tempDir: resolve(cwd, options.tempDir ?? defaultTempDir()),
    };

    this.stderr = options.stderr;

    const usedPaths = new Map<string, string>();

    for (const [name, spec] of Object.entries(config.storages ?? {})) {
      const path = resolveStoragePath(name, spec, pathOptions);
      const previous = usedPaths.get(path);

      if (previous !== undefined) {
        throw new StorageError(
          name,
          `storage "${name}" uses the same path as "${previous}": ${path}`,
          { path },
        );
      }

      usedPaths.set(path, name);

      const init = {
        name,
        path,
        handlerRegistry: options.handlerRegistry,
      };

      let storage: BaseStorage;

      switch (spec.type) {
        case "config":
          storage = new ConfigStorageImpl(init, spec);
          break;
        case "env":
          storage = new EnvStorageImpl(init, spec);
          break;
        case "log":
          storage = new LogStorageImpl(init, spec);
          break;
        case "temp":
          storage = new TempStorageImpl(init, spec);
          break;
        case "custom":
          storage = new CustomStorageImpl(init, spec);
          break;
      }

      this.entries.push({ spec, storage });
      this.byName.set(name, storage);
    }
  }

  record(): Readonly<Record<string, Storage>> {
    const record: Record<string, Storage> = {};

    for (const { storage } of this.entries) {
      record[storage.name] = storage as unknown as Storage;
    }

    return Object.freeze(record);
  }

  get(name: string): Storage | undefined {
    return this.byName.get(name) as unknown as Storage | undefined;
  }

  logSinks(): LogStorageHandle[] {
    return this.entries
      .map(({ storage }) => storage)
      .filter(
        (storage): storage is LogStorageImpl =>
          storage instanceof LogStorageImpl && storage.sink,
      );
  }

  setContext(context: Context): void {
    this.context = context;

    for (const { storage } of this.entries) {
      storage.setContext(context);
    }
  }

  async preflight(): Promise<StorageValidationIssue[]> {
    const issues: StorageValidationIssue[] = [];

    for (const { spec, storage } of this.entries) {
      const exists = await pathExists(storage.path);
      const result =
        spec.required && (exists || spec.create === "never")
          ? await storage.validate(this.context)
          : await storage.preflight();

      if (!result.ok) {
        issues.push(
          ...result.issues.map((issue) => this.withStorage(storage.name, issue)),
        );
      }
    }

    return issues;
  }

  async createPhase(phase: Exclude<StorageCreate, "never" | "onAccess">): Promise<void> {
    for (const { spec, storage } of this.entries) {
      if (spec.create === phase) {
        await storage.ensure(this.context);
      }
    }
  }

  async validateAll(): Promise<StorageValidationEntry[]> {
    const reports: StorageValidationEntry[] = [];

    for (const { spec, storage } of this.entries) {
      if (!(await pathExists(storage.path))) {
        if (spec.create !== "never" || !spec.required) {
          reports.push({
            name: storage.name,
            type: storage.type,
            path: storage.path,
            checked: false,
            issues: [],
          });
          continue;
        }
      }

      const result = await storage.validate(this.context);
      reports.push({
        name: storage.name,
        type: storage.type,
        path: storage.path,
        checked: true,
        issues: result.issues.map((issue) =>
          this.withStorage(storage.name, issue),
        ),
      });
    }

    return reports;
  }

  async cleanup(exitCode: number): Promise<void> {
    for (const { spec, storage } of [...this.entries].reverse()) {
      if (!storage.createdByRunner || !shouldCleanup(spec.cleanup, exitCode)) {
        continue;
      }

      try {
        await storage.remove();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.stderr?.write(
          `warning: cannot remove storage "${storage.name}" at ${storage.path}: ${reason}\n`,
        );
      }
    }
  }

  private withStorage(
    storage: string,
    issue: StorageValidationIssue,
  ): StorageValidationIssue {
    return {
      path: issue.path === "" ? storage : `${storage}.${issue.path}`,
      message: issue.message,
    };
  }
}

function shouldCleanup(
  cleanup: StorageSpec["cleanup"],
  exitCode: number,
): boolean {
  switch (cleanup) {
    case "never":
      return false;
    case "always":
      return true;
    case "onSuccess":
      return exitCode === 0;
    case "onError":
      return exitCode !== 0;
  }
}
