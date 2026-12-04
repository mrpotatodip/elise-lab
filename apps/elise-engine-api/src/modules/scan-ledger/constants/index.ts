import { FREE_REPOS_MAX, REPO_LIMIT_PER_TENANT } from "@repo/contracts/elise";

// -----
// Repo places
// -----
export const REPO_LIMIT_MESSAGE = `An account can have at most ${REPO_LIMIT_PER_TENANT} repos`;
export const FREE_REPO_LIMIT_MESSAGE = `Free holds ${FREE_REPOS_MAX} Repo, and an Upload app counts. Remove the one you have to add another.`;
