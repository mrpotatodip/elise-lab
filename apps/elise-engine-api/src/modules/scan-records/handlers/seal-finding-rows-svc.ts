import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { findFingerprintsSeenBeforeEffect, heldFindingsEffect } from "#/modules/scan-records/queries";
import type { IdentifiedFindingRow, NewFindingRow, ReportedFindingRow } from "#/modules/scan-records/types";
import { identifiedRowsOf, withOrigin } from "#/modules/scan-records/utils";
import { sealFindingText, type Sealer } from "#/modules/sealed-data";

export const sealFindingRowsSvc = (
  db: AppDbType,
  sealer: Sealer,
  tenantId: string,
  repoId: string,
  scanId: string,
  reported: readonly IdentifiedFindingRow[],
): Effect.Effect<NewFindingRow[], DbError | ExternalError> =>
  Effect.gen(function* () {
    const rows: ReportedFindingRow[] = yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          reported.map(async ({ identityKey, codeText, ...row }) => ({
            ...row,
            identityHmac: identityKey ? await sealer.fingerprint(identityKey) : null,
            codeHmac: codeText ? await sealer.fingerprint(codeText) : null,
          })),
        ),
      catch: toExternalError,
    });
    const held = yield* heldFindingsEffect(
      db,
      tenantId,
      repoId,
      rows.flatMap((row) => [row.findingId, row.fingerprint]),
      rows.flatMap((row) => (row.identityHmac ? [row.identityHmac] : [])),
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
