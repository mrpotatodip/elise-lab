#!/usr/bin/env node
const { PICK, PROJECTS, SCRIPTS, UBUNTU, WINDOWS, RUNNER } = process.env;

const ubuntuNotNeeded = UBUNTU === "skipped" && PICK === "success" && PROJECTS === "[]";
const problems = [
  PICK !== "success" && `picking projects: ${PICK}`,
  SCRIPTS !== "success" && `scripts: ${SCRIPTS}`,
  UBUNTU !== "success" && !ubuntuNotNeeded && `ubuntu: ${UBUNTU}`,
  WINDOWS !== "success" &&
    WINDOWS !== "skipped" &&
    `runner-windows: ${WINDOWS} (Runner picked: ${RUNNER || "unknown"})`,
].filter(Boolean);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("check ok");
