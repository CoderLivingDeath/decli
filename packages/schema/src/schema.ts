import { z } from "zod";

/** Любое значение, допустимое в `variables`, `default` и `choices`. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const IDENTIFIER_PATTERN = /^[a-z][A-Za-z0-9]*$/;
export const HANDLER_REF_PATTERN =
  /^\.{1,2}\/[^#\\]+#(default|[A-Za-z_$][A-Za-z0-9_$]*)$/;
export const SCRIPT_REF_PATTERN =
  /^script:[a-z][a-z0-9-]*#[A-Za-z_$][A-Za-z0-9_$]*$/;
export const VERSION_PATTERN =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export const VALUE_TYPES = [
  "string",
  "int",
  "float",
  "boolean",
  "path",
  "json",
] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const HOOK_EVENTS = [
  "beforeParse",
  "afterParse",
  "beforeRun",
  "afterRun",
  "help",
  "log",
  "onError",
] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export const RESERVED_COMMANDS = new Set(["help", "version"]);
export const RESERVED_FLAGS = new Set([
  "-h",
  "--help",
  "-V",
  "--version",
  "-v",
  "--verbose",
  "-q",
  "--quiet",
  "--dry-run",
]);

/** Функция-обработчик: в TS-конфиге вместо строки-ссылки. */
export type HandlerFunction = (...args: never[]) => unknown;

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const nameSchema = z
  .string()
  .regex(NAME_PATTERN, 'expected kebab-case, e.g. "my-command"');

const identifierSchema = z
  .string()
  .regex(IDENTIFIER_PATTERN, 'expected camelCase, e.g. "maxRetries"');

const REFERENCE_PATTERN = new RegExp(
  `(?:${HANDLER_REF_PATTERN.source})|(?:${SCRIPT_REF_PATTERN.source})`,
);

const handlerRefSchema = z
  .string()
  .regex(
    REFERENCE_PATTERN,
    'expected a relative module reference like "./handlers/greet.ts#run" or "script:<id>#<export>"',
  );

const handlerFunctionSchema = z.custom<HandlerFunction>(
  (value) => typeof value === "function",
  "expected a function or a module reference",
);

const handlerTargetSchema = z.union([handlerRefSchema, handlerFunctionSchema]);

const valueTypeSchema = z.enum(VALUE_TYPES);

const commentSchema = z.string();

function valueMatchesType(value: unknown, type: ValueType): boolean {
  switch (type) {
    case "int":
      return typeof value === "number" && Number.isInteger(value);
    case "float":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "string":
    case "path":
      return typeof value === "string";
    case "json":
      return true;
  }
}

function checkType(
  value: unknown,
  type: ValueType,
  path: (string | number)[],
  ctx: z.RefinementCtx,
  label: string,
): void {
  if (!valueMatchesType(value, type)) {
    ctx.addIssue({
      code: "custom",
      path,
      message: `${label} must be of type ${type}`,
    });
  }
}

function checkList(
  values: readonly unknown[],
  type: ValueType,
  path: (string | number)[],
  ctx: z.RefinementCtx,
  label: string,
): void {
  values.forEach((value, index) => {
    checkType(value, type, [...path, index], ctx, label);
  });
}

export const argSchema = z
  .strictObject({
    $comment: commentSchema.optional(),
    name: identifierSchema,
    type: valueTypeSchema,
    description: z.string().min(1),
    required: z.boolean().optional(),
    default: jsonValueSchema.optional(),
    choices: z.array(jsonValueSchema).min(1).optional(),
    variadic: z.boolean().optional(),
    secret: z.boolean().optional(),
    validate: handlerTargetSchema.optional(),
  })
  .superRefine((arg, ctx) => {
    if (arg.required === true && arg.default !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: "`default` must not be set together with `required: true`",
      });
    }

    if (arg.choices !== undefined) {
      checkList(arg.choices, arg.type, ["choices"], ctx, "choice");
    }

    if (arg.default !== undefined) {
      if (arg.variadic === true) {
        if (!Array.isArray(arg.default)) {
          ctx.addIssue({
            code: "custom",
            path: ["default"],
            message: "variadic argument default must be an array",
          });
        } else {
          checkList(arg.default, arg.type, ["default"], ctx, "default item");
        }
      } else {
        checkType(arg.default, arg.type, ["default"], ctx, "default");
      }
    }
  });

