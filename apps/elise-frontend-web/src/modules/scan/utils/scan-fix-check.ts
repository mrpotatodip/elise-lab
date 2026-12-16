import type { ScanFixCheck } from "@repo/contracts/elise";
import { SCANS_DISAGREE_TITLE } from "../constants";

const RESULTS = {
  foundAgain: {
    word: "found again",
    title: "Found again",
    note: "Elise looked again and found it. Elise still lists it as open.",
    tone: "danger",
  },
  notFound: {
    word: "not found",
    title: "Not found",
    note: "Elise looked again and did not find it. Elise still lists it as open.",
    tone: "neutral",
  },
  notRechecked: {
    word: "not re-checked",
    title: "Not re-checked",
    note: "This Scan did not look at it again. Elise still lists it as open.",
    tone: "warning",
  },
} as const;

const DISAGREE = {
  word: "where Scans disagree",
  title: SCANS_DISAGREE_TITLE,
  note: "The first Scan of this commit reported these and this one did not find them. Elise still lists each as open until a person decides it.",
  tone: "warning",
} as const;

const GROUP_ORDER = ["foundAgain", "notFound", "notRechecked"] as const;
const COUNT_ORDER = ["notFound", "foundAgain", "notRechecked"] as const;

export const scanFixCheckView = (check: ScanFixCheck, sameCommit = false) => {
  const results = sameCommit ? { ...RESULTS, notFound: DISAGREE } : RESULTS;
  return {
    counts:
      COUNT_ORDER.filter((key) => check[key].length > 0)
        .map((key) => `${check[key].length} ${results[key].word}`)
        .join(", ") || "no open problems to look for",
    groups: GROUP_ORDER.filter((key) => check[key].length > 0).map((key) => ({
      key,
      title: results[key].title,
      note: results[key].note,
      tone: results[key].tone,
      entries: check[key],
    })),
  };
};
