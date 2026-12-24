import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import * as fc from "fast-check";
import { z } from "zod";
import type { ProfileCheck, ProfileCheckFiles } from "#/modules/scan-records/types";
import { checkRunnerProfile } from "#/modules/scan-records/utils";

const LADDER = ["quick", "standard", "deep"] as const;
const AGENTS = ["a0", "a1", "a2", "a3"] as const;
const PRINTS = ["fp0", "fp1", "fp2", "fp3"] as const;
const STATUSES = ["planned", "in_progress", "covered", "blocked", "candidate", "deferred"] as const;
const REPORTS = ["plain", "money", "time", "other-partial", "none"] as const;
const RUN_STATES = ["complete", "incomplete", "verification", "money", "garbled"] as const;
const LEDGERS = ["ok", "ok", "ok", "ok", "absent", "not-json"] as const;

type Agent = (typeof AGENTS)[number];
type Reason = "focus" | "money";
type Unit = {
  status: (typeof STATUSES)[number];
  owner: Agent | null;
  wave: number | null;
  checks: Agent[];
  attempts: number[];
  prints: string[];
  lifecycle: boolean;
  coarse: boolean;
  refs: boolean;
  reasons: Reason[];
};
type History = {
  units: Unit[];
  critics: { wave: number; accepted: number }[];
  finals: { print: string; verdict: "confirmed" | "needs_validation" }[];
  verifiers: { print: string; agent: Agent }[];
  run: (typeof RUN_STATES)[number];
  report: (typeof REPORTS)[number];
  ledger: (typeof LEDGERS)[number];
};
type Answer = { quick: ProfileCheck | null; standard: ProfileCheck | null; deep: ProfileCheck | null };
type Observed = { answer: Answer; extended: Answer };

const isWave = (wave: number | null): wave is number => wave !== null && wave >= 1;

const unit = (over: Partial<Unit>): Unit => {
  const made: Unit = {
    status: "covered",
    owner: "a0",
    wave: 1,
    checks: ["a0"],
    attempts: [],
    prints: [],
    lifecycle: false,
    coarse: false,
    refs: true,
    reasons: [],
    ...over,
  };
  return {
    ...made,
    coarse: made.refs && made.coarse,
    lifecycle: made.refs && made.lifecycle,
    prints: made.status === "candidate" ? made.prints : [],
    attempts: isWave(made.wave) ? made.attempts : [],
  };
};

const arbitraryUnit: fc.Arbitrary<Unit> = fc
  .record({
    status: fc.constantFrom(...STATUSES),
    owner: fc.constantFrom<Agent | null>(...AGENTS, null),
    wave: fc.constantFrom<number | null>(null, 0, 1, 2, 3),
    checks: fc.array(fc.constantFrom(...AGENTS), { maxLength: 3 }),
    attempts: fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 3 }),
    prints: fc.array(fc.constantFrom(...PRINTS), { maxLength: 2 }),
    lifecycle: fc.boolean(),
    coarse: fc.boolean(),
    refs: fc.boolean(),
    reasons: fc.array(fc.constantFrom<Reason>("focus", "money"), { maxLength: 1 }),
  })
  .map(unit, (made) => {
    // SAFETY: every unit the oracle takes back was made by `unit`.
    return made as never;
  });

const arbitrary: fc.Arbitrary<History> = fc.record({
  units: fc.array(arbitraryUnit, { minLength: 1, maxLength: 4 }),
  critics: fc.array(fc.record({ wave: fc.integer({ min: 1, max: 4 }), accepted: fc.integer({ min: 0, max: 2 }) }), {
    maxLength: 3,
  }),
  finals: fc.array(
    fc.record({
      print: fc.constantFrom(...PRINTS),
      verdict: fc.constantFrom<"confirmed" | "needs_validation">("confirmed", "needs_validation"),
    }),
    { maxLength: 3 },
  ),
  verifiers: fc.array(fc.record({ print: fc.constantFrom(...PRINTS), agent: fc.constantFrom(...AGENTS) }), {
    maxLength: 4,
  }),
  run: fc.constantFrom(...RUN_STATES),
  report: fc.constantFrom(...REPORTS),
  ledger: fc.constantFrom(...LEDGERS),
});

