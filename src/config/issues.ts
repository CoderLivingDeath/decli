import type { ZodError } from "zod";

export interface ValidationIssue {
  path: string;
  message: string;
}

export function formatIssuePath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === "number") {
      return `${acc}[${segment}]`;
    }

    const key = String(segment);
    return acc === "" ? key : `${acc}.${key}`;
  }, "");
}

export function toIssues(error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: formatIssuePath(issue.path),
    message: issue.message,
  }));
}
