#!/usr/bin/env bun
import { buildCli, runProgram } from "@decli/core";
import { dispatchPlatform, isPlatformInvocation } from "../platform/dispatch";

const argv = process.argv.slice(2);
const first = argv[0];

if (isPlatformInvocation(first)) {
  process.exitCode = await dispatchPlatform(first, argv.slice(1));
} else if (first === "build") {
  process.exitCode = await buildCli(argv.slice(1));
} else {
  process.exitCode = await runProgram(argv);
}
