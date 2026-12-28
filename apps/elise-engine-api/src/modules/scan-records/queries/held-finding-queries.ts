import { and, asc, eq, inArray, lt, or } from "drizzle-orm";
import { Effect } from "effect";
import { scanFindings, scanFindingTriage, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { DECIDED_PROBLEMS_STATUSES } from "#/modules/decided-problems/constants";
import type { HeldFinding } from "#/modules/scan-records/types";

const startOf = (db: AppDbType, tenantId: string, scanId: string) =>
  db
    .select({ createdAt: scans.createdAt })
    .from(scans)
    .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId)));

export const findFingerprintsSeenBeforeEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  scanId: string,
  fingerprints: readonly string[],
): Effect.Effect<Set<string>, DbError> =>
  fingerprints.length === 0
    ? Effect.succeed(new Set<string>())
    : Effect.tryPromise({
        try: () =>
          db
            .selectDistinct({ fingerprint: scanFindings.fingerprint })
            .from(scanFindings)
            .innerJoin(scans, eq(scans.id, scanFindings.scanId))
            .where(
              and(
                eq(scanFindings.tenantId, tenantId),
                eq(scans.repoId, repoId),
                eq(scans.status, "succeeded"),
                lt(scans.createdAt, startOf(db, tenantId, scanId)),
                inArray(scanFindings.fingerprint, [...fingerprints]),
              ),
            )
            .then((rows) => new Set(rows.map((row) => row.fingerprint))),
        catch: toDbError,
      });

export const heldFindingsEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  fingerprints: readonly string[],
  identityHmacs: readonly string[] = [],
): Effect.Effect<HeldFinding[], DbError> =>
  fingerprints.length === 0
    ? Effect.succeed([])
    : Effect.tryPromise({
        try: () =>
          db
            .select({
              fingerprint: scanFindings.fingerprint,
              fingerprintHmac: scanFindings.fingerprintHmac,
              earlierFingerprint: scanFindings.earlierFingerprint,
              findingId: scanFindings.findingId,
              file: scanFindings.file,
              evidenceFilesJson: scanFindings.evidenceFilesJson,
              identityHmac: scanFindings.identityHmac,
              codeHmac: scanFindings.codeHmac,
              decision: scanFindingTriage.status,
            })
            .from(scanFindings)
            .innerJoin(scans, eq(scans.id, scanFindings.scanId))
            .leftJoin(
              scanFindingTriage,
              and(
                eq(scanFindingTriage.tenantId, scanFindings.tenantId),
                eq(scanFindingTriage.repoId, scans.repoId),
                eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
                inArray(scanFindingTriage.status, [...DECIDED_PROBLEMS_STATUSES]),
              ),
            )
            .where(
              and(
                eq(scanFindings.tenantId, tenantId),
                eq(scans.repoId, repoId),
                or(
                  inArray(scanFindings.fingerprint, [...fingerprints]),
                  identityHmacs.length === 0 ? undefined : inArray(scanFindings.identityHmac, [...identityHmacs]),
                ),
              ),
            )
            .orderBy(asc(scanFindings.createdAt), asc(scanFindings.id)),
        catch: toDbError,
      });
