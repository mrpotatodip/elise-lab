#!/usr/bin/env node
// Lists the files oxfmt would change, counted per project. Writes nothing; exits 1 when any file differs.
import { listUnformatted } from "./check-format.mjs";

const { files, status, stdout, stderr, error } = listUnformatted();
if (error) {
  console.error(error);
  process.exit(1);
}
if (files.length === 0 && status === 0) {
  console.log("format: every file is formatted");
  process.exit(0);
}
if (files.length === 0) {
  console.error(stderr || stdout);
  process.exit(status ?? 1);
}

const projectOf = (file) => {
  const [top, name] = file.split("/");
  return top === "apps" || top === "packages" ? `${top}/${name}` : top;
};
const counts = new Map();
for (const file of files) counts.set(projectOf(file), (counts.get(projectOf(file)) ?? 0) + 1);
for (const [project, count] of [...counts].sort()) console.log(`${String(count).padStart(5)}  ${project}`);
console.log(`${String(files.length).padStart(5)}  would change (run \`pnpm format\` to rewrite)`);
process.exit(1);
