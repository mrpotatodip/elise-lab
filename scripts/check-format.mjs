import { spawnSync } from "node:child_process";
import { LINE_WIDTH, TAIL_LINES } from "./check-output.mjs";

const FORMATTED_FILES = /\.(ts|tsx|js|mjs|css)$/;
const EVERY_FORMATTED_FILE = "**/*.{ts,tsx,js,mjs,css}";

export const listUnformatted = (targets = [EVERY_FORMATTED_FILE]) => {
  const format = spawnSync("pnpm", ["exec", "oxfmt", "--list-different", ...targets], { encoding: "utf8" });
  if (format.error) return { files: [], status: 1, error: `format: could not run oxfmt: ${format.error.message}` };
  const { status, stdout, stderr } = format;
  return { files: stdout.split("\n").filter(Boolean), status, stdout, stderr };
};

// `changedFiles` undefined: the whole tree. A changed file on the ignore list is no failure:
// oxfmt exits 2 with "Expected at least one target file" when every path it was given is ignored.
export const findFormatProblems = (changedFiles) => {
  const targets = changedFiles?.filter((f) => FORMATTED_FILES.test(f));
  if (targets?.length === 0) return [];
  const { files, status, stdout, stderr, error } = listUnformatted(targets);
  if (error) return [error];
  if (files.length > 0) {
    const shown = files.slice(0, TAIL_LINES).map((l) => `  ${l.slice(0, LINE_WIDTH)}`);
    const more = files.length > TAIL_LINES ? [`  ...and ${files.length - TAIL_LINES} more`] : [];
    return [`format: ${files.length} file(s) not formatted; run \`pnpm format\`\n${[...shown, ...more].join("\n")}`];
  }
  const onlyIgnored = status === 2 && /Expected at least one target file/.test(stderr + stdout);
  if (status === 0 || onlyIgnored) return [];
  return [`format: oxfmt failed\n${(stderr || stdout).split("\n").filter(Boolean).slice(-TAIL_LINES).join("\n")}`];
};
