import { appendFile } from "node:fs/promises";
import { join } from "node:path";

export default {
  specVersion: 1,
  name: "generation-cli",
  commands: {
    record: {
      description: "Append a label to calls.log",
      args: [
        { name: "label", type: "string", description: "Label", required: true },
      ],
      handler: async (ctx: {
        cwd: string;
        namedArgs: Record<string, unknown>;
        log: (level: "info", message: string) => void;
      }) => {
        const label = String(ctx.namedArgs.label);
        await appendFile(join(ctx.cwd, "calls.log"), `${label}\n`, "utf8");
        ctx.log("info", `recorded ${label}`);
      },
    },
    check: {
      description: "Record a check with a strict option",
      args: [
        { name: "target", type: "string", description: "Target", required: true },
      ],
      options: [
        { name: "strict", type: "boolean", description: "Strict mode", long: "strict" },
      ],
      handler: async (ctx: {
        cwd: string;
        namedArgs: Record<string, unknown>;
        options: Record<string, unknown>;
        log: (level: "info", message: string) => void;
      }) => {
        const target = String(ctx.namedArgs.target);
        const strict = ctx.options.strict === true ? ":strict" : "";
        await appendFile(join(ctx.cwd, "calls.log"), `check:${target}${strict}\n`, "utf8");
        ctx.log("info", `checked ${target}`);
      },
    },
    spew: {
      description: "Log a large message",
      args: [
        { name: "size", type: "int", description: "Message length", required: true },
      ],
      handler: async (ctx: {
        namedArgs: Record<string, unknown>;
        log: (level: "info", message: string) => void;
      }) => {
        ctx.log("info", "x".repeat(Number(ctx.namedArgs.size)));
      },
    },
    fail: {
      description: "Append a label and fail",
      args: [
        { name: "label", type: "string", description: "Label", required: true },
      ],
      handler: async (ctx: {
        cwd: string;
        namedArgs: Record<string, unknown>;
        log: (level: "error", message: string) => void;
      }) => {
        await appendFile(
          join(ctx.cwd, "calls.log"),
          `fail:${String(ctx.namedArgs.label)}\n`,
          "utf8",
        );
        ctx.log("error", "intentional failure");
        return 3;
      },
    },
  },
};
