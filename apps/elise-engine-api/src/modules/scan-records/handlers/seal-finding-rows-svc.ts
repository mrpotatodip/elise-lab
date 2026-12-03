import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { heldFindingsEffect, legacyFingerprintsEffect } from "#/modules/scan-records/queries";
import type { NewFindingRow } from "#/modules/scan-records/types";
import { identifiedRowsOf } from "#/modules/scan-records/utils";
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
      rows.map((row) => row.findingId),
    );
    const legacy = yield* legacyFingerprintsEffect(
      db,
      tenantId,
      repoId,
      rows.map((row) => row.fingerprint),
    );
    return yield* Effect.tryPromise({
      try: async () => {
        const identified = await identifiedRowsOf(sealer, rows, held, legacy);
        return Promise.all(identified.map((row) => sealFindingText(sealer, row)));
      },
      catch: toExternalError,
    });
  });
