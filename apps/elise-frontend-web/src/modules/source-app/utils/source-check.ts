import { SOURCE_REPO_CHECK_MAX_CAP_USD } from "@repo/contracts/elise";

const AMOUNT = /^\$?\s*(\d{1,3}(?:[.,]\d{1,2})?)$/;

export const sourceCheckCapOf = (text: string): number | null => {
  const amount = AMOUNT.exec(text.trim())?.[1];
  if (amount === undefined) return null;
  const cap = Number(amount.replace(",", "."));
  return cap >= 1 && cap <= SOURCE_REPO_CHECK_MAX_CAP_USD ? cap : null;
};

export const sourceCheckCapText = (cap: number = SOURCE_REPO_CHECK_MAX_CAP_USD): string =>
  Number.isInteger(cap) ? String(cap) : cap.toFixed(2);
