import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

export default {
  specVersion: 1,
  name: "workflow-cli",
  commands: {
    record: {
      description: "Append a label to calls.log",
      args: [
        { name: "label", type: "string", description: "Label", required: true },
      ],
      handler: async (ctx: { cwd: string; namedArgs: Record<string, unknown>; log: (level: "info", message: string) => void }) => {
        const label = String(ctx.namedArgs.label);
        await appendFile(join(ctx.cwd, "calls.log"), `${label}\n`, "utf8");
        ctx.log("info", `recorded ${label}`);
      },
    },
    fail: {
      description: "Append a label and fail",
      args: [
        { name: "label", type: "string", description: "Label", required: true },
      ],
      handler: async (ctx: { cwd: string; namedArgs: Record<string, unknown>; log: (level: "error", message: string) => void }) => {
        const label = String(ctx.namedArgs.label);
        await appendFile(join(ctx.cwd, "calls.log"), `fail:${label}\n`, "utf8");
        ctx.log("error", "intentional failure");
        return 3;
      },
    },
    spew: {
      description: "Log a large message",
      args: [
        { name: "size", type: "int", description: "Message length", required: true },
      ],
      handler: async (ctx: { namedArgs: Record<string, unknown>; log: (level: "info", message: string) => void }) => {
        ctx.log("info", "x".repeat(Number(ctx.namedArgs.size)));
      },
    },
    "check-state": {
      description: "Check that a step is already recorded in state",
      args: [
        { name: "path", type: "path", description: "State file", required: true },
        { name: "step", type: "string", description: "Step id", required: true },
      ],
      handler: async (ctx: { namedArgs: Record<string, unknown> }) => {
        const state = JSON.parse(
          await readFile(String(ctx.namedArgs.path), "utf8"),
        ) as { steps?: Array<{ id?: string; status?: string }> };
        const found = (state.steps ?? []).some(
          (step) =>
            step.id === ctx.namedArgs.step && step.status === "completed",
        );
        return found ? 0 : 9;
      },
    },
  },
};
