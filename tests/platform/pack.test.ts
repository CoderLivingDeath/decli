import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { packCommand } from "../../apps/client/src/platform/pack";
import { UsageError } from "../../apps/client/src/platform/errors";
import { verifyArchive } from "../../apps/client/src/platform/package-format";

const directories: string[] = [];

async function makeDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "decli-pack-test-"));
  directories.push(dir);
  return dir;
}

async function makeKey(dir: string): Promise<{ keyId: string; publicKey: string }> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "Ed25519" } as never,
    true,
    ["sign", "verify"] as never,
  );
  const privateKey = Buffer.from(
    await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
  ).toString("base64");
  const publicKey = Buffer.from(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  ).toString("base64");
  const keyId = "test-key";
  await Bun.write(join(dir, "key.json"), JSON.stringify({ keyId, privateKey }));
  return { keyId, publicKey };
}

async function makeConfig(dir: string, name = "demo"): Promise<void> {
  await Bun.write(
    join(dir, "cli.json"),
    JSON.stringify({
      specVersion: 1,
      name,
      version: "1.0.0",
      commands: {
        greet: {
          description: "Greet",
          handler: "./handler.ts#run",
          args: [
            { name: "name", type: "string", description: "Name", required: true },
          ],
        },
      },
    }),
  );
  await Bun.write(
    join(dir, "handler.ts"),
    'export async function run(ctx: { namedArgs: { name: string } }): Promise<void> {\n' +
      '  await Bun.write("marker.txt", String(ctx.namedArgs.name));\n' +
      "}\n",
  );
}

afterEach(async () => {
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("decli pack", () => {
  test("builds a signed archive with config and handlers", async () => {
    const dir = await makeDir();
    await makeConfig(dir);
    const key = await makeKey(dir);
    const archive = join(dir, "demo.tar.gz");

    const result = await packCommand(
      ["--config", join(dir, "cli.json"), "--out", archive, "--key", join(dir, "key.json")],
      { cwd: dir, env: { SOURCE_DATE_EPOCH: "1700000000" } },
    );

    expect(result.name).toBe("demo");
    expect(result.version).toBe("1.0.0");

    const bytes = new Uint8Array(await Bun.file(archive).arrayBuffer());
    const verified = await verifyArchive(bytes, {
      [key.keyId]: new Uint8Array(Buffer.from(key.publicKey, "base64")),
    });
    expect(verified.digest).toBe(result.digest);
    expect([...verified.files.keys()].sort()).toEqual([
      "decli.json",
      "handler.ts",
      "manifest.json",
    ]);
  });

  test("is deterministic with SOURCE_DATE_EPOCH", async () => {
    const dir = await makeDir();
    await makeConfig(dir);
    await makeKey(dir);
    const env = { SOURCE_DATE_EPOCH: "1700000000" };
    const args = ["--config", join(dir, "cli.json"), "--key", join(dir, "key.json")];

    const first = await packCommand([...args, "--out", join(dir, "a.tar.gz")], { cwd: dir, env });
    const second = await packCommand([...args, "--out", join(dir, "b.tar.gz")], { cwd: dir, env });
    expect(first.digest).toBe(second.digest);
  });

  test("rejects inline functions", async () => {
    const dir = await makeDir();
    await makeKey(dir);
    await Bun.write(
      join(dir, "cli.ts"),
      `export default {
        specVersion: 1,
        name: "inline",
        version: "1.0.0",
        commands: { greet: { description: "Greet", handler: () => {} } },
      };\n`,
    );

    await expect(
      packCommand(
        ["--config", join(dir, "cli.ts"), "--key", join(dir, "key.json"), "--out", join(dir, "x.tar.gz")],
        { cwd: dir, env: {} },
      ),
    ).rejects.toBeInstanceOf(UsageError);
  });
});
