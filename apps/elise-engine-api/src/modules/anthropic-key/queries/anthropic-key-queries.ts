import { eq } from "drizzle-orm";
import { Data, Effect } from "effect";
import { tenantAnthropicKeys } from "@repo/db-elise";
import type { AnthropicKey } from "@repo/contracts/elise";
import type { AppDbType, DbConnectType } from "#/lib/db-connection";
import { Forbidden, toDbError, type DbError } from "#/lib/effect-query";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";

const PLATFORM_KEY: AnthropicKey = { source: "platform", lastFour: null, updatedAt: null };

export const findAnthropicKeyEffect = (db: AppDbType, tenantId: string): Effect.Effect<AnthropicKey, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [row] = await db
        .select({ lastFour: tenantAnthropicKeys.lastFour, updatedAt: tenantAnthropicKeys.updatedAt })
        .from(tenantAnthropicKeys)
        .where(eq(tenantAnthropicKeys.tenantId, tenantId));
      return row
        ? { source: "account" as const, lastFour: row.lastFour, updatedAt: row.updatedAt.toISOString() }
        : PLATFORM_KEY;
    },
    catch: toDbError,
  });

export const findSealedKeyEffect = (db: DbConnectType, tenantId: string): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [row] = await db
        .select({ sealedKey: tenantAnthropicKeys.sealedKey })
        .from(tenantAnthropicKeys)
        .where(eq(tenantAnthropicKeys.tenantId, tenantId));
      return row?.sealedKey ?? null;
    },
    catch: toDbError,
  });

class Refused extends Data.TaggedError("Refused")<{ failure: Forbidden }> {}

const classify = (cause: unknown): Forbidden | DbError => (cause instanceof Refused ? cause.failure : toDbError(cause));

export const saveAnthropicKeyEffect = (
  db: AppDbType,
  tenantId: string,
  userId: string,
  sealedKey: string,
  lastFour: string,
): Effect.Effect<AnthropicKey, Forbidden | DbError> =>
  Effect.tryPromise({
    try: async () => {
      const actorPartyId = await actorPartyOf(db, userId);
      if (!actorPartyId) throw new Refused({ failure: new Forbidden({ message: "Forbidden" }) });
      const [row] = await db
        .insert(tenantAnthropicKeys)
        .values({ tenantId, sealedKey, lastFour, updatedBy: actorPartyId })
        .onConflictDoUpdate({
          target: tenantAnthropicKeys.tenantId,
          set: { sealedKey, lastFour, updatedBy: actorPartyId },
        })
        .returning({ updatedAt: tenantAnthropicKeys.updatedAt });
      await insertAuditEntry(db, {
        actorPartyId,
        action: "anthropic.key.set",
        subjectId: tenantId,
        tenantId,
        after: { lastFour },
      });
      return { source: "account" as const, lastFour, updatedAt: row.updatedAt.toISOString() };
    },
    catch: classify,
  });

export const removeAnthropicKeyEffect = (
  db: AppDbType,
  tenantId: string,
  userId: string,
): Effect.Effect<{ key: AnthropicKey; removed: boolean }, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [removed] = await db
        .delete(tenantAnthropicKeys)
        .where(eq(tenantAnthropicKeys.tenantId, tenantId))
        .returning({ lastFour: tenantAnthropicKeys.lastFour });
      if (removed) {
        const actorPartyId = await actorPartyOf(db, userId);
        await insertAuditEntry(db, {
          actorPartyId,
          action: "anthropic.key.removed",
          subjectId: tenantId,
          tenantId,
          before: { lastFour: removed.lastFour },
        });
      }
      return { key: PLATFORM_KEY, removed: removed !== undefined };
    },
    catch: toDbError,
  });