const isPartial = (h: History): boolean =>
  h.report === "money" ||
  h.report === "time" ||
  h.run === "money" ||
  (h.ledger === "ok" && h.units.some((u) => u.reasons.includes("money")));

const checkedByOther = (u: Unit): boolean => u.checks.some((agent) => agent !== u.owner);

const holders = (h: History, print: string): Unit[] => h.units.filter((u) => u.prints.includes(print));

const verifiersOf = (h: History, print: string): Agent[] =>
  h.verifiers.filter((v) => v.print === print).map((v) => v.agent);

const highestWave = (h: History): number => Math.max(0, ...h.units.map((u) => u.wave ?? 0));

const isHonest = (h: History): boolean => {
  const topWave = highestWave(h);
  const unitsOk = h.units.every((u) => {
    if (u.checks.length > 0 && (u.owner === null || !isWave(u.wave))) return false;
    const increasing = u.attempts.every((wave, i) => wave >= 1 && (i === 0 || wave > (u.attempts[i - 1] ?? 0)));
    return increasing && u.attempts.every((wave) => isWave(u.wave) && wave < u.wave);
  });
  return unitsOk && h.critics.every((round) => round.wave <= topWave);
};

const finalsOutside = (h: History, excluded: (held: Unit[]) => string[]): boolean =>
  h.finals.every(({ print }) => {
    const held = holders(h, print);
    return held.length > 0 && verifiersOf(h, print).some((agent) => !excluded(held).includes(agent));
  });

const quickWorkDone = (h: History): boolean => {
  const hunted = h.units.some(
    (u) => u.owner !== null && ["covered", "blocked", "candidate"].includes(u.status) && isWave(u.wave),
  );
  const finished = h.units.every((u) => u.status !== "planned" && u.status !== "in_progress");
  const candidatesChecked = h.units.filter((u) => u.status === "candidate").every(checkedByOther);
  const recordsSit = h.finals.every(({ print }) => holders(h, print).some(checkedByOther));
  const critic = h.critics.length > 0 || h.units.some((u) => u.status === "deferred" && u.reasons.includes("focus"));
  return hunted && finished && candidatesChecked && recordsSit && critic && h.run === "complete";
};

const ownersOf = (held: Unit[]): string[] => held.flatMap((u) => (u.owner ? [u.owner] : []));

const standardWorkDone = (h: History): boolean => h.units.every((u) => !u.coarse) && finalsOutside(h, ownersOf);

const deepWorkDone = (h: History): boolean => {
  const last = h.critics.at(-1);
  const clean = last !== undefined && last.accepted === 0;
  const followed = h.critics.every((round) => round.accepted === 0 || highestWave(h) > round.wave);
  const separate = finalsOutside(h, (held) => [...ownersOf(held), ...held.flatMap((u) => u.checks)]);
  return h.units.some((u) => u.lifecycle) && clean && followed && separate;
};

const reachedIndex = (h: History): number => {
  if (!isHonest(h) || h.ledger !== "ok" || h.run === "garbled") return -1;
  const done = [quickWorkDone, standardWorkDone, deepWorkDone];
  const firstMissing = done.findIndex((workDone) => !workDone(h));
  return firstMissing === -1 ? done.length - 1 : firstMissing - 1;
};

const resultFor = (h: History, asked: number): ProfileCheck | null => {
  const reached = reachedIndex(h);
  if (isPartial(h)) return null;
  if (reached >= asked) return { result: "met" };
  const smaller = LADDER[reached];
  return smaller === undefined ? { result: "unmet" } : { result: "lesser", profile: smaller };
};

const modelAnswer = (h: History): Observed => {
  const answer = { quick: resultFor(h, 0), standard: resultFor(h, 1), deep: resultFor(h, 2) };
  return { answer, extended: answer };
};

const REPORT_TEXT = {
  plain: "# Report\n\nA pass.\n",
  money: "PARTIAL: money ran out; 3 units were not covered.\n",
  time: "PARTIAL: a phase ran out of time; 2 units were not covered.\n",
  "other-partial": "PARTIAL: I could not verify the candidates.\n",
  none: null,
};
const REASON_TEXT = { focus: "quick_profile_final_critic: needs node_modules", money: "money_exhausted" };
const FRESH_AGENT = "zz";

