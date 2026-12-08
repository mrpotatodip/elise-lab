// pnpm oracles:gaps <src/a.ts,src/b.ts> [oracle-gaps flags]
// Runs @tanstack/oracles' oracle-gaps on this package with seed 1. It prints its
// own pid first (stop this run, and only this run, with `kill <pid>`), then the
// baseline, blocked and done lines as they come, and the gap count before the
// done line. A whole module takes 10 to 25 minutes, longer than a foreground
// Bash call may run: start it with run_in_background. The full log goes to the
// --out folder oracle-gaps picks (or the one you pass), named in the done line.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const [sources, ...rest] = process.argv.slice(2);
if (!sources || sources.startsWith("--")) {
  process.stderr.write("usage: pnpm oracles:gaps <src/a.ts,src/b.ts> [oracle-gaps flags]\n");
  process.exit(2);
}

const pkg = fileURLToPath(new URL("..", import.meta.url));
const flags = rest.includes("--seed") ? rest : ["--seed", "1", ...rest];
const child = spawn("pnpm", ["exec", "oracle-gaps", "--package", pkg, "--source", sources, ...flags], {
  stdio: ["ignore", "pipe", "pipe"],
});
process.stdout.write(`oracle-gaps: wrapper pid ${process.pid}, stop with: kill ${process.pid}\n`);

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));

// The CLI repeats its lines on stdout and stderr: keep each once.
const seen = new Set();
let gaps = 0;
const onLine = (line) => {
  if (!line.startsWith("oracle-gaps: ") || seen.has(line)) return;
  seen.add(line);
  if (line.startsWith("oracle-gaps: gap")) gaps += 1;
  else if (line.startsWith("oracle-gaps: done")) process.stdout.write(`oracle-gaps: ${gaps} gap lines\n${line}\n`);
  else if (line.startsWith("oracle-gaps: blocked")) process.stdout.write(`${line}\n`);
  else if (line.startsWith("oracle-gaps: baseline") && !line.startsWith("oracle-gaps: baseline pass"))
    process.stdout.write(`${line}\n`);
};
createInterface({ input: child.stdout }).on("line", onLine);
createInterface({ input: child.stderr }).on("line", onLine);
child.on("close", (code) => process.exit(code ?? 1));
