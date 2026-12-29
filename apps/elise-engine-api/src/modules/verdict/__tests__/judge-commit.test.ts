import { describe, expect, it } from "vitest";
import type { FindingSeverityValue } from "@repo/contracts/elise";
import type { JudgedFinding, JudgedScan, JudgedTriage } from "#/modules/verdict/types";
import { judgeCommit } from "#/modules/verdict/utils";

const NOW = new Date("2026-11-10T00:00:00Z");
const COMMIT = "a".repeat(40);

const scan = (id: string, day: number, overrides: Partial<JudgedScan> = {}): JudgedScan => ({
  id,
  createdAt: new Date(Date.UTC(2026, 10, day)),
  skill: "lite",
  profile: "quick",
  partial: null,
  profileMet: null,
  priorsGiven: 0,
  priorsUnchecked: 0,
  model: "claude-sonnet-5-5",
  ...overrides,
});

const finding = (scanId: string, letter: string, severity: FindingSeverityValue | null): JudgedFinding => ({
  scanId,
  fingerprint: letter.repeat(64),
  title: `problem ${letter}`,
  severity,
  class: "authz",
  file: "src/a.ts",
  line: 1,
});

const triage = (letter: string, overrides: Partial<JudgedTriage>): JudgedTriage => ({
  fingerprint: letter.repeat(64),
  status: "open",
  note: null,
  acceptedUntil: null,
  duplicateOf: null,
  ...overrides,
});

const twoScans = [scan("s1", 1), scan("s2", 2)];

const judge = (input: { scans?: JudgedScan[]; findings?: JudgedFinding[]; triage?: JudgedTriage[] }) =>
  judgeCommit({
    commit: COMMIT,
    scans: input.scans ?? twoScans,
    findings: input.findings ?? [],
    triage: input.triage ?? [],
    now: NOW,
  });

const codes = (verdict: ReturnType<typeof judge>) => verdict.reasons.map((reason) => reason.code);

describe("judgeCommit: enough trusted scans", () => {
  it("cannot tell when the commit was never scanned", () => {
    const verdict = judge({ scans: [] });

    expect(verdict).toMatchObject({ verdict: "cannot_tell", scans: { required: 1, counted: 0 } });
    expect(codes(verdict)).toEqual(["not_scanned"]);
    expect(verdict.basis).toBe("ai_audit");
  });

  it("passes after one clean scan: the person reads the verdict and decides", () => {
    expect(judge({ scans: [scan("s1", 1)] })).toMatchObject({
      verdict: "pass",
      reasons: [],
      scans: { required: 1, counted: 1, ids: ["s1"] },
    });
  });

  it("passes after two clean scans", () => {
    expect(judge({})).toMatchObject({ verdict: "pass", reasons: [], scans: { counted: 2, ids: ["s2", "s1"] } });
  });

  it("cannot tell when the newest scan left a problem unchecked", () => {
    expect(codes(judge({ scans: [scan("s1", 1), scan("s2", 2, { priorsUnchecked: 1 })] }))).toEqual([
      "unchecked_priors",
    ]);
  });

  it("does not look at a scan older than the newest", () => {
    const verdict = judge({
      scans: [scan("s0", 0, { priorsUnchecked: 4 }), scan("s1", 1, { priorsUnchecked: 4 }), scan("s2", 2)],
    });

    expect(verdict.verdict).toBe("pass");
  });

  it("cannot tell when the History held more open problems than a scan can check", () => {
    expect(codes(judge({ scans: [scan("s1", 1), scan("s2", 2, { priorsGiven: 50 })] }))).toEqual(["too_many_priors"]);
  });

  it("takes a scan with no counts as one that asked about nothing", () => {
    const verdict = judge({
      scans: [
        scan("s1", 1, { priorsGiven: null, priorsUnchecked: null }),
        scan("s2", 2, { priorsGiven: null, priorsUnchecked: null }),
      ],
    });

    expect(verdict.verdict).toBe("pass");
  });
});