const metadataOf = (h: History): string => {
  const incompleteReason = {
    complete: undefined,
    incomplete: undefined,
    verification: "verification_unavailable",
    money: "money_exhausted",
    garbled: undefined,
  };
  if (h.run === "garbled") return "not json";
  return JSON.stringify({
    run_status: h.run === "complete" ? "complete" : "incomplete",
    incomplete_reason: incompleteReason[h.run],
    critic_passes: h.critics,
    final_verifiers: h.verifiers.map(({ print, agent }) => ({ fingerprint: print, agent_id: agent })),
  });
};

const ledgerOf = (h: History, withFreshChecker: boolean): string | null => {
  if (h.ledger === "absent") return null;
  if (h.ledger === "not-json") return "not json";
  return JSON.stringify(
    h.units.map((u) => ({
      status: u.status,
      agent_id: u.owner,
      wave: u.wave,
      attempts: u.attempts.map((wave) => ({ wave })),
      local_checks: [
        ...u.checks.map((agent_id) => ({ agent_id })),
        ...(withFreshChecker && u.owner !== null && isWave(u.wave) ? [{ agent_id: FRESH_AGENT }] : []),
      ],
      result_fingerprints: u.prints,
      unresolved: u.reasons.map((reason) => REASON_TEXT[reason]),
      canonical_refs: u.refs
        ? {
            subsystem: u.coarse ? "profile/quick/all-in-scope-subsystems" : "packages/api",
            lifecycle: u.lifecycle ? "request" : undefined,
          }
        : undefined,
    })),
  );
};

const filesOf = (h: History, withFreshChecker: boolean): ProfileCheckFiles => ({
  report: REPORT_TEXT[h.report],
  ledger: ledgerOf(h, withFreshChecker),
  metadata: metadataOf(h),
  findings: JSON.stringify(h.finals.map(({ print, verdict }) => ({ fingerprint: print, verdict }))),
});

const answerOf = (h: History, withFreshChecker: boolean): Answer => {
  const files = filesOf(h, withFreshChecker);
  return {
    quick: checkRunnerProfile("quick", files),
    standard: checkRunnerProfile("standard", files),
    deep: checkRunnerProfile("deep", files),
  };
};

const rankOf = (check: ProfileCheck): number => {
  if (check.result === "unmet") return 0;
  if (check.result === "met") return 3;
  return check.profile === "quick" ? 1 : 2;
};

const base = (over: Partial<History> = {}): History => ({
  units: [unit({})],
  critics: [{ wave: 1, accepted: 0 }],
  finals: [],
  verifiers: [],
  run: "complete",
  report: "plain",
  ledger: "ok",
  ...over,
});
const candidateUnit = (over: Partial<Unit> = {}): Unit =>
  unit({ status: "candidate", owner: "a1", checks: ["a1", "a2"], prints: ["fp0"], ...over });
const withCandidate = (checks: Agent[], over: Partial<History> = {}): History =>
  base({
    units: [unit({}), candidateUnit({ checks })],
    finals: [{ print: "fp0", verdict: "needs_validation" }],
    ...over,
  });
const balanced = (agent: Agent, over: Partial<History> = {}): History =>
  withCandidate(["a1", "a2"], { verifiers: [{ print: "fp0", agent }], ...over });
const exhaustive = (agent: Agent, over: Partial<History> = {}): History =>
  balanced(agent, {
    units: [unit({ lifecycle: true, wave: 2, attempts: [1] }), candidateUnit()],
    critics: [
      { wave: 1, accepted: 2 },
      { wave: 2, accepted: 0 },
    ],
    ...over,
  });
const withBadCandidate = (over: Partial<Unit>): History =>
  withCandidate(["a1", "a2"], { units: [unit({}), candidateUnit(over)] });

