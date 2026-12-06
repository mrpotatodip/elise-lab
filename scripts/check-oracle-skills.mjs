import fs from "node:fs";

const PACKAGE = "@tanstack/oracles";
const POINTER_FOLDERS = [".claude/skills", ".agents/skills"];

const pointerFile = (folder, name) => `${folder}/${name}/SKILL.md`;

const pointerNames = () => {
  const names = POINTER_FOLDERS.filter((folder) => fs.existsSync(folder))
    .flatMap((folder) => fs.readdirSync(folder).map((name) => [folder, name]))
    .filter(([folder, name]) => name.startsWith("oracles-") && fs.existsSync(pointerFile(folder, name)))
    .map(([, name]) => name);
  return [...new Set(names)].sort();
};

const dependsOnPackage = (dir) => {
  if (!fs.existsSync(`${dir}/package.json`)) return false;
  const { dependencies, devDependencies } = JSON.parse(fs.readFileSync(`${dir}/package.json`, "utf8"));
  return Boolean(dependencies?.[PACKAGE] ?? devDependencies?.[PACKAGE]);
};

export const findOracleSkillProblems = (apps) => {
  const dependents = apps.filter(dependsOnPackage);
  return pointerNames().flatMap((name) => [
    ...POINTER_FOLDERS.map((folder) => pointerFile(folder, name))
      .filter((file) => !fs.existsSync(file))
      .map(
        (file) =>
          `oracle skills: pointer ${name} is missing ${file}. Fix: keep the same pointer in ${POINTER_FOLDERS.join(" and ")}.`,
      ),
    ...dependents
      .map((app) => [app, `${app}/node_modules/${PACKAGE}/skills/${name}/SKILL.md`])
      .filter(([, skill]) => !fs.existsSync(skill))
      .map(
        ([app, skill]) =>
          `oracle skills: pointer ${name} has no skill in ${app}: ${skill} is missing. Fix: run pnpm install; if the release renamed or dropped the skill, rename or remove the pointer in both folders.`,
      ),
  ]);
};
