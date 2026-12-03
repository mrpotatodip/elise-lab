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

// A moved file is listed under both names, so the project it left is checked too.
const NAMES = ["diff", "--name-only", "--no-renames"];

const changedSince = (base, extra = []) => {
  if (!base || base.startsWith("--")) return undefined;
  const diff = spawnSync("git", [...NAMES, ...extra, `${base}...HEAD`], { encoding: "utf8" });
  return diff.status === 0 ? diff.stdout.split("\n").filter(Boolean) : undefined;
};

const staged = (extra = []) =>
  spawnSync("git", [...NAMES, "--cached", ...extra], { encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean);

const STILL_PRESENT = ["--diff-filter=ACMR"];

const flagValue = (args, name) => {
  const flag = args.indexOf(name);
  return flag === -1 ? undefined : (args[flag + 1] ?? "");
};

const pickedProjects = (value, allProjects) => {
  const picked = JSON.parse(value);
  if (!Array.isArray(picked) || !picked.every((dir) => allProjects.includes(dir)))
    throw new Error(`--projects must be a JSON list of project folders, got: ${value}`);
  return picked;
};

const selectFromChanges = (args, allProjects) => {
  const base = flagValue(args, "--base");
  const baseFiles = base === undefined ? undefined : changedSince(base);
  const all = args.includes("--all") || (base !== undefined && baseFiles === undefined);

  if (all) return { projects: allProjects, changedFiles: undefined };
  if (baseFiles)
    return { projects: selectFromBase(baseFiles, allProjects), changedFiles: changedSince(base, STILL_PRESENT) };
  return {
    projects: [...new Set(staged().map(projectOf).filter(Boolean))],
    changedFiles: staged(STILL_PRESENT),
  };
};

export const selectProjects = (args) => {
  const allProjects = [...folders("apps"), ...folders("packages")];
  const selection = selectFromChanges(args, allProjects);
  const picked = flagValue(args, "--projects");
  const projects = picked === undefined ? selection.projects : pickedProjects(picked, allProjects);
  return { ...selection, allProjects, projects };
};
