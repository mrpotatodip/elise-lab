#!/usr/bin/env node
const { PICK, PROJECTS, SCRIPTS, UBUNTU, WINDOWS, RUNNER } = process.env;

const windowsNotNeeded = WINDOWS === "skipped" && PICK === "success" && RUNNER === "false";
const ubuntuNotNeeded = UBUNTU === "skipped" && PICK === "success" && PROJECTS === "[]";
const problems = [
  PICK !== "success" && `picking projects: ${PICK}`,
  SCRIPTS !== "success" && `scripts: ${SCRIPTS}`,
  UBUNTU !== "success" && !ubuntuNotNeeded && `ubuntu: ${UBUNTU}`,
  WINDOWS !== "success" && !windowsNotNeeded && `runner-windows: ${WINDOWS} (Runner picked: ${RUNNER || "unknown"})`,
].filter(Boolean);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("check ok");
