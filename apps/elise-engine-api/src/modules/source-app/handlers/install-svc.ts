import { Effect } from "effect";
import {
  SourceAppInstallationEventSchema,
  type SourceAppInstallationEvent,
  type SourceAppInstalls,
} from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { Conflict, Invalid, type DbError, type ExternalError } from "#/lib/effect-query";
import { SOURCE_APP_INSTALL_TAKEN } from "#/modules/source-app/constants";
import { claimInstallEffect, listInstallsEffect, markUninstalledEffect } from "#/modules/source-app/queries";
import type { SourceAppGateway } from "#/modules/source-app/types";

export const installSourceAppSvc = (
  db: AppDbType,
  gateway: SourceAppGateway,
  accountId: string,
  code: string,
): Effect.Effect<{ installId: string; created: boolean }, Conflict | Invalid | ExternalError | DbError> =>
  Effect.gen(function* () {
    const { installId } = yield* gateway.redeemSetupCode(code);
    const claim = yield* claimInstallEffect(db, accountId, installId);
    if (claim.owner !== accountId) return yield* new Conflict({ message: SOURCE_APP_INSTALL_TAKEN });
    return { installId, created: claim.created };
  });

export const listSourceAppInstallsSvc = (db: AppDbType, accountId: string): Effect.Effect<SourceAppInstalls, DbError> =>
  listInstallsEffect(db, accountId).pipe(
    Effect.map((rows) => ({
      installs: rows.map((row) => ({
        installId: row.installId,
        installedAt: row.installedAt.toISOString(),
        uninstalledAt: row.uninstalledAt?.toISOString() ?? null,
      })),
    })),
  );

export const parseInstallationEventSvc = (rawBody: string): Effect.Effect<SourceAppInstallationEvent | null> =>
  Effect.try({
    try: () => SourceAppInstallationEventSchema.parse(JSON.parse(rawBody)),
    catch: () => new Invalid({ message: "The event is not an installation event" }),
  }).pipe(Effect.catchTag("Invalid", () => Effect.succeed(null)));

export const handleInstallationEventSvc = (
  db: AppDbType,
  event: SourceAppInstallationEvent,
  now: Date,
): Effect.Effect<{ handled: boolean }, DbError> =>
  event.action === "deleted"
    ? markUninstalledEffect(db, event.installation.id, now).pipe(Effect.map((handled) => ({ handled })))
    : Effect.succeed({ handled: false });
