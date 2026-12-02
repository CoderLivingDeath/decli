#!/usr/bin/env bun
import { runProgram } from "../runtime/run";

process.exitCode = await runProgram(process.argv.slice(2));
