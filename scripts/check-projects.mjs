import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { DOCS_ONLY, projectOf, readManifests, readersOf } from "./check-reads.mjs";

export const folders = (root) =>
  fs.existsSync(root)
    ? fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => `${root}/${e.name}`)
    : [];

const withDependents = (changed, manifests, allProjects) => {
  const names = new Map(manifests.map(({ name, dir }) => [name, dir]));
  const selected = new Set(changed);
  let grew = true;
  while (grew) {
    grew = false;
    for (const { dir, dependencies } of manifests) {
      if (selected.has(dir)) continue;
      if (dependencies.some((name) => selected.has(names.get(name)))) {
        selected.add(dir);
        grew = true;
      }
    }
  }
  return allProjects.filter((dir) => selected.has(dir));
};

const selectFromBase = (files, allProjects) => {
  if (files.some((f) => !projectOf(f) && !DOCS_ONLY.test(f))) return allProjects;
  const manifests = readManifests(allProjects);
  const changed = [...files.map(projectOf).filter(Boolean), ...readersOf(manifests, files)];
  return withDependents(changed, manifests, allProjects);
};

const changedSince = (base, extra = []) => {
  if (!base || base.startsWith("--")) return undefined;
  const diff = spawnSync("git", ["diff", "--name-only", ...extra, `${base}...HEAD`], { encoding: "utf8" });
  return diff.status === 0 ? diff.stdout.split("\n").filter(Boolean) : undefined;
};

const staged = (extra = []) =>
  spawnSync("git", ["diff", "--cached", "--name-only", ...extra], { encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean);

const STILL_PRESENT = ["--diff-filter=ACMR"];

export const selectProjects = (args) => {
  const baseFlag = args.indexOf("--base");
  const base = baseFlag === -1 ? undefined : args[baseFlag + 1];
  const baseFiles = baseFlag === -1 ? undefined : changedSince(base);
  const all = args.includes("--all") || (baseFlag !== -1 && baseFiles === undefined);
  const allProjects = [...folders("apps"), ...folders("packages")];

  if (all) return { allProjects, projects: allProjects, changedFiles: undefined };
  if (baseFiles) {
    return {
      allProjects,
      projects: selectFromBase(baseFiles, allProjects),
      changedFiles: changedSince(base, STILL_PRESENT),
    };
  }
  return {
    allProjects,
    projects: [...new Set(staged().map(projectOf).filter(Boolean))],
    changedFiles: staged(STILL_PRESENT),
  };
};
