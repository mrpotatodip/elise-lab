#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const inputsAt = args.indexOf("--inputs");
const inputsFile = inputsAt === -1 ? null : args.splice(inputsAt, 2)[1];
if (args.length !== 2 || (inputsAt !== -1 && !inputsFile)) {
  console.error("usage: cli-compare.mjs <old-elise> <new-elise> [--inputs FILE]");
  process.exit(2);
}
const [oldBinary, newBinary] = args;

const home = mkdtempSync(join(tmpdir(), "elise-compare-"));
const env = { ...process.env, ELISE_RUNNER_HOME: home, ELISE_ENGINE_URL: "http://127.0.0.1:9" };
delete env.ELISE_PARSE_ONLY;

function run(binary, words) {
  const result = spawnSync(binary, words, { env, encoding: "utf8", input: "", timeout: 30000 });
  return { code: result.status ?? `signal ${result.signal}`, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const table = run(newBinary, ["commands", "--json"]);
if (table.code !== 0) {
  console.error(`${newBinary} commands --json failed (${table.code}): ${table.stderr}`);
  process.exit(2);
}
const { commands, topics } = JSON.parse(table.stdout);

const invocations = [
  ["--help"],
  ["-h"],
  ["help"],
  ["commands"],
  ["commands", "--json"],
  ["commands", "--markdown"],
  ["completions", "zsh"],
  ["completions", "bash"],
  ["completions", "fish"],
];
for (const { name } of commands) {
  invocations.push(["help", name], [name, "--help"], [name, "-h"]);
}
for (const { name } of topics) invocations.push(["help", name]);

let same = 0;
let differing = 0;
for (const words of invocations) {
  const before = run(oldBinary, words);
  const after = run(newBinary, words);
  const parts = ["code", "stdout", "stderr"].filter((part) => before[part] !== after[part]);
  if (parts.length === 0) {
    same += 1;
  } else {
    differing += 1;
    console.log(`differs (${parts.join(", ")}): elise ${words.join(" ")}`);
  }
}

if (inputsFile) {
  const lines = readFileSync(inputsFile, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    const words = line.split(" ").filter(Boolean);
    const side = (binary) => {
      const result = run(binary, words);
      const first = `${result.stdout}${result.stderr}`.split("\n").find((text) => text.trim()) ?? "";
      return `exit ${result.code}: ${first}`;
    };
    console.log(`input: elise ${words.join(" ")}\n  old ${side(oldBinary)}\n  new ${side(newBinary)}`);
  }
}

rmSync(home, { recursive: true, force: true });
console.log(`same: ${same} differing: ${differing}`);
process.exit(differing > 0 ? 1 : 0);
