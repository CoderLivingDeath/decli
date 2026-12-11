import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isPlatformInvocation } from "../../apps/client/src/platform/dispatch";

describe("platform dispatch", () => {
  test("dispatches a verb when no file exists", async () => {
    const dir = await mkdtemp(join(tmpdir(), "decli-dispatch-"));
    try {
      expect(isPlatformInvocation("install", dir)).toBe(true);
      expect(isPlatformInvocation("./cli.json", dir)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("keeps a config named like a verb", async () => {
    const dir = await mkdtemp(join(tmpdir(), "decli-dispatch-"));
    try {
      await Bun.write(join(dir, "run"), "{}");
      expect(isPlatformInvocation("run", dir)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("treats workflow as a verb only without a matching file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "decli-dispatch-"));
    try {
      expect(isPlatformInvocation("workflow", dir)).toBe(true);
      await Bun.write(join(dir, "workflow"), "{}");
      expect(isPlatformInvocation("workflow", dir)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