describe("judgeCommit: the limits", () => {
  it("fails on one critical or one high", () => {
    for (const severity of ["critical", "high"] as const) {
      const verdict = judge({ findings: [finding("s2", "a", severity)] });

      expect(verdict.verdict).toBe("fail");
      expect(verdict.reasons).toEqual([{ code: "over_limit", message: `Open: 1 ${severity}` }]);
    }
  });

  it("allows 3 medium and fails on 4", () => {
    const mediums = (count: number) => Array.from({ length: count }, (_, k) => finding("s2", String(k), "medium"));

    expect(judge({ findings: mediums(3) }).verdict).toBe("pass");
    expect(judge({ findings: mediums(4) })).toMatchObject({ verdict: "fail", counts: { medium: 4 } });
  });

  it("never fails on low or informational problems", () => {
    expect(judge({ findings: [finding("s2", "a", "low"), finding("s2", "b", "informational")] })).toMatchObject({
      verdict: "pass",
      counts: { low: 1, informational: 1 },
    });
  });

  it("needs review when the only open problem is unproven", () => {
    expect(judge({ findings: [finding("s2", "a", null)] })).toMatchObject({
      verdict: "needs_review",
      reasons: [{ code: "over_limit", message: "Open: 1 not yet validated" }],
      counts: { needsValidation: 1 },
    });
  });

  it("fails on a proven problem over the limit and still lists the unproven one", () => {
    expect(judge({ findings: [finding("s2", "a", "high"), finding("s2", "b", null)] })).toMatchObject({
      verdict: "fail",
      counts: { high: 1, needsValidation: 1 },
      open: [{ title: "problem a" }, { title: "problem b" }],
    });
  });

  it("still lists the findings over the limit when the scans cannot be trusted", () => {
    const verdict = judge({
      scans: [scan("s1", 1, { priorsUnchecked: 1 })],
      findings: [finding("s1", "a", "critical")],
    });

    expect(verdict.verdict).toBe("cannot_tell");
    expect(codes(verdict)).toEqual(["unchecked_priors", "over_limit"]);
  });
});

describe("judgeCommit: a Scan on a model that is not proven", () => {
  const unproven = scan("s2", 2, { model: "opencode:deepseek/deepseek-v4" });

  it("never passes a commit on its own, and does not say to run it again", () => {
    const verdict = judge({ scans: [unproven] });

    expect(verdict).toMatchObject({ verdict: "cannot_tell", scans: { counted: 0, ids: ["s2"] } });
    expect(verdict.reasons).toEqual([
      {
        code: "too_few_scans",
        message:
          "Scans of this commit weigh 0 of 1; a Scan on opencode does not count in the Verdict yet, so run one on Claude Code",
      },
    ]);
  });

  it("keeps its findings open beside a Scan that counts", () => {
    const verdict = judge({ scans: [scan("s1", 1), unproven], findings: [finding("s2", "a", "critical")] });

    expect(verdict).toMatchObject({ verdict: "fail", reasons: [{ code: "over_limit" }], scans: { counted: 1 } });
  });
});

describe("judgeCommit: two scans together", () => {
  it("counts a problem that only the older scan found", () => {
    expect(judge({ findings: [finding("s1", "a", "critical")] }).verdict).toBe("fail");
  });

  it("lists a problem once, at the worst severity any scan gave it", () => {
    const verdict = judge({ findings: [finding("s1", "a", "high"), finding("s2", "a", "medium")] });

    expect(verdict.open).toHaveLength(1);
    expect(verdict.open[0].severity).toBe("high");
  });

  it("does not let an unrated look lower a rating", () => {
    const verdict = judge({ findings: [finding("s1", "a", "high"), finding("s2", "a", null)] });

    expect(verdict.open[0].severity).toBe("high");
    expect(verdict.counts).toMatchObject({ high: 1, needsValidation: 0 });
  });

  it("lists the worst problem first", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "low"), finding("s2", "b", "critical"), finding("s2", "c", null)],
    });

    expect(verdict.open.map((item) => item.severity)).toEqual(["critical", "low", null]);
  });
});

