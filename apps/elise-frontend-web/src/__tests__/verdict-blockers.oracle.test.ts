import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { Verdict } from "#/modules/scan";
import { verdictBlockers } from "#/modules/scan/utils/verdict-blockers";

const LEVELS = ["critical", "high", "medium", "low", "informational"] as const;

type Severity = (typeof LEVELS)[number] | null;
type History = { trusted: boolean; open: Severity[] };

const arbitrary: fc.Arbitrary<History> = fc.record({
  trusted: fc.boolean(),
  open: fc.array(fc.constantFrom<Severity>(...LEVELS, null), { maxLength: 10 }),
});

const trusting = (...open: Severity[]): History => ({ trusted: true, open });

const idOf = (index: number) => `f${index}`;

const blockingUnderAdr0003Limits = (open: Severity[]) =>
  open.flatMap((severity, index) => {
    if (severity === null || severity === "critical" || severity === "high") return [idOf(index)];
    if (severity === "medium" && open.filter((other) => other === "medium").length >= 4) return [idOf(index)];
    return [];
  });

const adrVerdict = ({ trusted, open }: History): Verdict["verdict"] => {
  if (!trusted) return "cannot_tell";
  const blocking = blockingUnderAdr0003Limits(open);
  if (blocking.some((id) => open[Number(id.slice(1))] !== null)) return "fail";
  return blocking.length > 0 ? "needs_review" : "pass";
};

const countOf = (open: Severity[], level: Severity) => open.filter((severity) => severity === level).length;

const verdictOf = (history: History): Verdict => ({
  verdict: adrVerdict(history),
  commit: "a".repeat(40),
  reasons: [],
  scans: { required: 1, counted: 1, ids: [] },
  limits: { critical: 0, high: 0, medium: 3 },
  counts: {
    critical: countOf(history.open, "critical"),
    high: countOf(history.open, "high"),
    medium: countOf(history.open, "medium"),
    low: countOf(history.open, "low"),
    informational: countOf(history.open, "informational"),
    needsValidation: countOf(history.open, null),
  },
  open: history.open.map((severity, index) => ({
    fingerprint: idOf(index),
    title: `problem ${index}`,
    severity,
    class: "authz",
    file: null,
    line: null,
    acceptanceExpiredAt: null,
  })),
  accepted: [],
  dismissed: [],
});

oracleProperty<History, { marked: string[]; agrees: boolean }>({
  id: "dashboard-verdict-blockers",
  law: {
    statement:
      "An open problem is marked as blocking when it breaks a limit: any critical, any high, any not yet rated, and every medium one once there are more than 3 open. Low and informational ones are never marked. On a trusted commit at least one problem is marked exactly when the Verdict is fail or needs_review.",
    authority: "docs/adr/0003-ship-verdict.md: When it passes (Within the limit)",
    limits:
      'Reads only the open list and the counts of a consistent Verdict. Accepted and dismissed lists, reasons and the sentence above the list are not read. On a trusted commit the model builds its own Verdict, so "marked exactly when the Verdict is fail or needs_review" checks the dashboard against the model, not a real Verdict. The severity list is written out here on purpose: an oracle states its model on its own.',
  },
  owns: ["src/modules/scan/utils/verdict-blockers.ts#verdictBlockers"],
  histories: {
    arbitrary,
    runs: 300,
    fixedSeeds: [1],
    fixed: [
      { name: "no open problem", history: trusting() },
      { name: "three medium", history: trusting("medium", "medium", "medium") },
      { name: "four medium", history: trusting("medium", "medium", "medium", "medium") },
      { name: "four medium and a low", history: trusting("medium", "low", "medium", "medium", "medium") },
      { name: "critical", history: trusting("critical") },
      { name: "high", history: trusting("high") },
      { name: "unrated", history: trusting(null) },
      { name: "low and informational", history: trusting("low", "informational") },
      { name: "untrusted critical", history: { trusted: false, open: ["critical"] } },
      { name: "untrusted four medium", history: { trusted: false, open: ["medium", "medium", "medium", "medium"] } },
    ],
  },
  model: (history) => ({ marked: blockingUnderAdr0003Limits(history.open), agrees: true }),
  driver: (history, observe) => {
    const verdict = verdictOf(history);
    const marked = [...verdictBlockers(verdict)].toSorted();
    observe("answer", {
      marked,
      agrees: !history.trusted || marked.length > 0 === (verdict.verdict !== "pass"),
    });
  },
  check: (_, seen, expected) => differs("answer", "the marks follow the limits", seen[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: "a medium problem within the limit marked is rejected",
      law: "the marks follow the limits",
      history: { fixed: "three medium" },
      corrupt: (trace) => trace.map((seen) => ({ ...seen, value: { marked: ["f0"], agrees: true } })),
    },
  ],
});
