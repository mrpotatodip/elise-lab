import { SOURCE_REPO_CHECK_MAX_CAP_USD } from "@repo/contracts/elise";

export const sourceCheckCapOf = (text: string): number | null => {
  if (text.trim() === "") return null;
  const cap = Number(text);
  return Number.isFinite(cap) && cap >= 1 && cap <= SOURCE_REPO_CHECK_MAX_CAP_USD ? cap : null;
};
