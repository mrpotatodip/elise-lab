import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const projectOf = (file) => file.match(/^((?:apps|packages)\/[^/]+)\//)?.[1];

export const DOCS_ONLY = /^docs(\/|$)|\.md$/;

const CODE_FILES = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|astro|css|json|jsonc|toml|rs|sh|ps1|html)$/;
const WRITTEN_PATH = /(["'`])((?:\.?\/)?\.\.(?:\/[^"'`\n]*)?)\1/g;
const OMITTED_EXTENSIONS = ["", ".ts", ".tsx", ".d.ts", ".js", ".mjs", ".json"];
const CRATE_OR_PACKAGE = ["Cargo.toml", "package.json"];

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

export const readManifests = (projects) =>
  projects
    .filter((dir) => fs.existsSync(`${dir}/package.json`))
    .map((dir) => {
      const manifest = JSON.parse(fs.readFileSync(`${dir}/package.json`, "utf8"));
      return {
        dir,
        name: manifest.name,
        dependencies: DEPENDENCY_FIELDS.flatMap((field) =>
          Object.entries(manifest[field] ?? {})
            .filter(([, range]) => String(range).startsWith("workspace:"))
            .map(([name]) => name),
        ),
        reads: (manifest.externalReads ?? []).map((read) => path.posix.normalize(read).replace(/\/+$/, "")),
      };
    });

export const covers = (read, file) => file === read || file.startsWith(`${read}/`);

export const readersOf = (manifests, files) =>
  manifests.filter(({ reads }) => reads.some((read) => files.some((file) => covers(read, file)))).map(({ dir }) => dir);

const trackedPaths = () => {
  const listed = spawnSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const files = new Set(listed.stdout.split("\0").filter(Boolean));
  const folders = new Set();
  for (const file of files) {
    for (let dir = path.posix.dirname(file); dir !== "."; dir = path.posix.dirname(dir)) folders.add(dir);
  }
  return { files, folders };
};

const trackedTarget = (resolved, { files, folders }) => {
  const stems = [resolved, resolved.replace(/\.js$/, "")];
  const file = stems.flatMap((stem) => OMITTED_EXTENSIONS.map((ext) => stem + ext)).find((name) => files.has(name));
  return file ?? (folders.has(resolved) ? resolved : undefined);
};

const basesOf = (file, tracked) => {
  const own = path.posix.dirname(file);
  let dir = own;
  while (dir !== projectOf(file) && !CRATE_OR_PACKAGE.some((name) => tracked.files.has(`${dir}/${name}`)))
    dir = path.posix.dirname(dir);
  return [...new Set([own, dir])];
};

const FOLDERS_OF_PROJECTS = ["apps", "packages"];
const FROM_FIRST_WILDCARD = /\/[^/]*\*.*$/;
const WILDCARD_RIGHT_AFTER_CLIMBING = /^\/?(?:\.\.?\/)+[^/]*\*/;

const leavesProject = (target, own) => {
  const other = projectOf(`${target}/`);
  if (other) return other !== own;
  return FOLDERS_OF_PROJECTS.includes(target) || DOCS_ONLY.test(target);
};

const outsideReads = (file, tracked) => {
  const reads = new Map();
  for (const [, , written] of fs.readFileSync(file, "utf8").matchAll(WRITTEN_PATH)) {
    if (WILDCARD_RIGHT_AFTER_CLIMBING.test(written)) continue;
    const relative = written
      .replace(FROM_FIRST_WILDCARD, "")
      .replace(/[?#].*$/, "")
      .replace(/^\//, "");
    const target = basesOf(file, tracked)
      .map((base) => trackedTarget(path.posix.join(base, relative).replace(/\/$/, ""), tracked))
      .find(Boolean);
    if (target && leavesProject(target, projectOf(file))) reads.set(target, written);
  }
  return reads;
};

export const workspaceDependencies = (reader, manifests) => {
  const found = new Set();
  const queue = [reader];
  for (const { dependencies } of queue) {
    for (const manifest of manifests) {
      if (!dependencies.includes(manifest.name) || found.has(manifest.dir)) continue;
      found.add(manifest.dir);
      queue.push(manifest);
    }
  }
  return found;
};

const missingReads = (manifests) =>
  manifests.flatMap(({ dir, reads }) =>
    reads
      .filter((read) => !fs.existsSync(read))
      .map((read) => `reads: ${dir}/package.json lists "${read}" in externalReads, which does not exist`),
  );

const undeclaredReads = (manifests) => {
  const tracked = trackedPaths();
  const problems = [];
  for (const file of tracked.files) {
    const reader = manifests.find(({ dir }) => dir === projectOf(file));
    if (!reader || !CODE_FILES.test(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const dependencies = workspaceDependencies(reader, manifests);
    for (const [target, written] of outsideReads(file, tracked)) {
      if (dependencies.has(projectOf(`${target}/`))) continue;
      if (reader.reads.some((read) => covers(read, target))) continue;
      problems.push(
        `reads: ${file} reads "${written}" (${target}), which externalReads in ${reader.dir}/package.json does not list`,
      );
    }
  }
  return problems;
};

export const findReadProblems = (manifests) => [...missingReads(manifests), ...undeclaredReads(manifests)];
