import type { FixCheckEntry, ScanFixCheck } from "@repo/contracts/elise";
import { SCAN_SKILL_OPTIONS, SCANS_DISAGREE_TITLE } from "../constants";
import type { ScanStatus } from "../schemas";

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

const ANSWERS = {
  still_there: {
    word: "still there",
    title: "Still there",
    note: "The flaw remains. Elise still lists it as open.",
    tone: "danger",
  },
  cant_tell: {
    word: "can't tell",
    title: "Can't tell",
    note: "Elise could not tell whether a fix is there. Treat it as still open.",
    tone: "warning",
  },
  fix_seen: {
    word: "fix seen",
    title: "Fix seen",
    note: "Code that stops the problem was found. Elise still lists it as open until a person records fixed.",
    tone: "success",
  },
} as const;

const ANSWER_GROUP_ORDER = ["still_there", "cant_tell", "fix_seen"] as const;
const ANSWER_COUNT_ORDER = ["fix_seen", "still_there", "cant_tell"] as const;

const evidenceOf = ({ fix, reason }: FixCheckEntry) =>
  fix ? `Stopped by the code at ${fix.file}:${fix.line}` : (reason ?? null);

const answersView = (answers: readonly FixCheckEntry[]) => {
  const answered = (answer: FixCheckEntry["answer"]) => answers.filter((entry) => entry.answer === answer);
  return {
    verifyOnly: true,
    counts:
      ANSWER_COUNT_ORDER.filter((key) => answered(key).length > 0)
        .map((key) => `${answered(key).length} ${ANSWERS[key].word}`)
        .join(", ") || "no open problems to check",
    groups: ANSWER_GROUP_ORDER.filter((key) => answered(key).length > 0).map((key) => ({
      key,
      title: ANSWERS[key].title,
      note: ANSWERS[key].note,
      tone: ANSWERS[key].tone,
      alert: key === "cant_tell",
      entries: answered(key).map((entry) => ({ ...entry, evidence: evidenceOf(entry) })),
    })),
  };
};

export const scanFirstLead = (verifyOnly: boolean | undefined) =>
  verifyOnly ? "Fix check of Scan" : "Looks again at Scan";

export const scanReviewKind = (scan: Pick<ScanStatus, "skill" | "verifyOnly" | "kind">) => {
  if (scan.kind === "diff") return "Diff Scan";
  if (scan.verifyOnly) return "Fix check";
  return SCAN_SKILL_OPTIONS.find((option) => option.value === scan.skill)?.label ?? scan.skill;
};

export const scanShowsCoverage = (scan: Pick<ScanStatus, "skill" | "verifyOnly">) =>
  scan.skill === "full" && !scan.verifyOnly;

export const scanFindingsPanel = (
  scan: Pick<ScanStatus, "status" | "summary" | "files" | "fixCheckOf" | "verifyOnly">,
): "live" | "report" | null => {
  if (scan.verifyOnly) return null;
  if (scan.status === "queued" || scan.status === "running") return scan.fixCheckOf ? null : "live";
  if (scan.status !== "succeeded") return null;
  return scan.summary || scan.files?.includes("findings.json") ? "report" : null;
};

export const scanFixCheckView = (check: ScanFixCheck, sameCommit = false) => {
  if (check.answers) return answersView(check.answers);
  const results = sameCommit ? { ...RESULTS, notFound: DISAGREE } : RESULTS;
  return {
    verifyOnly: false,
    counts:
      COUNT_ORDER.filter((key) => check[key].length > 0)
        .map((key) => `${check[key].length} ${results[key].word}`)
        .join(", ") || "no open problems to look for",
    groups: GROUP_ORDER.filter((key) => check[key].length > 0).map((key) => ({
      key,
      title: results[key].title,
      note: results[key].note,
      tone: results[key].tone,
      alert: key === "notRechecked",
      entries: check[key].map((entry) => ({ ...entry, evidence: null })),
    })),
  };
};