export const optionSchema = z
  .strictObject({
    $comment: commentSchema.optional(),
    name: identifierSchema,
    short: z
      .string()
      .regex(/^[A-Za-z0-9]$/, "short flag must be a single character")
      .optional(),
    long: nameSchema.optional(),
    type: valueTypeSchema,
    description: z.string().min(1),
    required: z.boolean().optional(),
    default: jsonValueSchema.optional(),
    choices: z.array(jsonValueSchema).min(1).optional(),
    repeatable: z.boolean().optional(),
    env: z.string().regex(/^[A-Z_][A-Z0-9_]*$/, "expected UPPER_SNAKE_CASE").optional(),
    secret: z.boolean().optional(),
    validate: handlerTargetSchema.optional(),
  })
  .superRefine((option, ctx) => {
    if (option.short === undefined && option.long === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["short"],
        message: "at least one of `short` or `long` is required",
      });
    }

    if (option.required === true && option.default !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: "`default` must not be set together with `required: true`",
      });
    }

    if (option.repeatable === true && option.type === "boolean") {
      ctx.addIssue({
        code: "custom",
        path: ["repeatable"],
        message: "boolean options cannot be repeatable",
      });
    }

    if (option.choices !== undefined) {
      checkList(option.choices, option.type, ["choices"], ctx, "choice");
    }

    if (option.default !== undefined) {
      if (option.repeatable === true) {
        if (!Array.isArray(option.default)) {
          ctx.addIssue({
            code: "custom",
            path: ["default"],
            message: "repeatable option default must be an array",
          });
        } else {
          checkList(option.default, option.type, ["default"], ctx, "default item");
        }
      } else {
        checkType(option.default, option.type, ["default"], ctx, "default");
      }
    }
  });

export type ArgSpec = z.infer<typeof argSchema>;
export type OptionSpec = z.infer<typeof optionSchema>;

export interface CommandSpec {
  $comment?: string;
  description: string;
  handler?: string | HandlerFunction;
  validate?: string | HandlerFunction;
  commands?: Record<string, CommandSpec>;
  aliases?: string[];
  args?: ArgSpec[];
  options?: OptionSpec[];
  examples?: string[];
  hidden?: boolean;
  deprecated?: string;
}

const commandObjectSchema = z.strictObject({
  $comment: commentSchema.optional(),
  description: z.string().min(1),
  handler: handlerTargetSchema.optional(),
  validate: handlerTargetSchema.optional(),
  commands: z
    .record(nameSchema, z.lazy(() => commandSchema))
    .optional(),
  aliases: z.array(nameSchema).min(1).optional(),
  args: z.array(argSchema).optional(),
  options: z.array(optionSchema).optional(),
  examples: z.array(z.string().min(1)).optional(),
  hidden: z.boolean().optional(),
  deprecated: z.string().min(1).optional(),
});

export const commandSchema: z.ZodType<CommandSpec> = z.lazy(() =>
  commandObjectSchema.superRefine((command, ctx) => {
    const hasHandler = command.handler !== undefined;
    const hasCommands = command.commands !== undefined;

    if (hasHandler === hasCommands) {
      ctx.addIssue({
        code: "custom",
        path: hasHandler ? ["commands"] : ["handler"],
        message: hasHandler
          ? "a command cannot have both `handler` and `commands`"
          : "a command must have either `handler` or `commands`",
      });
    }

    if (hasCommands) {
      for (const field of ["args", "options", "validate"] as const) {
        if (command[field] !== undefined) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: `group command cannot have \`${field}\``,
          });
        }
      }

      validateCommandMap(command.commands!, ctx, ["commands"]);
    }

    const args = command.args ?? [];
    const argNames = new Set<string>();
    let optionalSeen = false;

    args.forEach((arg, index) => {
      const path = ["args", index];
      if (argNames.has(arg.name)) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "name"],
          message: `duplicate argument name "${arg.name}"`,
        });
      }
      argNames.add(arg.name);

      if (arg.variadic === true && index !== args.length - 1) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "variadic"],
          message: "variadic argument must be the last one",
        });
      }

      if (arg.required === true && optionalSeen) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "required"],
          message: "required argument cannot follow an optional argument",
        });
      }

      if (arg.required !== true) {
        optionalSeen = true;
      }
    });

    const options = command.options ?? [];
    const optionNames = new Set<string>();
    const shortFlags = new Map<string, number>();
    const longFlags = new Map<string, number>();

    options.forEach((option, index) => {
      const path = ["options", index];

      if (optionNames.has(option.name)) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "name"],
          message: `duplicate option name "${option.name}"`,
        });
      }
      optionNames.add(option.name);

      if (option.short !== undefined) {
        const flag = `-${option.short}`;
        if (RESERVED_FLAGS.has(flag)) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "short"],
            message: `"${flag}" is reserved by a global option`,
          });
        }
        const previous = shortFlags.get(flag);
        if (previous !== undefined) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "short"],
            message: `duplicate short flag "${flag}" (also used by option #${previous})`,
          });
        } else {
          shortFlags.set(flag, index);
        }
      }

      if (option.long !== undefined) {
        const flag = `--${option.long}`;
        if (RESERVED_FLAGS.has(flag)) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "long"],
            message: `"${flag}" is reserved by a global option`,
          });
        }
        const previous = longFlags.get(flag);
        if (previous !== undefined) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "long"],
            message: `duplicate long flag "${flag}" (also used by option #${previous})`,
          });
        } else {
          longFlags.set(flag, index);
        }
      }
    });
  }),
) as z.ZodType<CommandSpec>;

