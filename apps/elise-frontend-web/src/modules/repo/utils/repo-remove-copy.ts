import { hasAccessPower } from "@repo/contracts/elise";

export const canRemoveRepos = (powers: readonly string[]) => hasAccessPower(powers, "company:repos:delete");

const EFFECT = "the overview's Repo count and open findings. Its Scans stay";

function panelCopy(isArchive: boolean, removed: boolean) {
  if (removed) {
    const description = "It is not on your list or in your counts, and its Scans stay here as History.";
    return {
      title: "This Repo is removed",
      description: isArchive
        ? `${description} Its zips are gone, and restoring does not bring them back.`
        : description,
    };
  }
  return {
    title: "Remove this Repo",
    description: isArchive
      ? `Takes it off your list, ${EFFECT}, and its zips are deleted for good.`
      : `Takes the whole Repo, every branch, off your list, ${EFFECT}, and adding it again brings them back.`,
  };
}

export function repoRemoveCopy(name: string, isArchive: boolean, removed = false) {
  const description = `It leaves your list, ${EFFECT} and adding it again brings them back.`;
  return {
    title: `Remove ${name}?`,
    description: isArchive ? `${description} Its zips are deleted for good.` : description,
    panel: panelCopy(isArchive, removed),
  };
}
