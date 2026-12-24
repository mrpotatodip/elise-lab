import { FINDING_SEVERITY_VALUES, type Signal } from "@repo/contracts/elise";
import type { RepoFinding } from "../schemas";

export type DuplicateHint = { signalId: string; of: string };

type HintFinding = Pick<RepoFinding, "fingerprint" | "firstSeenScanId" | "triage">;
type HintSignal = Pick<Signal, "id" | "kind" | "fingerprint" | "relatedFingerprint">;

export function repoDuplicateHints(
  openFindings: readonly HintFinding[],
  signals: readonly HintSignal[],
  startedAt: ReadonlyMap<string, string>,
): Map<string, DuplicateHint> {
  const open = new Map(openFindings.map((finding) => [finding.fingerprint, finding]));
  const seenAt = (finding: HintFinding) => Date.parse(startedAt.get(finding.firstSeenScanId) ?? "");
  const hints = new Map<string, DuplicateHint>();
  for (const signal of signals) {
    if (signal.kind !== "possible_duplicate" || signal.relatedFingerprint === null) continue;
    const named = open.get(signal.fingerprint);
    const related = open.get(signal.relatedFingerprint);
    if (!named || !related) continue;
    const [newer, older] = seenAt(related) > seenAt(named) ? [related, named] : [named, related];
    if (newer.triage || hints.has(newer.fingerprint)) continue;
    hints.set(newer.fingerprint, { signalId: signal.id, of: older.fingerprint });
  }
  return hints;
}

export type FoldGroup<T> = { finding: T; folded: T[] };

export function repoFold<T extends { fingerprint: string }>(
  rows: readonly T[],
  hints: ReadonlyMap<string, DuplicateHint>,
): FoldGroup<T>[] {
  const shown = new Map(rows.map((row) => [row.fingerprint, row]));
  const parentOf = new Map<string, string>();
  const parents = new Set<string>();
  for (const { fingerprint } of rows) {
    const of = hints.get(fingerprint)?.of;
    if (of === undefined || !shown.has(of) || parents.has(fingerprint) || parentOf.has(of)) continue;
    parentOf.set(fingerprint, of);
    parents.add(of);
  }
  const groups = new Map<string, FoldGroup<T>>();
  for (const row of rows) {
    const parent = shown.get(parentOf.get(row.fingerprint) ?? "") ?? row;
    const group = groups.get(parent.fingerprint) ?? { finding: parent, folded: [] };
    if (parent !== row) group.folded.push(row);
    groups.set(parent.fingerprint, group);
  }
  return [...groups.values()];
}

const rankOf = (severity: RepoFinding["severity"]) =>
  severity === null ? FINDING_SEVERITY_VALUES.length : FINDING_SEVERITY_VALUES.indexOf(severity);

export function repoFoldLabel({ finding, folded }: FoldGroup<Pick<RepoFinding, "severity">>): string {
  const count = `${folded.length} possible ${folded.length === 1 ? "duplicate" : "duplicates"}`;
  const worst = folded.toSorted((a, b) => rankOf(a.severity) - rankOf(b.severity))[0];
  return worst && rankOf(worst.severity) < rankOf(finding.severity) ? `${count}, up to ${worst.severity}` : count;
}
