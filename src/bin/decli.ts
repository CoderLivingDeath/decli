#!/usr/bin/env bun
import { buildCli } from "../build/cli";
import { runProgram } from "../runtime/run";

const argv = process.argv.slice(2);

process.exitCode =
  argv[0] === "build"
    ? await buildCli(argv.slice(1))
    : await runProgram(argv);