function validateCommandMap(
  commands: Record<string, CommandSpec>,
  ctx: z.RefinementCtx,
  basePath: (string | number)[],
): void {
  const names = Object.keys(commands);

  if (names.length === 0) {
    ctx.addIssue({
      code: "custom",
      path: basePath,
      message: "at least one command is required",
    });
  }

  const owners = new Map<string, string>();

  for (const name of names) {
    if (RESERVED_COMMANDS.has(name)) {
      ctx.addIssue({
        code: "custom",
        path: [...basePath, name],
        message: `"${name}" is a reserved command name`,
      });
    }
    owners.set(name, name);
  }

  for (const [name, command] of Object.entries(commands)) {
    (command.aliases ?? []).forEach((alias, index) => {
      const path = [...basePath, name, "aliases", index];

      if (RESERVED_COMMANDS.has(alias)) {
        ctx.addIssue({
          code: "custom",
          path,
          message: `"${alias}" is a reserved command name`,
        });
        return;
      }

      const owner = owners.get(alias);
      if (owner !== undefined) {
        ctx.addIssue({
          code: "custom",
          path,
          message: `alias "${alias}" collides with "${owner}"`,
        });
        return;
      }

      owners.set(alias, name);
    });
  }
}

export const hookSchema = z.strictObject({
  $comment: commentSchema.optional(),
  event: z.enum(HOOK_EVENTS),
  handler: handlerTargetSchema,
  priority: z.number().int().optional(),
});

export const STORAGE_TYPES = ["config", "env", "log", "temp", "custom"] as const;
export const STORAGE_BASES = ["app", "cwd", "config", "temp"] as const;
export const STORAGE_CREATE = ["never", "onLoad", "onRun", "onAccess"] as const;
export const STORAGE_CLEANUP = ["never", "always", "onSuccess", "onError"] as const;
export const STORAGE_FORMATS = ["json", "toml", "yaml"] as const;
export const STORAGE_KINDS = ["file", "dir"] as const;
export const LOG_FORMATS = ["text", "jsonl"] as const;
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

export type StorageType = (typeof STORAGE_TYPES)[number];
export type StorageBase = (typeof STORAGE_BASES)[number];
export type StorageCreate = (typeof STORAGE_CREATE)[number];
export type StorageCleanup = (typeof STORAGE_CLEANUP)[number];
export type StorageFormat = (typeof STORAGE_FORMATS)[number];
export type StorageKind = (typeof STORAGE_KINDS)[number];
export type LogFormat = (typeof LOG_FORMATS)[number];

export const BUNDLE_FORMATS = ["esm", "cjs"] as const;
export const BUNDLE_PLATFORMS = ["node", "bun", "deno", "neutral"] as const;
export const ASSET_LOADERS = ["text", "json", "dataurl", "base64", "file"] as const;

export const bundleSchema = z
  .strictObject({
    $comment: commentSchema.optional(),
    output: z
      .string()
      .min(1)
      .regex(/\.(m?js|cjs)$/, "output must end with .js, .mjs or .cjs")
      .optional(),
    format: z.enum(BUNDLE_FORMATS).optional(),
    platform: z.enum(BUNDLE_PLATFORMS).optional(),
    target: z.string().min(1).optional(),
    minify: z.boolean().optional(),
    sourcemap: z.union([z.boolean(), z.enum(["inline", "external"])]).optional(),
    embedSpec: z.boolean().optional(),
    legalComments: z.enum(["none", "inline", "eof"]).optional(),
    external: z.array(z.string().min(1)).optional(),
    define: z.record(z.string(), z.string()).optional(),
    include: z.array(z.string().min(1)).optional(),
    assets: z.record(z.string(), z.enum(ASSET_LOADERS)).optional(),
  })
  .superRefine((bundle, ctx) => {
    const format = bundle.format ?? "esm";
    const output = bundle.output;

    if (output === undefined) {
      return;
    }

    if (format === "esm" && output.endsWith(".cjs")) {
      ctx.addIssue({
        code: "custom",
        path: ["output"],
        message: 'esm bundle output cannot use the ".cjs" extension',
      });
    }

    if (format === "cjs" && output.endsWith(".mjs")) {
      ctx.addIssue({
        code: "custom",
        path: ["output"],
        message: 'cjs bundle output cannot use the ".mjs" extension',
      });
    }
  });