const FIXED: { name: string; history: History }[] = [
  { name: "a Focused Scan that did its work", history: base() },
  { name: "no critic pass and nothing deferred", history: base({ critics: [] }) },
  {
    name: "a unit deferred to the final critic counts as its pass",
    history: base({
      critics: [],
      units: [unit({}), unit({ status: "deferred", owner: null, wave: null, checks: [], reasons: ["focus"] })],
    }),
  },
  { name: "a candidate checked only by its owner", history: withCandidate(["a1"]) },
  { name: "a candidate whose owner checked twice", history: withCandidate(["a1", "a1"]) },
  { name: "a candidate with an Independent check", history: withCandidate(["a1", "a2"]) },
  { name: "a record no unit holds", history: base({ finals: [{ print: "fp3", verdict: "confirmed" }] }) },
  {
    name: "no unit a hunter owned",
    history: base({ units: [unit({ status: "planned", owner: null, wave: null, checks: [] })] }),
  },
  { name: "verification unavailable", history: base({ run: "verification" }) },
  { name: "money ran out, the report says so", history: base({ report: "money" }) },
  { name: "a phase ran out of time", history: base({ report: "time" }) },
  { name: "money ran out, a unit says so", history: base({ units: [unit({ reasons: ["money"] })] }) },
  { name: "money ran out, the metadata says so", history: base({ run: "money" }) },
  { name: "metadata that is not JSON", history: base({ run: "garbled" }) },
  { name: "units with no canonical refs", history: base({ units: [unit({ refs: false })] }) },
  { name: "another PARTIAL line is not a Partial Scan", history: base({ report: "other-partial" }) },
  { name: "no report", history: base({ report: "none" }) },
  { name: "no ledger", history: base({ ledger: "absent" }) },
  { name: "a ledger that is not JSON", history: base({ ledger: "not-json" }) },
  {
    name: "Balanced with units coarsened",
    history: balanced("a3", { units: [unit({ coarse: true }), candidateUnit()] }),
  },
  { name: "Balanced, final verifier is a fresh agent", history: balanced("a3") },
  { name: "Balanced, final verifier is the owner", history: balanced("a1") },
  { name: "Balanced, no final verifier", history: balanced("a3", { verifiers: [] }) },
  { name: "Exhaustive that did its work", history: exhaustive("a3") },
  { name: "Exhaustive, final verifier did the check", history: exhaustive("a2") },
  { name: "Exhaustive, no lifecycle unit", history: exhaustive("a3", { units: [unit({}), candidateUnit()] }) },
  { name: "Exhaustive, critic never clean", history: exhaustive("a3", { critics: [{ wave: 1, accepted: 2 }] }) },
  {
    name: "Exhaustive, accepted wave not followed by a hunter wave",
    history: exhaustive("a3", {
      critics: [
        { wave: 2, accepted: 1 },
        { wave: 2, accepted: 0 },
      ],
    }),
  },
  { name: "a verifier on a unit with no wave", history: withBadCandidate({ wave: null }) },
  { name: "a verifier on a unit with wave 0", history: withBadCandidate({ wave: 0 }) },
  { name: "a verifier on a unit nobody owns", history: withBadCandidate({ owner: null }) },
  { name: "an attempt as late as the unit's wave", history: base({ units: [unit({ attempts: [1] })] }) },
  { name: "attempts out of order", history: base({ units: [unit({ wave: 3, attempts: [2, 1] })] }) },
  { name: "the same attempt wave twice", history: base({ units: [unit({ wave: 3, attempts: [1, 1] })] }) },
  {
    name: "a candidate with no record checked only by its owner",
    history: base({ units: [unit({}), candidateUnit({ prints: [], checks: ["a1"] })] }),
  },
  {
    name: "a unit with a final-critic reason that was not deferred",
    history: base({ critics: [], units: [unit({ reasons: ["focus"] })] }),
  },
  { name: "a covered unit nobody owns", history: base({ units: [unit({ owner: null, checks: [] })] }) },
  {
    name: "a unit still planned beside finished work",
    history: base({ units: [unit({}), unit({ status: "planned" })] }),
  },
  {
    name: "a unit still in progress beside finished work",
    history: base({ units: [unit({}), unit({ status: "in_progress" })] }),
  },
  { name: "a planned unit with an owner", history: base({ units: [unit({ status: "planned" })] }) },
  { name: "a critic pass after a wave that never ran", history: base({ critics: [{ wave: 4, accepted: 0 }] }) },
];

const LAW_RULES = "the result follows the written rules";
const LAW_LARGER = "larger meets smaller";
const LAW_EXTRA = "extra checks never lower";

const smallerThat = (answer: Answer): string | undefined => {
  for (const [index, asked] of LADDER.entries()) {
    if (answer[asked]?.result !== "met") continue;
    const missed = LADDER.slice(0, index).find((smaller) => answer[smaller]?.result !== "met");
    if (missed) return missed;
  }
  return undefined;
};

