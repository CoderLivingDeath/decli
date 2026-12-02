import type { JsonValue } from "../../../src";
import type { Context } from "../../../src/runtime/types";

export function requiredText(value: JsonValue, ctx: Context): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return "must not be empty";
  }

  const max =
    typeof ctx.variables.nameMaxLength === "number"
      ? ctx.variables.nameMaxLength
      : 60;

  return value.length > max ? `must be at most ${max} characters` : undefined;
}

export function positiveId(value: JsonValue): string | undefined {
  return typeof value === "number" && value > 0
    ? undefined
    : "id must be a positive integer";
}

export function tagValue(value: JsonValue): string | undefined {
  return typeof value === "string" && /\s/.test(value)
    ? "tag must not contain spaces"
    : undefined;
}
