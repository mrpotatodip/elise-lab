import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { findContractCopies } from "./check-contract-copies.mjs";
import { findRatchetBreaks } from "./check-ratchets.mjs";
import { findAdrProblems } from "./check-adr.mjs";
import { findFormatProblems } from "./check-format.mjs";
import { findOracleSkillProblems } from "./check-oracle-skills.mjs";
import { folders } from "./check-projects.mjs";
import { findReadProblems, readManifests } from "./check-reads.mjs";
import { findStandardsProblems } from "./check-standards.mjs";

export const findGitConfigProblems = () => {
  const bare = spawnSync("git", ["config", "--bool", "core.bare"], { encoding: "utf8" }).stdout.trim();
  return bare === "true"
    ? ["git config: core.bare is true, which is wrong in a checkout with files. Fix: git config core.bare false"]
    : [];
};

// A deploy writes the `vars` of wrangler.jsonc over the live Worker's variables, so a
// variable that points only at this machine (a lone localhost URL) breaks production.
// A list that merely includes localhost among real origins is a policy question, not
// this check's: the scan's finding on AUTH_TRUSTED_ORIGINS tracks it.
// Comments and trailing commas are valid in wrangler.jsonc; the first replace keeps
// strings (their `//` is part of a URL).
export const jsonc = (text) =>
  JSON.parse(
    text
      .replace(/("(?:[^"\\]|\\.)*")|\/\/.*$|\/\*[\s\S]*?\*\//gm, (_, string) => string ?? "")
      .replace(/,(\s*[}\]])/g, "$1"),
  );
const LOCAL_ADDRESS = /localhost|127\.0\.0\.1|0\.0\.0\.0/;

const localOnlyVariables = (file) => {
  const config = jsonc(fs.readFileSync(file, "utf8"));
  const blocks = [
    ["vars", config.vars],
    ...Object.entries(config.env ?? {}).map(([name, env]) => [`env.${name}.vars`, env.vars]),
  ];
  return blocks.flatMap(([where, vars]) =>
    Object.entries(vars ?? {})
      .filter(([, value]) => {
        const parts = typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : [];
        return parts.length > 0 && parts.every((part) => LOCAL_ADDRESS.test(part));
      })
      .map(
        ([key, value]) =>
          `${file}: ${where}.${key} is "${value}", an address on this machine only. A deploy writes it to the live Worker; keep local values in .dev.vars.`,
      ),
  );
};

export const findWranglerProblems = (apps) =>
  apps
    .map((dir) => `${dir}/wrangler.jsonc`)
    .filter((file) => fs.existsSync(file))
    .flatMap(localOnlyVariables);

export const findRepoProblems = ({ allProjects, changedFiles }) => [
  ...findContractCopies(),
  ...findRatchetBreaks(),
  ...findAdrProblems(),
  ...findStandardsProblems(),
  ...findReadProblems(readManifests(allProjects)),
  ...findGitConfigProblems(),
  ...findFormatProblems(changedFiles),
  ...findWranglerProblems(folders("apps")),
  ...findOracleSkillProblems(folders("apps")),
];
