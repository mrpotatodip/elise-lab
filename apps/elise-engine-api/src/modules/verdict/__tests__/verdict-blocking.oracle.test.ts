import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { JudgedTriage } from "#/modules/verdict/types";
import { judgeCommit } from "#/modules/verdict/utils";

const WORST_FIRST = ["critical", "high", "medium", "low", "informational"] as const;
const DECISIONS = ["none", "fixed", "false_positive", "accepted", "expired", "duplicate"] as const;

type Severity = (typeof WORST_FIRST)[number] | null;
type Decision = (typeof DECISIONS)[number];
type Sighting = { scan: number; severity: Severity };
type Problem = { sightings: Sighting[]; decision: Decision; keeps: number };
type History = { trusted: boolean[]; problems: Problem[] };

const NOW = new Date("2026-12-04T00:00:00Z");

const arbitrary: fc.Arbitrary<History> = fc.record({
  trusted: fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
  problems: fc.array(
    fc.record({
      sightings: fc.array(
        fc.record({ scan: fc.nat({ max: 2 }), severity: fc.constantFrom<Severity>(...WORST_FIRST, null) }),
        { minLength: 1, maxLength: 3 },
      ),
      decision: fc.constantFrom(...DECISIONS),
      keeps: fc.nat({ max: 8 }),
    }),
    { maxLength: 8 },
  ),
});

const found = (severity: Severity, decision: Decision = "none", keeps = 8): Problem => ({
  sightings: [{ scan: 0, severity }],
  decision,
  keeps,
});

const trusting = (...problems: Problem[]): History => ({ trusted: [true], problems });

const copyOf = (kept: Decision): History => trusting(found("high", "duplicate", 1), found("high", kept));

const idOf = (index: number) => `f${index}`;

const keptOf = ({ keeps }: Problem, index: number) => (keeps === index ? 8 : keeps);

const triageOf = (problem: Problem, index: number): JudgedTriage[] => {
  const base = { fingerprint: idOf(index), note: "reason", acceptedUntil: null, duplicateOf: null };
  if (problem.decision === "none") return [];
  if (problem.decision === "accepted") {
    return [{ ...base, status: "accepted_risk", acceptedUntil: new Date(NOW.getTime() + 1) }];
  }
  if (problem.decision === "expired") return [{ ...base, status: "accepted_risk", acceptedUntil: NOW }];
  if (problem.decision === "duplicate") {
    return [{ ...base, status: "duplicate", duplicateOf: idOf(keptOf(problem, index)) }];
  }
  return [{ ...base, status: problem.decision }];
};

const OPEN_DECISIONS: Decision[] = ["none", "fixed", "expired"];
const DECISIONS_THAT_CARRY: Decision[] = [...OPEN_DECISIONS, "false_positive", "accepted"];

const isOpen = (problem: Problem, index: number, problems: Problem[]) => {
  if (problem.decision !== "duplicate") return OPEN_DECISIONS.includes(problem.decision);
  const kept = problems[keptOf(problem, index)];
  return !kept || !DECISIONS_THAT_CARRY.includes(kept.decision);
};

