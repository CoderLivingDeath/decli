import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, validateConfig } from "@decli/core";
import {
  MAX_XML_BODY_BYTES,
  MAX_XML_DOCUMENT_BYTES,
  detectFormat,
  loadConfig,
  loadXmlApplication,
} from "@decli/schema";

const fixtures = fileURLToPath(new URL("./fixtures/xml-sfc", import.meta.url));

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(config: string, argv: string[]): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  const code = await runCli({
    configPath: config,
    argv,
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } },
  });

  return { code, stdout, stderr };
}

async function withTempDir<T>(prefix: string, body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix));

  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("extension routing", () => {
  test(".decli.xml is routed to the XML loader", () => {
    expect(detectFormat("hello.decli.xml")).toBe("xml");
    expect(detectFormat("HELLO.DECLI.XML")).toBe("xml");
  });

  test("plain .xml stays unsupported", async () => {
    expect(detectFormat(join(fixtures, "plain.xml"))).toBeUndefined();
    await expect(loadConfig(join(fixtures, "plain.xml"))).rejects.toThrow(
      "unsupported config extension",
    );

    const result = await run(join(fixtures, "plain.xml"), []);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unsupported config extension");
  });
});

describe("valid documents", () => {
  test("json, toml and yaml config bodies validate", async () => {
    for (const file of ["valid.decli.xml", "valid-json.decli.xml", "valid-toml.decli.xml"]) {
      const result = validateConfig(await loadConfig(join(fixtures, file)));
      expect(result.ok).toBe(true);
    }
  });

  test("scripts are collected with id and language", async () => {
    const application = await loadXmlApplication(join(fixtures, "valid.decli.xml"));

    expect(application.scripts).toHaveLength(1);
    expect(application.scripts[0]?.id).toBe("main");
    expect(application.scripts[0]?.lang).toBe("ts");
  });

  test("script handler runs and imports resolve from the XML directory", async () => {
    const result = await run(join(fixtures, "valid.decli.xml"), [
      "greet",
      "World",
      "--code",
      "3",
    ]);

    expect(result.code).toBe(3);
    expect(result.stderr).toBe("info: Hello World\n");
  });

  test("handler and validator references to a script resolve", async () => {
    const result = await run(join(fixtures, "valid.decli.xml"), ["greet", "World"]);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain("Hello World");
  });

  test("$include resolves relative to the XML file", async () => {
    const result = await run(join(fixtures, "include.decli.xml"), ["ping"]);

    expect(result.code).toBe(0);
  });
});

describe("equivalence with separate files", () => {
  const xmlPath = join(fixtures, "valid.decli.xml");
  const separatePath = join(fixtures, "separate", "cli.json");

  test("normalized specifications match after reference mapping", async () => {
    const xml = (await loadConfig(xmlPath)) as { commands: { greet: { handler: string } } };
    const separate = (await loadConfig(separatePath)) as {
      commands: { greet: { handler: string } };
    };

    expect(xml.commands.greet.handler).toBe("script:main#run");
    expect({ ...xml, commands: { ...xml.commands, greet: { ...xml.commands.greet, handler: separate.commands.greet.handler } } })
      .toEqual(separate);
  });

  test("help output matches", async () => {
    const xml = await run(xmlPath, ["--help"]);
    const separate = await run(separatePath, ["--help"]);

    expect(xml.code).toBe(separate.code);
    expect(xml.stdout).toBe(separate.stdout);
  });

  test("binding and exit codes match", async () => {
    const xml = await run(xmlPath, ["greet", "World", "--code", "3"]);
    const separate = await run(separatePath, ["greet", "World", "--code", "3"]);

    expect(xml.code).toBe(separate.code);
    expect(xml.stdout).toBe(separate.stdout);
    expect(xml.stderr).toBe(separate.stderr);

    const usage = await run(xmlPath, ["greet"]);
    expect(usage.code).toBe(2);
    expect(usage.stderr).toBe((await run(separatePath, ["greet"])).stderr);
  });
});

