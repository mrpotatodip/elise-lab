// pnpm oracles:gaps <src/a.ts,src/b.ts> [oracle-gaps flags]
// Runs @tanstack/oracles' oracle-gaps on this package with seed 1 and prints
// the baseline line, the gap count and the done line. The full log goes to
// the --out folder oracle-gaps picks (or the one you pass).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [sources, ...rest] = process.argv.slice(2);
if (!sources || sources.startsWith("--")) {
  process.stderr.write("usage: pnpm oracles:gaps <src/a.ts,src/b.ts> [oracle-gaps flags]\n");
  process.exit(2);
}

const pkg = fileURLToPath(new URL("..", import.meta.url));
const flags = rest.includes("--seed") ? rest : ["--seed", "1", ...rest];
const run = spawnSync("pnpm", ["exec", "oracle-gaps", "--package", pkg, "--source", sources, ...flags], {
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});

// The CLI repeats its lines on stdout and stderr: keep each once.
const lines = [
  ...new Set(`${run.stdout ?? ""}\n${run.stderr ?? ""}`.split("\n").filter((line) => line.startsWith("oracle-gaps: "))),
];
const kind = (name) => lines.filter((line) => line.startsWith(`oracle-gaps: ${name}`));

for (const line of kind("baseline")) {
  if (!line.startsWith("oracle-gaps: baseline pass")) process.stdout.write(`${line}\n`);
}
process.stdout.write(`oracle-gaps: ${kind("gap").length} gap lines\n`);
for (const line of kind("blocked")) process.stdout.write(`${line}\n`);
for (const line of kind("done")) process.stdout.write(`${line}\n`);
process.exit(run.status ?? 1);
