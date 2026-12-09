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

class Stop extends Error {}

function sandboxEnv(home) {
  const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ELISE_")));
  return {
    ...kept,
    HOME: home,
    XDG_CONFIG_HOME: home,
    CLAUDE_CONFIG_DIR: home,
    ELISE_RUNNER_HOME: home,
    ELISE_ENGINE_URL: "http://127.0.0.1:9",
  };
}

function runner(env) {
  return (binary, words) => {
    const result = spawnSync(binary, words, { env, encoding: "utf8", input: "", timeout: 30000 });
    return { code: result.status ?? `signal ${result.signal}`, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
}

function inputWords(line) {
  return line.startsWith("[") ? JSON.parse(line) : line.split(" ").filter(Boolean);
}

function requireDebugBuilds(home) {
  const probe = runner({ ...sandboxEnv(home), ELISE_PARSE_ONLY: "1" });
  for (const binary of [oldBinary, newBinary]) {
    const result = probe(binary, ["--version"]);
    if (result.code !== 0 || result.stdout.trim() !== '{"parsed":"Version"}') {
      throw new Stop(
        `${binary} is not a debug build (it ignored ELISE_PARSE_ONLY). Build it with \`cargo build -p elise-runner-cli\`: a release build would use the real keychain and the production API.`,
      );
    }
  }
}

function commandsOf(run, binary) {
  const table = run(binary, ["commands", "--json"]);
  if (table.code !== 0) throw new Stop(`${binary} commands --json failed (${table.code}): ${table.stderr}`);
  return JSON.parse(table.stdout);
}

function compare(home) {
  const run = runner(sandboxEnv(home));
  const tables = [commandsOf(run, oldBinary), commandsOf(run, newBinary)];
  const names = (key) => [...new Set(tables.flatMap((table) => table[key].map(({ name }) => name)))];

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
  for (const name of names("commands")) invocations.push(["help", name], [name, "--help"], [name, "-h"]);
  for (const name of names("topics")) invocations.push(["help", name]);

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
    const lines = readFileSync(inputsFile, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    for (const line of lines) {
      const words = inputWords(line);
      const side = (binary) => {
        const result = run(binary, words);
        const first = `${result.stdout}${result.stderr}`.split("\n").find((text) => text.trim()) ?? "";
        return `exit ${result.code}: ${first}`;
      };
      console.log(`input: elise ${words.join(" ")}\n  old ${side(oldBinary)}\n  new ${side(newBinary)}`);
    }
  }

  console.log(`same: ${same} differing: ${differing}`);
  return differing > 0 ? 1 : 0;
}

const home = mkdtempSync(join(tmpdir(), "elise-compare-"));
let exitCode;
try {
  requireDebugBuilds(home);
  exitCode = compare(home);
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(error.message);
  exitCode = 2;
} finally {
  rmSync(home, { recursive: true, force: true });
}
process.exit(exitCode);
