import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { authTwoFactor, authVerification } from "@repo/db-elise/schema";
import type { PoolDbType } from "#/lib/db-connection";

export const TWO_FACTOR_MAX_FAILURES = 5;
export const TWO_FACTOR_LOCK_SECONDS = 15 * 60;

const LOCK_FRESH_SECONDS = 10;
const windowIdentifier = (userId: string) => `two-factor-window:${userId}`;
const lockEndsAt = () => new Date(Date.now() + TWO_FACTOR_LOCK_SECONDS * 1000);
const unlockedLogin = (userId: string) =>
  and(
    eq(authTwoFactor.userId, userId),
    or(isNull(authTwoFactor.lockedUntil), lte(authTwoFactor.lockedUntil, new Date())),
  );

export const claimFailureWindow = (db: PoolDbType, userId: string) =>
  db.transaction(async (tx) => {
    const identifier = windowIdentifier(userId);
    const expiresAt = lockEndsAt();
    const [opened] = await tx
      .insert(authVerification)
      .values({ id: identifier, identifier, value: "failures", expiresAt })
      .onConflictDoUpdate({
        target: authVerification.id,
        set: { expiresAt },
        setWhere: lte(authVerification.expiresAt, new Date()),
      })
      .returning({ id: authVerification.id });
    if (opened) await tx.update(authTwoFactor).set({ failedVerificationCount: 0 }).where(unlockedLogin(userId));
  });

export const countSignedInAttempt = async (db: PoolDbType, userId: string) => {
  const count = sql<number>`case when ${authTwoFactor.lockedUntil} is null then ${authTwoFactor.failedVerificationCount} + 1 else 1 end`;
  const [counted] = await db
    .update(authTwoFactor)
    .set({
      failedVerificationCount: count,
      lockedUntil: sql`case when ${count} >= ${TWO_FACTOR_MAX_FAILURES} then ${lockEndsAt().toISOString()}::timestamptz end`,
    })
    .where(unlockedLogin(userId))
    .returning({ id: authTwoFactor.id });
  return counted !== undefined;
};

export const clearFailures = async (db: PoolDbType, userId: string) => {
  await db.delete(authVerification).where(eq(authVerification.identifier, windowIdentifier(userId)));
  await db
    .update(authTwoFactor)
    .set({ failedVerificationCount: 0, lockedUntil: null })
    .where(eq(authTwoFactor.userId, userId));
};

export const lockJustBegan = async (db: PoolDbType, userId: string) => {
  const [row] = await db
    .select({ lockedUntil: authTwoFactor.lockedUntil })
    .from(authTwoFactor)
    .where(eq(authTwoFactor.userId, userId));
  return row?.lockedUntil
    ? row.lockedUntil.getTime() - Date.now() > (TWO_FACTOR_LOCK_SECONDS - LOCK_FRESH_SECONDS) * 1000
    : false;
};
