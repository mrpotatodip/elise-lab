import { and, asc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { tenantSourceAppInstalls } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { InstallRow } from "#/modules/source-app/types";

export const claimInstallEffect = (
  db: AppDbType,
  tenantId: string,
  installId: string,
): Effect.Effect<{ owner: string; created: boolean }, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [inserted] = await db
        .insert(tenantSourceAppInstalls)
        .values({ tenantId, installId })
        .onConflictDoNothing({ target: tenantSourceAppInstalls.installId })
        .returning({ tenantId: tenantSourceAppInstalls.tenantId });
      if (inserted) return { owner: inserted.tenantId, created: true };
      const [existing] = await db
        .select({ tenantId: tenantSourceAppInstalls.tenantId })
        .from(tenantSourceAppInstalls)
        .where(eq(tenantSourceAppInstalls.installId, installId));
      if (existing?.tenantId === tenantId) {
        await db
          .update(tenantSourceAppInstalls)
          .set({ uninstalledAt: null })
          .where(eq(tenantSourceAppInstalls.installId, installId));
      }
      return { owner: existing?.tenantId ?? "", created: false };
    },
    catch: toDbError,
  });

export const listInstallsEffect = (db: AppDbType, tenantId: string): Effect.Effect<InstallRow[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({
          installId: tenantSourceAppInstalls.installId,
          installedAt: tenantSourceAppInstalls.createdAt,
          uninstalledAt: tenantSourceAppInstalls.uninstalledAt,
        })
        .from(tenantSourceAppInstalls)
        .where(eq(tenantSourceAppInstalls.tenantId, tenantId))
        .orderBy(asc(tenantSourceAppInstalls.createdAt)),
    catch: toDbError,
  });

export const markUninstalledEffect = (db: AppDbType, installId: string, now: Date): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .update(tenantSourceAppInstalls)
        .set({ uninstalledAt: now })
        .where(and(eq(tenantSourceAppInstalls.installId, installId), isNull(tenantSourceAppInstalls.uninstalledAt)))
        .returning({ id: tenantSourceAppInstalls.id });
      return rows.length > 0;
    },
    catch: toDbError,
  });
