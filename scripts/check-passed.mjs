// Remembers, on this machine, which project passed its check on which files, so the commit
// hook does not repeat a check that just passed. CI keeps its own cache (check.yml).
// CHECK_NO_CACHE=1 runs everything.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { checkInputs } from "./check-inputs.mjs";

const git = (args, input) => {
  const run = spawnSync("git", args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : undefined;
};

const RUST_TOOLS = [
  ["rustc", "-vV"],
  ["cargo", "clippy", "--version"],
  ["cargo", "fmt", "--version"],
];

// `rust-toolchain.toml` names a channel, not a version, so the tools are asked in the project.
const rustToolchain = (project) => {
  if (!fs.existsSync(`${project}/Cargo.toml`)) return "";
  const ask = ([tool, ...args]) => spawnSync(tool, args, { cwd: project, encoding: "utf8" });
  const answers = RUST_TOOLS.map(ask);
  if (answers.some((run) => run.status !== 0)) return undefined;
  const nextest = ask(["cargo", "nextest", "--version"]);
  return [...answers, nextest].map((run) => (run.status === 0 ? run.stdout : "missing")).join("\0");
};

// A hash of the working tree's inputs, tracked and new files alike. Undefined: do not cache.
const workingKey = (project) => {
  const inputs = checkInputs(project);
  const listed = inputs && git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...inputs]);
  const toolchain = listed && rustToolchain(project);
  if (toolchain === undefined || !listed) return undefined;
  const hash = createHash("sha256").update(`${project}\0${process.version}\0${toolchain}\0`);
  const files = [];
  for (const file of new Set(listed.split("\0").filter(Boolean))) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) hash.update(`${file}\0${fs.readlinkSync(file)}\0`);
    else if (stat?.isFile()) files.push({ file, mode: stat.mode & 0o111 });
    else hash.update(`${file}\0gone\0`);
  }
  const blobs = git(["hash-object", "--stdin-paths"], files.map(({ file }) => `${file}\n`).join(""));
  if (blobs === undefined) return undefined;
  const ids = blobs.split("\n");
  files.forEach(({ file, mode }, i) => hash.update(`${file}\0${mode}\0${ids[i]}\0`));
  // What is installed, not only what the lockfile asks for.
  const installed = "node_modules/.pnpm/lock.yaml";
  if (fs.existsSync(installed)) hash.update(fs.readFileSync(installed));
  return hash.digest("hex");
};

// `seen()` says whether these files passed before. `record()` remembers a pass, unless the
// files changed while the check ran.
export const passCache = (project) => {
  const nothing = { seen: () => false, record: () => {} };
  if (process.env.CI || process.env.CHECK_NO_CACHE) return nothing;
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
  const before = common && workingKey(project);
  if (!before) return nothing;
  const folder = path.join(common, "elise-check-ok");
  return {
    seen: () => fs.existsSync(path.join(folder, before)),
    record: () => {
      if (workingKey(project) !== before) return;
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, before), "");
    },
  };
};
