import { FREE_LIMIT_CODES, FREE_REPOS_MAX, REPO_LIMIT_PER_TENANT } from "@repo/contracts/elise";
import { FREE_REPO_LIMIT_MESSAGE, REPO_LIMIT_MESSAGE } from "#/modules/scan-ledger/constants";
import type { RepoPlaces } from "#/modules/scan-ledger/types";

export const repoPlacesOf = (onFree: boolean): RepoPlaces =>
  onFree
    ? { limit: FREE_REPOS_MAX, refusal: { message: FREE_REPO_LIMIT_MESSAGE, code: FREE_LIMIT_CODES.repo } }
    : { limit: REPO_LIMIT_PER_TENANT, refusal: { message: REPO_LIMIT_MESSAGE } };
