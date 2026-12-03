#!/usr/bin/env node
const { PICK, UBUNTU, WINDOWS, RUNNER } = process.env;

const windowsNotNeeded = WINDOWS === "skipped" && PICK === "success" && RUNNER === "false";
const problems = [
  PICK !== "success" && `picking projects: ${PICK}`,
  UBUNTU !== "success" && `ubuntu: ${UBUNTU}`,
  WINDOWS !== "success" && !windowsNotNeeded && `runner-windows: ${WINDOWS} (Runner picked: ${RUNNER || "unknown"})`,
].filter(Boolean);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("check ok");
