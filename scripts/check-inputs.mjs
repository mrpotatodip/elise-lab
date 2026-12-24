import { folders } from "./check-projects.mjs";
import { readManifests, workspaceDependencies } from "./check-reads.mjs";

const SHARED_INPUTS = [
  "pnpm-lock.yaml",
  "package.json",
  "pnpm-workspace.yaml",
  ".npmrc",
  ".nvmrc",
  ".oxfmtrc.json",
  "patches",
  ":(glob)scripts/check-*.mjs",
  ".github/workflows/check.yml",
];

// Every path whose content can change the result of a project's check, as git pathspecs.
export const checkInputs = (project) => {
  const manifests = readManifests([...folders("apps"), ...folders("packages")]);
  const own = manifests.find(({ dir }) => dir === project);
  if (!own) return undefined;
  const dependencies = workspaceDependencies(own, manifests);
  const covered = manifests.filter(({ dir }) => dir === project || dependencies.has(dir));
  return [...SHARED_INPUTS, ...covered.flatMap(({ dir, reads }) => [dir, ...reads])];
};
