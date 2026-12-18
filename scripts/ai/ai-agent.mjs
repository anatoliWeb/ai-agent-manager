#!/usr/bin/env node
import { runCli } from "./lib/cli/index.mjs";

process.exitCode = await runCli(process.argv.slice(2));
