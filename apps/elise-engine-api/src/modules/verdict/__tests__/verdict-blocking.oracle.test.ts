import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { JudgedScan, JudgedTriage } from "#/modules/verdict/types";
import { judgeCommit } from "#/modules/verdict/utils";

const WORST_FIRST = ["critical", "high", "medium", "low", "informational"] as const;
const DECISIONS = [
  "none",
  "open",
  "fixed",
  "false_positive",
  "accepted",
  "expired",
  "expired_long_ago",
  "duplicate",
] as const;
const PROFILES = ["quick", "standard", "deep"] as const;

const MIN_WEIGHT = 1;
const MEDIUM_LIMIT = 3;
const PRIORS_TOO_MANY = 50;

type Severity = (typeof WORST_FIRST)[number] | null;
type Decision = (typeof DECISIONS)[number];
type Scan = {
  skill: "full" | "lite";
  profile: (typeof PROFILES)[number];
  partial: boolean | null;
  profileMet: (typeof PROFILES)[number] | "none" | null;
  priorsGiven: number | null;
  priorsUnchecked: number | null;
};
type Sighting = { scan: number; severity: Severity };
type Problem = { sightings: Sighting[]; decision: Decision; keeps: number };
type History = { scans: Scan[]; problems: Problem[]; shuffle: number[] };
const wordsOf = (index: number) => ({
  title: `problem ${index}`,
  class: `class ${index}`,
  file: `src/${index}.ts`,
  line: index + 1,
  impact: `impact ${index}`,
  evidence: `evidence ${index}`,
  fix: `fix ${index}`,
  needs: `needs ${index}`,
});
type Words = { [Key in keyof ReturnType<typeof wordsOf>]?: ReturnType<typeof wordsOf>[Key] | null };
type Entry = Words & { id: string; severity: Severity; extra: string };
type Answer = {
  commit: string;
  basis: string;
  required: number;
  limits: { critical: number; high: number; medium: number };
  verdict: string;
  reasons: string[];
  counted: number;
  scanIds: string[];
  counts: Record<string, number>;
  open: Entry[];
  accepted: Entry[];
  dismissed: Entry[];
};

