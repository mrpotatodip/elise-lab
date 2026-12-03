import { and, asc, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { scanFindings, scanFindingTriage, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { DECIDED_PROBLEMS_STATUSES } from "#/modules/decided-problems/constants";
import type { HeldFinding } from "#/modules/scan-records/types";

export const heldFindingsEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  fingerprints: readonly string[],
): Effect.Effect<HeldFinding[], DbError> =>
  fingerprints.length === 0
    ? Effect.succeed([])
    : Effect.tryPromise({
        try: () =>
          db
            .select({
              fingerprint: scanFindings.fingerprint,
              fingerprintHmac: scanFindings.fingerprintHmac,
              findingId: scanFindings.findingId,
              file: scanFindings.file,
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
                inArray(scanFindings.fingerprint, [...fingerprints]),
              ),
            )
            .orderBy(asc(scanFindings.createdAt), asc(scanFindings.id)),
        catch: toDbError,
      });