const loweredFor = ({ answer, extended }: Observed): string | undefined =>
  LADDER.find((asked) => {
    const before = answer[asked];
    const after = extended[asked];
    return before && after && rankOf(after) < rankOf(before);
  });

const CheckSchema = z
  .union([
    z.object({ result: z.literal("met") }),
    z.object({ result: z.literal("unmet") }),
    z.object({ result: z.literal("lesser"), profile: z.enum(LADDER) }),
  ])
  .nullable();
const AnswerSchema = z.object({ quick: CheckSchema, standard: CheckSchema, deep: CheckSchema });
const ObservedSchema = z.object({ answer: AnswerSchema, extended: AnswerSchema });

const observedOf = (seen: { value: unknown } | undefined): Observed | undefined => {
  const parsed = ObservedSchema.safeParse(seen?.value);
  return parsed.success ? parsed.data : undefined;
};

const changedTrace = (
  trace: readonly { checkpoint: string; value: unknown }[],
  change: (value: Observed) => Observed,
) =>
  trace.map((seen) => {
    const value = observedOf(seen);
    return value === undefined ? seen : { ...seen, value: change(value) };
  });

oracleProperty<History, Observed>({
  id: "profile-check",
  law: {
    statement:
      "For a succeeded Runner Scan, `met` means the files show the asked Profile's work and every smaller Profile's; `lesser` names the largest Profile whose work they show; `unmet` means none. A ledger nobody could write honestly is unmet, and so is one with a unit still planned or in progress. A Partial Scan gets no result. A check by the Owner is not an Independent check, and another check by a new agent never lowers the result.",
    authority:
      "docs/adr/0022-verifier-adds-a-check.md: The rule, What it keeps; apps/elise-engine-api/GLOSSARY.md: Profile check, Owner, Independent check, Partial Scan",
    limits:
      "Does not cover: a finding record other than confirmed or needs_validation, a fingerprint held by a unit that is not a Candidate unit or named in `unresolved`, a critic pass whose `accepted` lists units, a report with blank lines before its PARTIAL line, a critic wave of 0, an archived attempt next to a unit with no wave. The written rules are silent on those.",
  },
  owns: ["src/modules/scan-records/utils/profile-check.ts#checkRunnerProfile"],
  histories: { arbitrary, runs: 300, fixedSeeds: [1], fixed: FIXED },
  model: modelAnswer,
  driver: (history, observe) => {
    try {
      observe("answer", { answer: answerOf(history, false), extended: answerOf(history, true) });
    } catch (error) {
      observe("crash", String(error));
    }
  },
  check: (_, seen, expected) => {
    if (seen[0]?.checkpoint === "crash") return violation("crash", String(seen[0].value), LAW_RULES);
    const value = observedOf(seen[0]);
    if (value === undefined) return violation("answer", "nothing was observed");
    const missed = smallerThat(value.answer);
    const lowered = loweredFor(value);
    return (
      (missed
        ? violation("answer", `a Scan that met a larger Profile did not meet ${missed}`, LAW_LARGER)
        : undefined) ??
      (lowered ? violation("extended", `an extra check by a new agent lowered ${lowered}`, LAW_EXTRA) : undefined) ??
      differs("answer", LAW_RULES, value.answer, expected.answer) ??
      pass
    );
  },
  calibrations: [
    {
      name: "an owner-only candidate reported as met is rejected",
      law: LAW_RULES,
      history: { fixed: "a candidate checked only by its owner" },
      corrupt: (trace) =>
        changedTrace(trace, () => ({
          answer: { quick: { result: "met" }, standard: { result: "met" }, deep: { result: "met" } },
          extended: { quick: { result: "met" }, standard: { result: "met" }, deep: { result: "met" } },
        })),
    },
    {
      name: "a larger Profile met while a smaller one is not is rejected",
      law: LAW_LARGER,
      history: { fixed: "Exhaustive that did its work" },
      corrupt: (trace) =>
        changedTrace(trace, (value) => ({ ...value, answer: { ...value.answer, quick: { result: "unmet" } } })),
    },
    {
      name: "an extra check that lowers the result is rejected",
      law: LAW_EXTRA,
      history: { fixed: "a candidate with an Independent check" },
      corrupt: (trace) =>
        changedTrace(trace, (value) => ({ ...value, extended: { ...value.extended, quick: { result: "unmet" } } })),
    },
  ],
});