const COMMIT = "a".repeat(40);
const limitsAnswer = { commit: COMMIT, basis: "ai_audit", required: 1, limits: { critical: 0, high: 0, medium: 3 } };
const NOW = new Date("2026-12-04T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const endOf = (decision: Decision): Date | null =>
  decision === "accepted"
    ? new Date(NOW.getTime() + 1)
    : decision === "expired"
      ? NOW
      : decision === "expired_long_ago"
        ? new Date(NOW.getTime() - DAY)
        : null;

const scanArbitrary: fc.Arbitrary<Scan> = fc.record({
  skill: fc.constantFrom("full" as const, "full" as const, "full" as const, "lite" as const),
  profile: fc.constantFrom(...PROFILES),
  partial: fc.constantFrom<boolean | null>(false, false, false, true, null),
  profileMet: fc.constantFrom<Scan["profileMet"]>(null, null, "quick", "standard", "deep", "none"),
  priorsGiven: fc.constantFrom<number | null>(null, 0, 10, 49, 50, 51),
  priorsUnchecked: fc.constantFrom<number | null>(null, 0, 0, 1),
});

const arbitrary: fc.Arbitrary<History> = fc.record({
  scans: fc.array(scanArbitrary, { maxLength: 4 }),
  problems: fc.array(
    fc.record({
      sightings: fc.array(
        fc.record({ scan: fc.nat({ max: 3 }), severity: fc.constantFrom<Severity>(...WORST_FIRST, null) }),
        { maxLength: 3 },
      ),
      decision: fc.constantFrom(...DECISIONS),
      keeps: fc.nat({ max: 8 }),
    }),
    { maxLength: 8 },
  ),
  shuffle: fc.array(fc.nat({ max: 99 }), { minLength: 1, maxLength: 6 }),
});

const clean: Scan = {
  skill: "full",
  profile: "quick",
  partial: false,
  profileMet: null,
  priorsGiven: null,
  priorsUnchecked: null,
};
const partialScan: Scan = { ...clean, partial: true };
const unmetScan: Scan = { ...clean, profileMet: "none" };
const oldFullScan: Scan = { ...clean, partial: null };
const liteScan: Scan = { ...clean, skill: "lite", partial: null };

const found = (severity: Severity, decision: Decision = "none", keeps = 8): Problem => ({
  sightings: [{ scan: 0, severity }],
  decision,
  keeps,
});

const history = (scans: Scan[], ...problems: Problem[]): History => ({ scans, problems, shuffle: [0] });
const trusting = (...problems: Problem[]) => history([clean], ...problems);
const copyOf = (kept: Decision): History => trusting(found("high", "duplicate", 1), found("high", kept));
const seenIn = (scanIndex: number, severity: Severity): Problem => ({
  sightings: [{ scan: scanIndex, severity }],
  decision: "none",
  keeps: 8,
});

const idOf = (index: number) => `f${index}`;

const sightingsOf = (scans: Scan[], { sightings }: Problem) =>
  sightings
    .map(({ scan, severity }) => ({ scan: scan % scans.length, severity }))
    .filter(({ scan }) => {
      const target = scans[scan];
      return target !== undefined && (target.partial !== null || target.skill === "lite");
    });

const triageOf = (problem: Problem, index: number): JudgedTriage[] => {
  const base = { fingerprint: idOf(index), note: "reason", acceptedUntil: null, duplicateOf: null };
  const { decision } = problem;
  if (decision === "none") return [];
  if (decision === "duplicate") return [{ ...base, status: "duplicate", duplicateOf: idOf(problem.keeps) }];
  const end = endOf(decision);
  if (end) return [{ ...base, status: "accepted_risk", acceptedUntil: end }];
  return decision === "accepted" || decision === "expired" || decision === "expired_long_ago"
    ? []
    : [{ ...base, status: decision }];
};

const permuted = <T>(items: T[], shuffle: number[]): T[] =>
  items
    .map((item, index) => ({ item, key: shuffle[index % shuffle.length] ?? 0, index }))
    .toSorted((a, b) => a.key - b.key || a.index - b.index)
    .map(({ item }) => item);

const createdAt = (index: number) => new Date(NOW.getTime() - index * 1000);

const weightOf = ({ skill, partial, profileMet }: Scan) =>
  skill === "lite" ? 1 : partial === false && profileMet !== "none" ? 1 : 0;

const wasRead = (scan: Scan) => weightOf(scan) > 0 || scan.partial === true || scan.profileMet === "none";

const byId = (a: Entry, b: Entry) => a.id.localeCompare(b.id);

const model = ({ scans, problems }: History): Answer => {
  const readIndexes = scans.flatMap((scan, index) => (wasRead(scan) ? [index] : []));
  const counted = scans.reduce((sum, scan) => sum + weightOf(scan), 0);

  const window: Scan[] = [];
  let sum = 0;
  for (const scan of scans) {
    if (weightOf(scan) === 0) continue;
    if (sum >= MIN_WEIGHT) break;
    window.push(scan);
    sum += weightOf(scan);
  }

  const sighted = problems.map((problem) => sightingsOf(scans, problem));
  const present = (index: number) => (sighted[index]?.length ?? 0) > 0;
  const worstOf = (index: number): Severity =>
    WORST_FIRST.find((level) => sighted[index]?.some(({ severity }) => severity === level)) ?? null;

  const open: Entry[] = [];
  const accepted: Entry[] = [];
  const dismissed: Entry[] = [];
  problems.forEach((problem, index) => {
    if (!present(index)) return;
    const entry = { ...wordsOf(index), id: idOf(index), severity: worstOf(index), extra: "" };
    const { decision } = problem;
    if (decision === "false_positive") {
      dismissed.push(entry);
    } else if (decision === "duplicate") {
      const kept = problems[problem.keeps];
      const carries = present(problem.keeps) && kept?.decision !== "duplicate";
      if (carries) dismissed.push({ ...entry, extra: `copy of ${idOf(problem.keeps)}` });
      else open.push(entry);
    } else if (decision === "accepted") {
      accepted.push({ ...entry, extra: `reason until ${endOf("accepted")?.toISOString()}` });
    } else if (decision === "expired" || decision === "expired_long_ago") {
      open.push({ ...entry, extra: `ended ${endOf(decision)?.toISOString()}` });
    } else {
      open.push(entry);
    }
  });

  const counts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    informational: 0,
    needsValidation: 0,
  };
  for (const { severity } of open) counts[severity ?? "needsValidation"] += 1;

  const reasons: string[] = [];
  if (readIndexes.length === 0) reasons.push("not_scanned");
  else {
    if (counted < MIN_WEIGHT) reasons.push("too_few_scans");
    if (window.some((scan) => (scan.priorsUnchecked ?? 0) > 0)) reasons.push("unchecked_priors");
    if (window.some((scan) => (scan.priorsGiven ?? 0) >= PRIORS_TOO_MANY)) reasons.push("too_many_priors");
  }
  const trustworthy = reasons.length === 0;
  const provenOver = counts.critical > 0 || counts.high > 0 || counts.medium > MEDIUM_LIMIT;
  const unproven = counts.needsValidation > 0;
  if (provenOver || unproven) reasons.push("over_limit");

  return {
    ...limitsAnswer,
    verdict: !trustworthy ? "cannot_tell" : provenOver ? "fail" : unproven ? "needs_review" : "pass",
    reasons: reasons.toSorted(),
    counted,
    scanIds: readIndexes.map((index) => `s${index}`).toSorted(),
    counts,
    open: open.toSorted(byId),
    accepted: accepted.toSorted(byId),
    dismissed: dismissed.toSorted(byId),
  };
};

