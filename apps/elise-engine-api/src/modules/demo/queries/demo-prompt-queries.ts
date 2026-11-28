import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { tenants } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";

export const demoPromptAnsweredEffect = (db: AppDbType, tenantId: string): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: tenants.id })
        .from(tenants)
        .where(and(eq(tenants.id, tenantId), isNotNull(tenants.demoPromptAnsweredAt))),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const answerDemoPromptEffect = (db: AppDbType, tenantId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenants)
        .set({ demoPromptAnsweredAt: new Date() })
        .where(and(eq(tenants.id, tenantId), isNull(tenants.demoPromptAnsweredAt))),
    catch: toDbError,
  }).pipe(Effect.asVoid);
