import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { findFingerprintsSeenBeforeEffect, heldFindingsEffect } from "#/modules/scan-records/queries";
import type { NewFindingRow, ReportedFindingRow } from "#/modules/scan-records/types";
import { identifiedRowsOf, withOrigin } from "#/modules/scan-records/utils";
import { sealFindingText, type Sealer } from "#/modules/sealed-data";

export const sealFindingRowsSvc = (
  db: AppDbType,
  sealer: Sealer,
  tenantId: string,
  repoId: string,
  scanId: string,
  rows: readonly ReportedFindingRow[],
): Effect.Effect<NewFindingRow[], DbError | ExternalError> =>
  Effect.gen(function* () {
    const held = yield* heldFindingsEffect(
      db,
      tenantId,
      repoId,
      rows.flatMap((row) => [row.findingId, row.fingerprint]),
    );
    const identified = yield* Effect.tryPromise({
      try: () => identifiedRowsOf(sealer, rows, held),
      catch: toExternalError,
    });
    const seen = yield* findFingerprintsSeenBeforeEffect(
      db,
      tenantId,
      repoId,
      scanId,
      identified.map((row) => row.fingerprint),
    );
    return yield* Effect.tryPromise({
      try: () => Promise.all(identified.map((row) => sealFindingText(sealer, withOrigin(row, seen)))),
      catch: toExternalError,
    });
  });
