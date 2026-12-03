import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { fingerprintsOfEarlierScansEffect, heldFindingsEffect } from "#/modules/scan-records/queries";
import type { NewFindingRow } from "#/modules/scan-records/types";
import { identifiedRowsOf, withOrigin } from "#/modules/scan-records/utils";
import { sealFindingText, type Sealer } from "#/modules/sealed-data";

export const sealFindingRowsSvc = (
  db: AppDbType,
  sealer: Sealer,
  tenantId: string,
  repoId: string,
  rows: readonly NewFindingRow[],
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
    const seen = yield* fingerprintsOfEarlierScansEffect(
      db,
      tenantId,
      repoId,
      identified[0]?.scanId ?? "",
      identified.map((row) => row.fingerprint),
    );
    return yield* Effect.tryPromise({
      try: () => Promise.all(identified.map((row) => sealFindingText(sealer, withOrigin(row, seen)))),
      catch: toExternalError,
    });
  });
