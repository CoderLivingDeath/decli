import { describe, expect, test } from "bun:test";
import type { CliConfig } from "@decli/core";
import { describeApp } from "../../packages/sdk/src/index";
import { fieldControl } from "../../packages/ui-forms/src/index";
import { renderCommandForm } from "../../packages/ui-forms/src/render";

const config: CliConfig = {
  specVersion: 1,
  name: "forms",
  commands: {
    run: {
      description: "Run the project",
      handler: "./handlers.ts#run",
      args: [
        { name: "project", type: "string", description: "Project", required: true },
        { name: "target", type: "path", description: "Target", default: "dist" },
        { name: "quiet", type: "boolean", description: "Quiet" },
      ],
      options: [
        {
          name: "mode",
          short: "m",
          long: "mode",
          type: "string",
          description: "Mode",
          choices: ["fast", "slow"],
          required: true,
        },
        {
          name: "count",
          long: "count",
          type: "int",
          description: "Count",
          default: 3,
        },
        {
          name: "payload",
          long: "payload",
          type: "json",
          description: "Payload",
          default: { a: 1 },
        },
        {
          name: "token",
          long: "token",
          type: "string",
          description: "Token",
          secret: true,
          env: "TOKEN",
        },
        {
          name: "verbose",
          long: "verbose",
          type: "boolean",
          description: "Verbose",
          default: true,
        },
      ],
    },
    upload: {
      description: "Upload files",
      handler: "./handlers.ts#run",
      args: [
        {
          name: "files",
          type: "string",
          description: "Files",
          variadic: true,
          default: ["a.txt", "b.txt"],
        },
      ],
      options: [
        {
          name: "tag",
          short: "t",
          long: "tag",
          type: "string",
          description: "Tag",
          repeatable: true,
          default: ["x", "y"],
        },
      ],
    },
    old: {
      description: "Old command",
      handler: "./handlers.ts#run",
      deprecated: "use run",
    },
  },
};

const app = describeApp(config);
const command = (name: string) => app.commands.find((item) => item.name === name)!;

describe("field mapping", () => {
  test("maps value types to controls", () => {
    expect(fieldControl({ type: "string" })).toBe("text");
    expect(fieldControl({ type: "path" })).toBe("text");
    expect(fieldControl({ type: "int" })).toBe("number");
    expect(fieldControl({ type: "float" })).toBe("number");
    expect(fieldControl({ type: "boolean" })).toBe("checkbox");
    expect(fieldControl({ type: "json" })).toBe("textarea");
    expect(fieldControl({ type: "string", choices: ["a", "b"] })).toBe("select");
    expect(fieldControl({ type: "date" as never })).toBeUndefined();
  });

  test("renders exactly the declared fields with their descriptions", () => {
    const html = renderCommandForm(command("run"));

    expect((html.match(/data-field=/g) ?? []).length).toBe(8);
    expect(html).toContain("Run the project");
    expect(html).toContain("Project");
    expect(html).toContain("Payload");
    expect(html).toContain('data-control="text"');
    expect(html).toContain('data-control="number"');
    expect(html).toContain('data-control="checkbox"');
    expect(html).toContain('data-control="select"');
    expect(html).toContain('data-control="textarea"');
  });

  test("prefills defaults and marks required fields", () => {
    const html = renderCommandForm(command("run"));

    expect(html).toContain('value="dist"');
    expect(html).toContain('value="3"');
    expect(html).toContain('name="option:verbose" checked=""');
    expect(html).toContain("&quot;a&quot;:1");
    expect(html).toContain("decli-required");
    expect(html).toContain("required=\"\"");
    expect(html).toContain('type="password"');
    expect(html).toContain("Env: TOKEN");
  });

  test("offers only declared choices in a selection", () => {
    const html = renderCommandForm(command("run"));

    expect(html).toContain('value="fast"');
    expect(html).toContain('value="slow"');
    expect(html).not.toContain("medium");
  });

  test("renders multiple values for variadic and repeatable fields", () => {
    const html = renderCommandForm(command("upload"));

    expect(html).toContain('value="a.txt"');
    expect(html).toContain('value="b.txt"');
    expect(html).toContain('value="x"');
    expect(html).toContain('value="y"');
    expect(html).toContain('aria-label="Add files"');
    expect(html).toContain('aria-label="Remove files"');
    expect(html).toContain('aria-label="Add tag"');
    expect((html.match(/aria-label="Remove tag"/g) ?? []).length).toBe(2);
  });

  test("marks deprecated commands without disabling them", () => {
    const html = renderCommandForm(command("old"));

    expect(html).toContain("Deprecated: use run");
    expect(html).toContain("<form");
    expect(html).toContain('type="submit"');
  });

  test("shows an unavailable command with the CLI invocation and no form", () => {
    const broken = {
      specVersion: 1,
      name: "demo",
      commands: {
        weird: {
          description: "Unsupported field",
          handler: "./handlers.ts#run",
          options: [
            {
              name: "when",
              short: "w",
              long: "when",
              type: "date",
              description: "When",
            },
          ],
        },
      },
    } as unknown as CliConfig;
    const unsupported = describeApp(broken).commands[0]!;
    const html = renderCommandForm(unsupported);

    expect(html).toContain('data-runnable="false"');
    expect(html).toContain("date");
    expect(html).toContain("decli run demo weird");
    expect(html).not.toContain("<form");
    expect(html).not.toContain('type="submit"');
  });
});
