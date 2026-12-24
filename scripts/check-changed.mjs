#!/usr/bin/env node
// Quiet check runner. Runs each project's `check` script for every app or
// package with staged changes (`--all`: every one). Silent output on success
// except one line; on failure, the tail of each failing project, lines cut.
import { selectProjects } from "./check-projects.mjs";
import { findRepoProblems } from "./check-rules.mjs";
import { runProjects } from "./check-run.mjs";

const selection = selectProjects(process.argv.slice(2));
const problems = findRepoProblems(selection);
const { ran, unchanged, timings, failures } = await runProjects(selection.projects);
if (process.env.CI) console.log(timings.join("\n"));
const everyFailure = [...problems, ...failures];
if (everyFailure.length) {
  console.error(everyFailure.join("\n\n"));
  process.exit(1);
}
console.log(`check ok (${ran} projects${unchanged ? `, ${unchanged} unchanged since their last pass` : ""})`);