oracleProperty<History, { verdict: string; open: { id: string; severity: Severity }[] }>({
  id: "verdict-blocking",
  law: {
    statement:
      "With no trusted Scan the Verdict cannot tell. Otherwise one open critical, high or unrated problem, or more than 3 open medium ones, fails the commit, each at the worst severity any Scan gave. A false positive, or an accepted risk before its end time, is not open. A manual fixed is ignored. A duplicate is open only when the problem it points to is absent or a duplicate.",
    authority: "docs/adr/0003-ship-verdict.md: When it passes, Decisions by a person",
    limits: "No Prior findings, no old lite Scans, no unmet profiles. Reads only the verdict and the open problems.",
  },
  owns: ["src/modules/verdict/utils/judge-commit.ts#judgeCommit"],
  histories: {
    arbitrary,
    runs: 300,
    fixedSeeds: [1],
    fixed: [
      { name: "three medium", history: trusting(found("medium"), found("medium"), found("medium")) },
      { name: "four medium", history: trusting(found("medium"), found("medium"), found("medium"), found("medium")) },
      { name: "critical", history: trusting(found("critical")) },
      { name: "high", history: trusting(found("high")) },
      { name: "unrated", history: trusting(found(null)) },
      { name: "accepted high", history: trusting(found("high", "accepted")) },
      { name: "acceptance ends now", history: trusting(found("high", "expired")) },
      { name: "false positive", history: trusting(found("high", "false_positive")) },
      { name: "manual fixed", history: trusting(found("high", "fixed")) },
      { name: "untrusted and clean", history: { trusted: [false], problems: [] } },
      { name: "one trusted of two", history: { trusted: [false, true], problems: [found("high")] } },
      {
        name: "worst severity of two scans",
        history: {
          trusted: [true, true],
          problems: [
            {
              sightings: [
                { scan: 0, severity: "high" },
                { scan: 1, severity: "low" },
              ],
              decision: "none",
              keeps: 8,
            },
          ],
        },
      },
      {
        name: "unrated never lowers a rating",
        history: {
          trusted: [true, true],
          problems: [
            {
              sightings: [
                { scan: 0, severity: "low" },
                { scan: 1, severity: null },
              ],
              decision: "none",
              keeps: 8,
            },
          ],
        },
      },
      { name: "copy of an open problem", history: copyOf("none") },
      { name: "copy of a false positive", history: copyOf("false_positive") },
      { name: "copy of an accepted risk", history: copyOf("accepted") },
      { name: "copy of an absent problem", history: trusting(found("high", "duplicate")) },
      { name: "copy of a copy", history: copyOf("duplicate") },
    ],
  },
  model: ({ trusted, problems }) => {
    const open = problems.flatMap((problem, index) => {
      if (!isOpen(problem, index, problems)) return [];
      const worst = WORST_FIRST.find((level) => problem.sightings.some(({ severity }) => severity === level)) ?? null;
      return [{ id: idOf(index), severity: worst }];
    });
    const stops = open.some(({ severity }) => severity === null || severity === "critical" || severity === "high");
    const tooManyMedium = open.filter(({ severity }) => severity === "medium").length >= 4;
    const trustedAnswer = stops || tooManyMedium ? "fail" : "pass";
    return { verdict: trusted.includes(true) ? trustedAnswer : "cannot_tell", open };
  },
  driver: ({ trusted, problems }, observe) => {
    const result = judgeCommit({
      commit: "a".repeat(40),
      now: NOW,
      scans: trusted.map((isTrusted, index) => ({
        id: `s${index}`,
        createdAt: new Date(NOW.getTime() - index),
        skill: "full",
        profile: "quick",
        partial: !isTrusted,
        profileMet: null,
        priorsGiven: null,
        priorsUnchecked: null,
      })),
      findings: problems.flatMap(({ sightings }, index) =>
        sightings.map(({ scan, severity }) => ({
          scanId: `s${scan % trusted.length}`,
          fingerprint: idOf(index),
          title: `problem ${index}`,
          severity,
          class: "authz",
          file: null,
          line: null,
        })),
      ),
      triage: problems.flatMap(triageOf),
    });
    observe("answer", {
      verdict: result.verdict,
      open: result.open
        .map(({ fingerprint, severity }) => ({ id: fingerprint, severity }))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    });
  },
  check: (_, seen, expected) => differs("answer", "the verdict follows the rules", seen[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: "a pass turned into a fail is rejected",
      law: "the verdict follows the rules",
      history: { fixed: "false positive" },
      corrupt: (trace) => trace.map((seen) => ({ ...seen, value: { verdict: "fail", open: [] } })),
    },
  ],
});
