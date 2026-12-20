#!/usr/bin/env node
// A rule in the coding standards that names code must name code that exists:
//   - a backticked file name or path (`src/lib/log.ts`, `engine-failure.ts`) must match
//     a git-tracked file, by its whole path or by its last parts;
//   - a backticked call (`engineAuth()`) must appear in tracked source code.
// Reads CODING_STANDARDS.md and docs/standards/*.md, outside fenced code blocks.
// A name that is only an example of a pattern goes in EXAMPLES; a library's own
// function that our code never calls goes in LIBRARY_CALLS.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Rules for code that does not exist yet (the file says so at the top).
const SKIPPED_DOCS = new Set(["docs/standards/agents-development.md"]);

const EXAMPLES = new Set([
  "back-link.tsx",
  "constants/stream.ts",
  "handlers.ts",
  "image-types.ts",
  "item-svc.ts",
  "pagination-schema.ts",
  "projects-item.tsx",
  "resolve-image-url.ts",
  "run-export.ts",
  "schema.ts",
]);

const LIBRARY_CALLS = new Set(["getResponse"]);

const FILE_NAME = /^[\w.-][\w./-]*\.(ts|tsx|mts|mjs|js|json|jsonc|md|rs|css|astro|http|toml|yml|yaml)$/;
const CALL = /^([A-Za-z_$][\w$]*)\(\)$/;
const SOURCE = /^(apps|packages|scripts|tools)\/.*\.(ts|tsx|mts|mjs|js|rs)$/;

const trackedFiles = () =>
  spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })
    .stdout.split("\0")
    .filter(Boolean);

export const codeSpans = (markdown) =>
  [...markdown.replace(/^```[\s\S]*?^```/gm, "").matchAll(/`([^`\n]+)`/g)].map(([, span]) => span);

export function findStandardsProblems(
  files = trackedFiles(),
  read = (file) => (fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), "utf8") : ""),
) {
  const docs = files.filter(
    (file) => (file === "CODING_STANDARDS.md" || /^docs\/standards\/[^/]+\.md$/.test(file)) && !SKIPPED_DOCS.has(file),
  );
  const fileExists = (name) => files.some((file) => file === name || file.endsWith(`/${name}`));
  let source;
  const inSource = (name) => {
    source ??= files
      .filter((file) => SOURCE.test(file))
      .map(read)
      .join("\n");
    return new RegExp(`\\b${name.replaceAll("$", "\\$")}\\b`).test(source);
  };
  const problems = [];
  for (const doc of docs) {
    const seen = new Set();
    for (const span of codeSpans(read(doc))) {
      if (seen.has(span)) continue;
      seen.add(span);
      const call = CALL.exec(span)?.[1];
      if (FILE_NAME.test(span) && !EXAMPLES.has(span) && !fileExists(span))
        problems.push(
          `${doc}: \`${span}\` names no file in the repo. Fix the rule, or add the name to EXAMPLES in scripts/check-standards.mjs if it is only an example.`,
        );
      else if (call && !LIBRARY_CALLS.has(call) && !inSource(call))
        problems.push(
          `${doc}: \`${span}\` is called nowhere in the source. Fix the rule, or add the name to LIBRARY_CALLS in scripts/check-standards.mjs if it is a library's own function.`,
        );
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = findStandardsProblems();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("standards: ok");
}