const storageCommonSchema = {
  $comment: commentSchema.optional(),
  base: z.enum(STORAGE_BASES).optional(),
  create: z.enum(STORAGE_CREATE).default("never"),
  cleanup: z.enum(STORAGE_CLEANUP).default("never"),
  required: z.boolean().default(false),
  validate: handlerTargetSchema.optional(),
};

const configStorageSchema = z.strictObject({
  ...storageCommonSchema,
  type: z.literal("config"),
  format: z.enum(STORAGE_FORMATS).optional(),
  path: z.string().min(1),
  initial: jsonValueSchema.optional(),
});

const envStorageSchema = z.strictObject({
  ...storageCommonSchema,
  type: z.literal("env"),
  path: z.string().min(1),
  requiredKeys: z.array(z.string().min(1)).min(1).optional(),
  initial: z.record(z.string(), z.string()).optional(),
});

const logStorageSchema = z.strictObject({
  ...storageCommonSchema,
  type: z.literal("log"),
  path: z.string().min(1),
  format: z.enum(LOG_FORMATS).default("text"),
  level: z.enum(LOG_LEVELS).default("info"),
  sink: z.boolean().default(false),
  create: z.enum(STORAGE_CREATE).default("onLoad"),
});

const tempStorageSchema = z.strictObject({
  ...storageCommonSchema,
  type: z.literal("temp"),
  create: z.enum(STORAGE_CREATE).default("onRun"),
  cleanup: z.enum(STORAGE_CLEANUP).default("always"),
  path: z.string().min(1).optional(),
  kind: z.enum(STORAGE_KINDS).default("dir"),
  prefix: z
    .string()
    .regex(/^[A-Za-z0-9._-]*$/, "prefix may contain only letters, digits, dot, dash and underscore")
    .optional(),
  initial: jsonValueSchema.optional(),
});

const customStorageSchema = z.strictObject({
  ...storageCommonSchema,
  type: z.literal("custom"),
  path: z.string().min(1),
  kind: z.enum(STORAGE_KINDS).default("file"),
  format: z.enum(STORAGE_FORMATS).optional(),
  initial: jsonValueSchema.optional(),
});

export const storageSchema = z
  .discriminatedUnion("type", [
    configStorageSchema,
    envStorageSchema,
    logStorageSchema,
    tempStorageSchema,
    customStorageSchema,
  ])
  .superRefine((storage, ctx) => {
    if (storage.type === "temp") {
      const base = storage.base ?? "temp";

      if (base !== "temp" && storage.path === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["path"],
          message: '`path` is required when `base` is not "temp"',
        });
      }

      if (storage.kind === "dir" && storage.initial !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["initial"],
          message: "`initial` is not allowed for a directory storage",
        });
      }
    }

    if (storage.type === "custom") {
      if (storage.kind === "dir" && storage.format !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["format"],
          message: "`format` is not allowed for a directory storage",
        });
      }

      if (storage.kind === "dir" && storage.initial !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["initial"],
          message: "`initial` is not allowed for a directory storage",
        });
      }
    }
  });

export type ConfigStorageSpec = z.infer<typeof configStorageSchema>;
export type EnvStorageSpec = z.infer<typeof envStorageSchema>;
export type LogStorageSpec = z.infer<typeof logStorageSchema>;
export type TempStorageSpec = z.infer<typeof tempStorageSchema>;
export type CustomStorageSpec = z.infer<typeof customStorageSchema>;
export type StorageSpec = z.infer<typeof storageSchema>;

export const configSchema = z
  .strictObject({
    $schema: z.string().optional(),
    $comment: commentSchema.optional(),
    specVersion: z.literal(1),
    name: nameSchema,
    version: z.string().regex(VERSION_PATTERN, "expected SemVer, e.g. 1.2.3").optional(),
    description: z.string().min(1).optional(),
    variables: z.record(z.string(), jsonValueSchema).optional(),
    storages: z.record(identifierSchema, storageSchema).optional(),
    commands: z.record(nameSchema, commandSchema),
    hooks: z.array(hookSchema).optional(),
    bundle: bundleSchema.optional(),
  })
  .superRefine((config, ctx) => {
    validateCommandMap(config.commands, ctx, ["commands"]);
  });

export type HookSpec = z.infer<typeof hookSchema>;
export type BundleSpec = z.infer<typeof bundleSchema>;
export type CliConfig = z.infer<typeof configSchema>;