describe("document structure errors", () => {
  test("missing config", async () => {
    const result = await run(join(fixtures, "missing-config.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("exactly one <config>");
  });

  test("duplicate config", async () => {
    const result = await run(join(fixtures, "duplicate-config.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("exactly one <config>");
  });

  test("duplicate script id", async () => {
    const result = await run(join(fixtures, "duplicate-script.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('duplicate script id "main"');
  });

  test("unsupported config language lists supported languages", async () => {
    const result = await run(join(fixtures, "unsupported-config-lang.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("json, toml or yaml");
  });

  test("unsupported script language", async () => {
    const result = await run(join(fixtures, "unsupported-script-lang.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("ts or js");
  });

  test("body outside CDATA", async () => {
    const result = await run(join(fixtures, "not-cdata.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("CDATA");
  });

  test("empty CDATA body is a structure error", async () => {
    const result = await run(join(fixtures, "empty-body.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("must not be empty");
  });

  test("DOCTYPE is unsupported", async () => {
    const result = await run(join(fixtures, "doctype.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("xml_unsupported_construct");
  });
});

describe("complete documents only", () => {
  test("truncated CDATA is a parse error with a position", async () => {
    const result = await run(join(fixtures, "truncated.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unterminated CDATA");
    expect(result.stderr).toContain("line");
  });

  test("malformed XML reports the position", async () => {
    const result = await run(join(fixtures, "malformed.decli.xml"), []);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("xml_parse_error");
    expect(result.stderr).toContain("line");
  });

  test("a truncated document never imports or runs a script", async () => {
    await withTempDir("decli-xml-", async (dir) => {
      const marker = join(dir, "ran.txt");
      const path = join(dir, "truncated.decli.xml");

      await Bun.write(
        path,
        `<decli>
  <config lang="json"><![CDATA[{"specVersion":1,"name":"partial","commands":{"ping":{"description":"Ping","handler":"script:main#run"}}}]]></config>
  <script id="main" lang="ts"><![CDATA[
await Bun.write(${JSON.stringify(marker)}, "ran");
export function run() { return 0; }
`,
      );

      const result = await run(path, ["ping"]);

      expect(result.code).toBe(2);
      expect(await Bun.file(marker).exists()).toBe(false);
    });
  });
});

describe("script references", () => {
  test("unknown script id fails before any handler runs", async () => {
    const result = await run(join(fixtures, "unknown-script.decli.xml"), ["ping"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown script "missing"');
  });

  test("missing export fails before any handler runs", async () => {
    const result = await run(join(fixtures, "missing-export.decli.xml"), ["ping"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('export "run" not found in script "main"');
  });

  test("a script that does not compile is a specification error", async () => {
    const result = await run(join(fixtures, "broken-script.decli.xml"), ["ping"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("xml_script_error");
  });

  test("a path reference is rejected before the handler runs", async () => {
    const result = await run(join(fixtures, "path-handler.decli.xml"), ["ping"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      'invalid script reference "./support/path-handler.ts#run"',
    );
    expect(result.stderr).not.toContain("path handler ran");
  });

  test("a path reference is rejected in every handler slot", async () => {
    const ref = "./support/path-handler.ts#run";
    const command = { description: "Ping", handler: "script:main#run" };
    const configs = {
      "command validate": {
        specVersion: 1,
        name: "path-validate",
        commands: { ping: { ...command, validate: ref } },
      },
      "arg validate": {
        specVersion: 1,
        name: "path-arg",
        commands: {
          ping: {
            ...command,
            args: [{ name: "value", type: "string", description: "Value", validate: ref }],
          },
        },
      },
      "option validate": {
        specVersion: 1,
        name: "path-option",
        commands: {
          ping: {
            ...command,
            options: [
              { name: "count", long: "count", type: "int", description: "Count", validate: ref },
            ],
          },
        },
      },
      "hook handler": {
        specVersion: 1,
        name: "path-hook",
        commands: { ping: command },
        hooks: [{ event: "beforeRun", handler: ref }],
      },
      "storage validate": {
        specVersion: 1,
        name: "path-storage",
        commands: { ping: command },
        storages: { data: { type: "config", path: "data.json", validate: ref } },
      },
    };

    await withTempDir("decli-xml-", async (dir) => {
      for (const [slot, config] of Object.entries(configs)) {
        const path = join(dir, `${slot.replaceAll(" ", "-")}.decli.xml`);

        await Bun.write(
          path,
          `<decli>
  <config lang="json"><![CDATA[${JSON.stringify(config)}]]></config>
  <script id="main" lang="ts"><![CDATA[export function run(): number { return 0; }]]></script>
</decli>
`,
        );

        const result = await run(path, ["ping"]);

        expect(result.code).toBe(2);
        expect(result.stderr).toContain(`invalid script reference "${ref}"`);
      }
    });
  });
});

describe("limits", () => {
  test("a CDATA body over 1 MiB is rejected", async () => {
    await withTempDir("decli-xml-", async (dir) => {
      const path = join(dir, "big-body.decli.xml");
      const body = "a".repeat(MAX_XML_BODY_BYTES + 1);

      await Bun.write(
        path,
        `<decli>
  <config lang="json"><![CDATA[{"specVersion":1,"name":"big","commands":{"ping":{"description":"Ping","handler":"script:main#run"}}}]]></config>
  <script id="main" lang="ts"><![CDATA[${body}]]></script>
</decli>
`,
      );

      const result = await run(path, []);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain("xml_limit_exceeded");
      expect(result.stderr).toContain('id="main"');
    });
  });

  test("a document over 8 MiB is rejected", async () => {
    await withTempDir("decli-xml-", async (dir) => {
      const path = join(dir, "big-document.decli.xml");
      const padding = " ".repeat(MAX_XML_DOCUMENT_BYTES);

      await Bun.write(path, `<decli>${padding}</decli>`);

      const result = await run(path, []);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain("xml_limit_exceeded");
      expect(result.stderr).toContain("document");
    });
  });
});
