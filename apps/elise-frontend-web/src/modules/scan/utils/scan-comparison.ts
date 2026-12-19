import { SCANS_DISAGREE_TITLE } from "../constants";
import type { ScanDiff, ScanStatus } from "../schemas";
import { scanPlural } from "./scan-format";

export const hasScanComparison = (
  scan: Pick<ScanStatus, "status" | "branchId" | "fixCheckOf" | "summary" | "verifyOnly">,
) =>
  scan.status === "succeeded" && Boolean(scan.branchId || scan.fixCheckOf) && Boolean(scan.summary || scan.verifyOnly);

type Listed = Pick<ScanStatus, "scanId" | "status" | "commitSha" | "createdAt">;

const addedWord = (sameCommit: boolean | undefined) => (sameCommit ? "found for the first time" : "new");

export const scanAddedLabel = (scan: Listed, listed: readonly Listed[], added: number) => {
  const readBefore = listed.some(
    (other) =>
      Boolean(scan.commitSha) &&
      other.commitSha === scan.commitSha &&
      other.status === "succeeded" &&
      other.createdAt < scan.createdAt,
  );
  return `${added} ${addedWord(readBefore)}`;
};

type GroupKey = "regressed" | "new" | "notRechecked" | "stillOpen" | "fixed";

type Group = {
  key: GroupKey;
  title: string;
  note: string;
  action: string | null;
  tone: "danger" | "warning" | "neutral" | "success";
  openByDefault: boolean;
  sameCommit?: Partial<Pick<Group, "title" | "note" | "action" | "tone" | "openByDefault">>;
};

const GROUPS: readonly Group[] = [
  {
    key: "regressed",
    title: "Came back",
    note: "These were fixed before and appear again.",
    action: "Find what reintroduced them.",
    tone: "danger",
    openByDefault: true,
  },
  {
    key: "new",
    title: "New in this scan",
    note: "Not reported by an earlier scan.",
    action: "Review these first: they are the newest risk.",
    tone: "neutral",
    openByDefault: true,
    sameCommit: {
      title: "Found for the first time",
      note: "An earlier scan of this commit did not report these. The code is the same.",
      action: "Review these first.",
    },
  },
  {
    key: "notRechecked",
    title: "Not re-checked",
    note: "Reported before, but this scan did not mention them or confirm a fix.",
    action: "Treat them as still open until a scan confirms they are gone.",
    tone: "warning",
    openByDefault: true,
  },
  {
    key: "stillOpen",
    title: "Still open",
    note: "Reported before and seen again.",
    action: null,
    tone: "neutral",
    openByDefault: false,
  },
  {
    key: "fixed",
    title: "Fixed",
    note: "The agent checked the code and the problem is gone.",
    action: null,
    tone: "success",
    openByDefault: false,
    sameCommit: {
      title: SCANS_DISAGREE_TITLE,
      note: "An earlier scan of this commit reported these and this one did not find them. Each stays open until a person decides it.",
      tone: "warning",
      openByDefault: true,
    },
  },
];

const CHECKED_NOT_FOUND = {
  title: "Checked, not found",
  note: "The agent looked and did not find it. It stays open on the branch until a person decides it.",
  tone: "neutral",
} as const;

const goneWords = (diff: ScanDiff, full: boolean) => {
  if (diff.sameCommit) return "where the scans disagree";
  return full ? "checked and not found" : "fixed";
};

const groupOf = (group: Group, sameCommit: boolean | undefined, full: boolean) => {
  if (sameCommit) return { ...group, ...group.sameCommit };
  return full && group.key === "fixed" ? { ...group, ...CHECKED_NOT_FOUND } : group;
};

const summaryLine = (diff: ScanDiff, full: boolean) => {
  const parts = [
    diff.regressed.length > 0 && `${scanPlural(diff.regressed.length, "problem came", "problems came")} back`,
    diff.new.length > 0 && `${diff.new.length} ${addedWord(diff.sameCommit)}`,
    diff.notRechecked.length > 0 && `${diff.notRechecked.length} not re-checked`,
    diff.fixed.length > 0 && `${diff.fixed.length} ${goneWords(diff, full)}`,
    diff.stillOpen.length > 0 && `${diff.stillOpen.length} still open`,
  ].filter(Boolean);
  return parts.length === 0 ? "Nothing changed." : `${parts.join(", ")}.`;
};

export const scanDiffView = (diff: ScanDiff, full: boolean) => ({
  title: diff.sameCommit ? "How this scan differs from the previous one" : "What changed since the previous scan",
  added: addedWord(diff.sameCommit),
  summary: summaryLine(diff, full),
  groups: GROUPS.filter((group) => diff[group.key].length > 0).map((group) => groupOf(group, diff.sameCommit, full)),
});
