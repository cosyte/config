#!/usr/bin/env node
// cosyte-api-surface: the export-surface record of the package in the working directory, and the
// check that a fresh build still matches it. It forwards every argument to the check and exits with
// the check's own code; `--help` prints what it does and exits 0, or 2 under CI.

import { runApiSurface } from "../api-surface.js";
import { answerHelp } from "./help.js";

const HELP = `cosyte-api-surface: check the package's built declarations against its export-surface record.

  cosyte-api-surface [--entry <name>] [--declarations <path>] [--inventory <path>] [--write]
  cosyte-api-surface --all [--write]

The entry points are the keys of "exports" in package.json that name declarations: "." is index,
recorded in release/public-api.json, and "./<name>" is <name>, recorded in
release/public-api-<name>.json. --entry picks one (index by default) and --all runs every one.
--declarations reads another build (default: the entry's "types" path), --inventory another record.
--write regenerates the record instead of comparing it; a check never rewrites it. The record is
printed by the package's own typescript, so the package installs it.

Exit 0 the surface matches (or was written), 1 it drifted (each difference is named), 2 the check
could not run: bad arguments, no typescript, a required peer dependency not installed, or
declarations or a record absent, empty or unreadable.
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.exitCode = answerHelp("cosyte-api-surface", HELP);
} else {
  process.exitCode = runApiSurface({ argv: args });
}