describe("judgeCommit: decisions by a person", () => {
  it("takes a false positive off the open list and shows it beside", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "critical")],
      triage: [triage("a", { status: "false_positive" })],
    });

    expect(verdict).toMatchObject({
      verdict: "pass",
      open: [],
      dismissed: [expect.objectContaining({ title: "problem a" })],
    });
  });

  it("counts a problem once: a duplicate is dismissed with its link and the kept one blocks", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "high"), finding("s2", "b", "high")],
      triage: [triage("a", { status: "duplicate", duplicateOf: "b".repeat(64) })],
    });

    expect(verdict).toMatchObject({
      verdict: "fail",
      counts: { high: 1 },
      open: [expect.objectContaining({ title: "problem b" })],
      dismissed: [expect.objectContaining({ title: "problem a", duplicateOf: "b".repeat(64) })],
    });
  });

  it("dismisses both when the kept Finding is a false positive", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "high"), finding("s2", "b", "high")],
      triage: [
        triage("a", { status: "duplicate", duplicateOf: "b".repeat(64) }),
        triage("b", { status: "false_positive" }),
      ],
    });

    expect(verdict).toMatchObject({
      verdict: "pass",
      counts: { high: 0 },
      open: [],
      dismissed: [
        expect.objectContaining({ title: "problem a", duplicateOf: "b".repeat(64) }),
        expect.objectContaining({ title: "problem b" }),
      ],
    });
  });

  it.each([
    [
      "under an accepted risk that is still running",
      triage("b", { status: "accepted_risk", note: "x", acceptedUntil: new Date("2026-12-01T00:00:00Z") }),
      0,
    ],
    [
      "under an accepted risk that expired",
      triage("b", { status: "accepted_risk", note: "x", acceptedUntil: new Date("2026-11-09T00:00:00Z") }),
      1,
    ],
    ["itself a duplicate", triage("b", { status: "duplicate", duplicateOf: "c".repeat(64) }), 2],
    ["marked fixed", triage("b", { status: "fixed" }), 1],
  ])("counts the right open total for a duplicate whose kept Finding is %s", (_name, kept, high) => {
    const verdict = judge({
      findings: [finding("s2", "a", "high"), finding("s2", "b", "high")],
      triage: [triage("a", { status: "duplicate", duplicateOf: "b".repeat(64) }), kept],
    });

    expect(verdict.counts.high).toBe(high);
  });

  it("counts a duplicate again when the kept Finding is not on this commit", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "high")],
      triage: [triage("a", { status: "duplicate", duplicateOf: "b".repeat(64) })],
    });

    expect(verdict).toMatchObject({ verdict: "fail", counts: { high: 1 } });
  });

  it("lets an accepted risk pass until its end date, and lists it with the reason", () => {
    const acceptedUntil = new Date("2026-12-01T00:00:00Z");
    const verdict = judge({
      findings: [finding("s2", "a", "high")],
      triage: [triage("a", { status: "accepted_risk", note: "Behind the VPN", acceptedUntil })],
    });

    expect(verdict).toMatchObject({
      verdict: "pass",
      open: [],
      accepted: [expect.objectContaining({ note: "Behind the VPN", acceptedUntil: acceptedUntil.toISOString() })],
    });
  });

  it("makes an expired accepted risk block again and says when it ended", () => {
    const acceptedUntil = new Date("2026-11-09T00:00:00Z");
    const verdict = judge({
      findings: [finding("s2", "a", "high")],
      triage: [triage("a", { status: "accepted_risk", note: "x", acceptedUntil })],
    });

    expect(verdict.verdict).toBe("fail");
    expect(verdict.open[0].acceptanceExpiredAt).toBe(acceptedUntil.toISOString());
    expect(verdict.accepted).toEqual([]);
  });

  it("ignores a manual fixed, because a scan of this commit found the problem here", () => {
    expect(judge({ findings: [finding("s2", "a", "high")], triage: [triage("a", { status: "fixed" })] }).verdict).toBe(
      "fail",
    );
  });

  it("hands the impact, evidence and fix of an open problem to the caller", () => {
    const withWords: JudgedFinding = {
      ...finding("s2", "a", "high"),
      impact: "An attacker reads other accounts.",
      evidence: "src/a.ts:1 skips the owner check.",
      fix: "Check the owner.",
      needs: null,
    };

    expect(judge({ findings: [withWords] }).open[0]).toMatchObject({
      impact: "An attacker reads other accounts.",
      evidence: "src/a.ts:1 skips the owner check.",
      fix: "Check the owner.",
      needs: null,
    });
  });

  it("applies a decision only to its own problem", () => {
    const verdict = judge({
      findings: [finding("s2", "a", "high"), finding("s2", "b", "high")],
      triage: [triage("a", { status: "false_positive" })],
    });

    expect(verdict.open.map((item) => item.title)).toEqual(["problem b"]);
  });
});