const entryOf = (
  item: Words & {
    fingerprint: string;
    severity: Severity;
    acceptanceExpiredAt?: string | null;
    duplicateOf?: string | null;
    note?: string;
    acceptedUntil?: string;
  },
): Entry => ({
  title: item.title,
  class: item.class,
  file: item.file,
  line: item.line,
  impact: item.impact,
  evidence: item.evidence,
  fix: item.fix,
  needs: item.needs,
  id: item.fingerprint,
  severity: item.severity,
  extra: item.duplicateOf
    ? `copy of ${item.duplicateOf}`
    : item.acceptedUntil
      ? `${item.note} until ${item.acceptedUntil}`
      : item.acceptanceExpiredAt
        ? `ended ${item.acceptanceExpiredAt}`
        : "",
});

const attempt = (run: () => Answer): Answer | { crashed: string } => {
  try {
    return run();
  } catch (error) {
    return { crashed: String(error) };
  }
};

const falseAnswer: Answer = {
  ...limitsAnswer,
  verdict: "pass",
  reasons: [],
  counted: 1,
  scanIds: ["s0"],
  counts: { critical: 0, high: 0, medium: 0, low: 0, informational: 0, needsValidation: 0 },
  open: [],
  accepted: [],
  dismissed: [],
};

oracleProperty<History, Answer>({
  id: "verdict-answer",
  law: {
    statement:
      "Each Scan weighs 1 when it is a lite Scan, or a full Scan that is not Partial, not old and did not miss its profile; any other full Scan weighs 0, but is read when it is Partial or unmet. With no read Scan the Verdict cannot tell (not_scanned); with a weight below 1 it cannot tell (too_few_scans); a newest weighted Scan with unchecked Prior findings, or 50 or more given, makes it cannot tell. Otherwise one open critical or high problem, or more than 3 open medium ones, fails the commit; failing that, any open unrated problem makes it need review; and the over-limit reason is listed for either, even when the Verdict cannot tell. An accepted or dismissed unrated problem counts for nothing. Every problem found is in exactly one list: open, accepted (before its end time) or dismissed (a false positive, or a duplicate whose original is found and is not a duplicate). A manual fixed is ignored, an expired acceptance is open with its end time, and each problem has the worst severity any Scan gave it. Each listed problem carries the title, class, file, line, impact, evidence, fix and needs its Findings recorded. The counts are the open list's. Row order changes nothing.",
    authority: "docs/adr/0003-ship-verdict.md: When it passes, Decisions by a person",
    limits:
      "Scan times differ, no ties. Findings only in Scans that recorded them (no findings in old full Scans). Only the 20-Scan fetch limit, the order inside each list, the order of reasons and the message texts are not read. Every Scan words a problem the same way, so which Scan's words win is not checked. Every weight is 1 today, so a lesser Scan weighing less is not tested. The severity list is written out here on purpose: an oracle states its model on its own.",
  },
  owns: ["src/modules/verdict/utils/judge-commit.ts#judgeCommit", "src/modules/verdict/utils/scan-weight.ts"],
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
      { name: "unrated beside a high", history: trusting(found(null), found("high")) },
      { name: "unrated beside three medium", history: trusting(found(null), found("medium"), found("medium")) },
      { name: "accepted unrated", history: trusting(found(null, "accepted")) },
      { name: "unrated false positive", history: trusting(found(null, "false_positive")) },
      { name: "unrated and untrusted", history: history([{ ...clean, priorsUnchecked: 1 }], found(null)) },
      { name: "low and informational never block", history: trusting(found("low"), found("informational")) },
      { name: "accepted high", history: trusting(found("high", "accepted")) },
      { name: "acceptance ends now", history: trusting(found("high", "expired")) },
      { name: "acceptance ended long ago", history: trusting(found("high", "expired_long_ago")) },
      { name: "false positive", history: trusting(found("high", "false_positive")) },
      { name: "manual fixed", history: trusting(found("high", "fixed")) },
      { name: "reopened", history: trusting(found("high", "open")) },
      { name: "no Scan", history: history([]) },
      { name: "no problem", history: trusting() },
      { name: "partial and clean", history: history([partialScan]) },
      { name: "partial finds a high", history: history([partialScan], found("high")) },
      { name: "unmet and clean", history: history([unmetScan]) },
      { name: "unmet finds a high", history: history([unmetScan], found("high")) },
      { name: "old full Scan alone", history: history([oldFullScan]) },
      { name: "old full Scan and a clean one", history: history([oldFullScan, clean]) },
      { name: "lite Scan", history: history([liteScan]) },
      { name: "lite Scan finds a high", history: history([liteScan], found("high")) },
      { name: "partial and a clean one", history: history([partialScan, clean], seenIn(0, "high")) },
      { name: "lesser Scan", history: history([{ ...clean, profile: "deep", profileMet: "quick" }]) },
      { name: "partial Scan newest, clean older", history: history([partialScan, clean]) },
      {
        name: "newest weighted Scan has unchecked priors",
        history: history([{ ...clean, priorsUnchecked: 1 }]),
      },
      {
        name: "older Scan has unchecked priors",
        history: history([clean, { ...clean, priorsUnchecked: 1 }]),
      },
      { name: "49 priors given", history: history([{ ...clean, priorsGiven: 49 }]) },
      { name: "50 priors given", history: history([{ ...clean, priorsGiven: 50 }]) },
      {
        name: "over the limit and untrusted",
        history: history([{ ...clean, priorsGiven: 50 }], found("critical")),
      },
      { name: "over the limit and no Scan weight", history: history([partialScan], found("critical")) },
      {
        name: "one Scan of two is untrusted",
        history: history([clean, partialScan], found("high")),
      },
      {
        name: "worst severity of two scans",
        history: history([clean, clean], {
          sightings: [
            { scan: 0, severity: "high" },
            { scan: 1, severity: "low" },
          ],
          decision: "none",
          keeps: 8,
        }),
      },
      {
        name: "older Scan found the worse one",
        history: history([clean, clean], {
          sightings: [
            { scan: 0, severity: "low" },
            { scan: 1, severity: "high" },
          ],
          decision: "none",
          keeps: 8,
        }),
      },
      {
        name: "unrated never lowers a rating",
        history: history([clean, clean], {
          sightings: [
            { scan: 0, severity: "low" },
            { scan: 1, severity: null },
          ],
          decision: "none",
          keeps: 8,
        }),
      },
      {
        name: "unrated newest over a rated older one",
        history: history([clean, clean], {
          sightings: [
            { scan: 0, severity: null },
            { scan: 1, severity: "low" },
          ],
          decision: "none",
          keeps: 8,
        }),
      },
      {
        name: "rows in another order",
        history: {
          scans: [clean, partialScan, { ...clean, priorsUnchecked: 1 }],
          problems: [seenIn(0, "medium"), seenIn(2, "high"), found("low", "false_positive")],
          shuffle: [3, 2, 1],
        },
      },
      { name: "copy of an open problem", history: copyOf("none") },
      { name: "copy of a false positive", history: copyOf("false_positive") },
      { name: "copy of an accepted risk", history: copyOf("accepted") },
      { name: "copy of an expired acceptance", history: copyOf("expired") },
      { name: "copy of an absent problem", history: trusting(found("high", "duplicate")) },
      { name: "copy of a copy", history: copyOf("duplicate") },
      { name: "copy of itself", history: trusting(found("high", "duplicate", 0)) },
      {
        name: "copy of a decided problem found nowhere",
        history: trusting(found("high", "duplicate", 1), { sightings: [], decision: "accepted", keeps: 8 }),
      },
    ],
  },
  model,
  driver: ({ scans, problems, shuffle }, observe) => {
    const judgedScans: JudgedScan[] = scans.map((scan, index) => ({
      id: `s${index}`,
      createdAt: createdAt(index),
      model: "claude-sonnet-5-5",
      ...scan,
    }));
    const findings = problems.flatMap((problem, index) =>
      sightingsOf(scans, problem).map(({ scan, severity }) => ({
        scanId: `s${scan}`,
        fingerprint: idOf(index),
        severity,
        ...wordsOf(index),
      })),
    );
    observe(
      "answer",
      attempt((): Answer => {
        const result = judgeCommit({
          commit: COMMIT,
          now: NOW,
          scans: permuted(judgedScans, shuffle),
          findings: permuted(findings, shuffle.toReversed()),
          triage: permuted(problems.flatMap(triageOf), shuffle.toReversed()),
        });
        return {
          commit: result.commit,
          basis: String(result.basis),
          required: result.scans.required,
          limits: { ...result.limits },
          verdict: result.verdict,
          reasons: result.reasons.map(({ code }) => code).toSorted(),
          counted: result.scans.counted,
          scanIds: result.scans.ids.toSorted(),
          counts: { ...result.counts },
          open: result.open.map(entryOf).toSorted(byId),
          accepted: result.accepted.map(entryOf).toSorted(byId),
          dismissed: result.dismissed.map(entryOf).toSorted(byId),
        };
      }),
    );
  },
  check: (_, seen, expected) => differs("answer", "the answer follows the rules", seen[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: "a pass turned into a fail is rejected",
      law: "the answer follows the rules",
      history: { fixed: "false positive" },
      corrupt: (trace) => trace.map((seen) => ({ ...seen, value: { ...falseAnswer, verdict: "fail" } })),
    },
    {
      name: "an open problem moved to the dismissed list is rejected",
      law: "the answer follows the rules",
      history: { fixed: "high" },
      corrupt: (trace) =>
        trace.map((seen) => ({
          ...seen,
          value: { ...falseAnswer, dismissed: [{ id: "f0", severity: "high", extra: "" }] },
        })),
    },
    {
      name: "an open problem that lost its file is rejected",
      law: "the answer follows the rules",
      history: { fixed: "high" },
      corrupt: (trace) =>
        trace.map((seen) => ({
          ...seen,
          value: {
            ...falseAnswer,
            verdict: "fail",
            reasons: ["over_limit"],
            counts: { ...falseAnswer.counts, high: 1 },
            open: [{ ...wordsOf(0), file: null, id: "f0", severity: "high", extra: "" }],
          },
        })),
    },
  ],
});
