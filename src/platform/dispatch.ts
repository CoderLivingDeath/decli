import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  isPlatformVerb,
  runPlatformCommand,
  type PlatformOptions,
} from "./commands";

export function isPlatformInvocation(
  token: string | undefined,
  cwd: string = process.cwd(),
): token is string {
  return token !== undefined && isPlatformVerb(token) && !existsSync(resolve(cwd, token));
}

export function dispatchPlatform(
  verb: string,
  argv: readonly string[],
  options: PlatformOptions = {},
): Promise<number> {
  return runPlatformCommand(verb, argv, options);
}
