import type { JsonValue } from "../../../../src/config/schema";
import type { Context } from "../../../../src/runtime/types";

export function checkName(value: JsonValue, ctx: Context): string | undefined {
  return value === ctx.variables.forbiddenName
    ? "name must not be nobody"
    : undefined;
}

export function checkCount(value: JsonValue): string | undefined {
  if (typeof value !== "number") {
    return "count must be a number";
  }

  return value > 10 ? "count must be at most 10" : undefined;
}

export function checkTag(value: JsonValue): string | undefined {
  return Array.isArray(value) && value.includes("bad")
    ? "tag must not be bad"
    : undefined;
}

export function checkMode(value: JsonValue): string | undefined {
  return value === "unsafe" ? "mode must not be unsafe" : undefined;
}

export function explode(): void {
  throw new Error("validator exploded");
}

export function explodeCommand(): void {
  throw new Error("command validator exploded");
}
