#!/usr/bin/env node
// node scripts/env-has.mjs <file from repo root> KEY [KEY...]
// Says which keys a `.dev.vars` or `.env` file sets to a non-empty value. Prints key names only, never values.
import fs from "node:fs";

const [file, ...keys] = process.argv.slice(2);
if (!file || keys.length === 0) {
  console.error("usage: node scripts/env-has.mjs apps/elise-engine-api/.dev.vars KEY [KEY...]");
  process.exit(2);
}
if (!fs.existsSync(file)) {
  console.log(`${file}: missing`);
  process.exit(1);
}
const lines = fs.readFileSync(file, "utf8").split("\n");
let missing = 0;
for (const key of keys) {
  const set = lines.some((line) => line.startsWith(`${key}=`) && line.length > key.length + 1);
  if (!set) missing += 1;
  console.log(`${key}: ${set ? "set" : "missing"}`);
}
process.exit(missing ? 1 : 0);
