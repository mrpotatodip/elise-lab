import { Effect } from "effect";
import type { HandoverFile } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError } from "#/lib/effect-query";
import { checkedScansEffect } from "#/modules/checked-statuses/queries";
import { checkedStatusesHandover, entriesOfFile } from "#/modules/checked-statuses/utils";
import type { PreviousMapStore } from "#/modules/previous-map";
import { unsealerEffect } from "#/modules/sealed-data";

export const checkedStatusesFilesSvc = (
  db: AppDbType,
  store: PreviousMapStore,
  tenantId: string,
  scanId: string,
  masterKey?: string,
): Effect.Effect<HandoverFile[], DbError> =>
  Effect.gen(function* () {
    const earlier = yield* checkedScansEffect(db, tenantId, scanId);
    if (earlier.length === 0) return [];
    const unsealer = yield* unsealerEffect(db, masterKey, tenantId);
    const read = (key: string) =>
      Effect.tryPromise({ try: () => store.read(key, unsealer), catch: toExternalError }).pipe(
        Effect.orElseSucceed((): string | null => null),
      );
    const scans = yield* Effect.forEach(earlier, ({ r2Key, ...scan }) =>
      read(r2Key).pipe(Effect.map((text) => ({ ...scan, entries: entriesOfFile(text) }))),
    );
    return checkedStatusesHandover(scans);
  });
