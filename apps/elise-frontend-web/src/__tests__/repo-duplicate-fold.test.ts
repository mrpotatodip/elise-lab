import { describe, expect, it } from "vitest";
import { repoDuplicateHints, repoFold, repoFoldLabel } from "#/modules/repo/utils/repo-duplicate-fold";
import type { RepoFinding } from "#/modules/repo";

const finding = (fingerprint: string, firstSeenScanId = "s1", triage: RepoFinding["triage"] = null) => ({
  fingerprint,
  firstSeenScanId,
  triage,
});
const signal = (fingerprint: string, relatedFingerprint: string | null, kind = "possible_duplicate") => ({
  id: `${fingerprint}-${relatedFingerprint}`,
  kind,
  fingerprint,
  relatedFingerprint,
});
const startedAt = new Map([
  ["s1", "2026-12-01T00:00:00Z"],
  ["s2", "2026-12-02T00:00:00Z"],
]);
const reopened: RepoFinding["triage"] = {
  status: "open",
  note: null,
  decidedBy: null,
  updatedAt: "2026-12-03T00:00:00Z",
  acceptedUntil: null,
  duplicateOf: null,
};

const drawn = (open: ReturnType<typeof finding>[], signals: ReturnType<typeof signal>[]) =>
  repoFold(open, repoDuplicateHints(open, signals, startedAt)).map((group) =>
    [group.finding, ...group.folded].map((f) => f.fingerprint).join(">"),
  );

describe("folding possible duplicates", () => {
  it.each([
    ["the newer under the older", [finding("a"), finding("b", "s2")], [signal("b", "a")], ["a>b"]],
    [
      "the newer under the older, whatever way the Signal points",
      [finding("a"), finding("b", "s2")],
      [signal("a", "b")],
      ["a>b"],
    ],
    [
      "by the Signal's direction when both came from one scan",
      [finding("a"), finding("b")],
      [signal("a", "b")],
      ["b>a"],
    ],
    ["nothing when the other finding is not open", [finding("b", "s2")], [signal("b", "a")], ["b"]],
    [
      "nothing when a person already looked at the newer one",
      [finding("a"), finding("b", "s2", reopened)],
      [signal("b", "a")],
      ["a", "b"],
    ],
    ["nothing with no Signals, as when they are off or dismissed", [finding("a"), finding("b", "s2")], [], ["a", "b"]],
    [
      "nothing for another kind of Signal",
      [finding("a"), finding("b", "s2")],
      [signal("b", "a", "weak_reason")],
      ["a", "b"],
    ],
    [
      "a finding linked twice only once",
      [finding("a"), finding("b"), finding("c", "s2")],
      [signal("c", "a"), signal("c", "b")],
      ["a>c", "b"],
    ],
    [
      "one level deep, never a chain",
      [finding("a"), finding("b"), finding("c")],
      [signal("c", "b"), signal("b", "a")],
      ["a>b", "c"],
    ],
    [
      "a group in the place of its first member",
      [finding("b", "s2"), finding("x"), finding("a")],
      [signal("b", "a")],
      ["a>b", "x"],
    ],
  ])("folds %s", (_case, open, signals, expected) => {
    expect(drawn(open, signals)).toEqual(expected);
  });

  it("keeps every finding, so the counts do not change", () => {
    const open = [finding("a"), finding("b", "s2"), finding("c", "s2")];
    const groups = repoFold(open, repoDuplicateHints(open, [signal("b", "a"), signal("c", "a")], startedAt));

    expect(groups.flatMap((group) => [group.finding, ...group.folded])).toHaveLength(open.length);
  });
});

describe("repoFoldLabel", () => {
  it.each([
    ["1 possible duplicate", "high", ["high"]],
    ["2 possible duplicates", "critical", ["high", "low"]],
    ["2 possible duplicates, up to critical", "high", ["low", "critical"]],
    ["1 possible duplicate", null, [null]],
  ] as const)("says %s", (label, severity, folded) => {
    expect(repoFoldLabel({ finding: { severity }, folded: folded.map((s) => ({ severity: s })) })).toBe(label);
  });
});
