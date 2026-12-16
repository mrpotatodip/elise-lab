import type { CrossCheckOutOfDateReasonValue } from "@repo/contracts/elise";
import type { NewerScan, StoredVerdict } from "#/modules/cross-check/types";

export const findingKey = (repoId: string, fingerprint: string) => `${repoId}:${fingerprint}`;

export const outOfDateReasonOf = (
  row: Pick<StoredVerdict, "commitsJson" | "judgedAt">,
  newer: readonly NewerScan[],
  lastRunAt: Date | undefined,
): CrossCheckOutOfDateReasonValue | null => {
  const newerScan = row.commitsJson.some((commit) =>
    newer.some(
      (scan) =>
        scan.repoId === commit.repoId &&
        scan.branch === commit.branch &&
        scan.commitSha !== commit.commit &&
        scan.createdAt > row.judgedAt,
    ),
  );
  if (newerScan) return "newer_scan";
  return lastRunAt !== undefined && lastRunAt > row.judgedAt ? "not_judged_again" : null;
};
