import { and, count, desc, eq, exists, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { Effect } from "effect";
import { partyPersons, scanFindings, scanRunnerJobs, scans, tenantRunners, tenants } from "@repo/db-elise";
import type { Runner, RunnerIdentity } from "@repo/contracts/elise";
import type { AppDbType, DbConnectType } from "#/lib/db-connection";
import { Forbidden, toDbError, type DbError } from "#/lib/effect-query";
import { actorPartyOf } from "#/modules/audit-trail";
import { liveScanStateSql } from "#/modules/scan-lifecycle";
import type { ListedRunner, NewRunner, PairingClaim } from "#/modules/runners/types";

type RunnerRow = { id: string; name: string; tenantId: string };

const identityOf = (db: DbConnectType, row: RunnerRow): Effect.Effect<RunnerIdentity, DbError> =>
  Effect.tryPromise({
    try: () => db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, row.tenantId)),
    catch: toDbError,
  }).pipe(
    Effect.map(([tenant]) => ({
      runnerId: row.id,
      name: row.name,
      accountId: row.tenantId,
      accountName: tenant?.name ?? "",
    })),
  );

export const identityOrNull = (db: DbConnectType, rows: RunnerRow[]): Effect.Effect<RunnerIdentity | null, DbError> => {
  const [row] = rows;
  return row ? identityOf(db, row) : Effect.succeed(null);
};

export const createRunnerEffect = (
  db: AppDbType,
  runner: NewRunner,
): Effect.Effect<{ id: string; name: string; expiresAt: string }, Forbidden | DbError> =>
  Effect.tryPromise({
    try: async () => {
      const createdBy = await actorPartyOf(db, runner.actorUserId);
      if (!createdBy) return null;
      const [row] = await db
        .insert(tenantRunners)
        .values({
          tenantId: runner.tenantId,
          name: runner.name,
          pairingCodeHash: runner.codeHash,
          pairingExpiresAt: runner.expiresAt,
          createdBy,
        })
        .returning({ id: tenantRunners.id, name: tenantRunners.name });
      return row ? { id: row.id, name: row.name, expiresAt: runner.expiresAt.toISOString() } : null;
    },
    catch: toDbError,
  }).pipe(
    Effect.flatMap((created) =>
      created ? Effect.succeed(created) : Effect.fail(new Forbidden({ message: "Forbidden" })),
    ),
  );

export const takenRunnerPlacesEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<number, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ taken: count() })
        .from(tenantRunners)
        .where(
          and(
            eq(tenantRunners.tenantId, tenantId),
            isNull(tenantRunners.revokedAt),
            or(isNotNull(tenantRunners.tokenHash), gt(tenantRunners.pairingExpiresAt, now)),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row.taken));

export const claimPairingEffect = (
  db: DbConnectType,
  claim: PairingClaim,
): Effect.Effect<RunnerIdentity | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenantRunners)
        .set({
          pairingCodeHash: null,
          pairingExpiresAt: null,
          tokenHash: claim.tokenHash,
          pairedAt: claim.now,
        })
        .where(
          and(
            eq(tenantRunners.pairingCodeHash, claim.codeHash),
            gt(tenantRunners.pairingExpiresAt, claim.now),
            isNull(tenantRunners.revokedAt),
          ),
        )
        .returning({ id: tenantRunners.id, name: tenantRunners.name, tenantId: tenantRunners.tenantId }),
    catch: toDbError,
  }).pipe(Effect.flatMap((rows) => identityOrNull(db, rows)));

export const listRunnersEffect = (
  db: AppDbType,
  tenantId: string,
  now: Date,
  callerUserId?: string,
): Effect.Effect<ListedRunner[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const callerParty = callerUserId === undefined ? null : await actorPartyOf(db, callerUserId);
      const rows = await db
        .select({ runner: tenantRunners, firstName: partyPersons.firstName, lastName: partyPersons.lastName })
        .from(tenantRunners)
        .leftJoin(partyPersons, eq(partyPersons.partyId, tenantRunners.createdBy))
        .where(and(eq(tenantRunners.tenantId, tenantId), isNull(tenantRunners.revokedAt)))
        .orderBy(desc(tenantRunners.createdAt));
      return { rows, callerParty };
    },
    catch: toDbError,
  }).pipe(
    Effect.map(({ rows, callerParty }) =>
      rows.map(({ runner: row, firstName, lastName }): ListedRunner => {
        const live = row.pairingExpiresAt !== null && row.pairingExpiresAt > now;
        const runner: Runner = {
          id: row.id,
          name: row.name,
          state: row.tokenHash !== null ? "connected" : live ? "waiting" : "expired",
          createdAt: row.createdAt.toISOString(),
          expiresAt: row.pairingExpiresAt?.toISOString() ?? null,
          pairedAt: row.pairedAt?.toISOString() ?? null,
          lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
          createdByName: firstName === null ? null : `${firstName} ${lastName}`.trim(),
          mine: callerParty !== null && row.createdBy === callerParty,
        };
        return { runner, tokenHash: row.tokenHash };
      }),
    ),
  );

export const findRunnerTokenHashEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
): Effect.Effect<{ tokenHash: string | null } | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ tokenHash: tenantRunners.tokenHash })
        .from(tenantRunners)
        .where(
          and(eq(tenantRunners.id, runnerId), eq(tenantRunners.tenantId, tenantId), isNull(tenantRunners.revokedAt)),
        ),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const removeRunnerEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
  now: Date,
): Effect.Effect<{ tokenHash: string | null } | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const revoked = db.$with("revoked").as(
        db
          .update(tenantRunners)
          .set({ revokedAt: now, pairingCodeHash: null, pairingExpiresAt: null })
          .where(
            and(eq(tenantRunners.id, runnerId), eq(tenantRunners.tenantId, tenantId), isNull(tenantRunners.revokedAt)),
          )
          .returning({ id: tenantRunners.id, tokenHash: tenantRunners.tokenHash }),
      );
      const cancelled = db.$with("cancelled").as(
        db
          .update(scanRunnerJobs)
          .set({ state: "cancelled", finishedAt: now })
          .where(
            and(
              eq(scanRunnerJobs.runnerId, runnerId),
              eq(scanRunnerJobs.tenantId, tenantId),
              eq(scanRunnerJobs.state, "claimed"),
              exists(db.select({ id: revoked.id }).from(revoked)),
            ),
          )
          .returning({ scanId: scanRunnerJobs.scanId }),
      );
      const stopped = db.$with("stopped").as(
        db
          .update(scans)
          .set({ status: "stopped", step: null, finishedAt: now, updatedAt: now })
          .where(
            and(
              eq(scans.tenantId, tenantId),
              liveScanStateSql(),
              inArray(scans.id, db.select({ scanId: cancelled.scanId }).from(cancelled)),
            ),
          )
          .returning({ id: scans.id }),
      );
      const cleared = db.$with("cleared").as(
        db
          .delete(scanFindings)
          .where(inArray(scanFindings.scanId, db.select({ id: stopped.id }).from(stopped)))
          .returning({ id: scanFindings.id }),
      );
      const [row] = await db
        .with(revoked, cancelled, stopped, cleared)
        .select({ tokenHash: revoked.tokenHash })
        .from(revoked);
      return row ?? null;
    },
    catch: toDbError,
  });

export const revokeRunnerByTokenEffect = (
  db: DbConnectType,
  tokenHash: string,
  now: Date,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenantRunners)
        .set({ revokedAt: now })
        .where(and(eq(tenantRunners.tokenHash, tokenHash), isNull(tenantRunners.revokedAt)))
        .returning({ id: tenantRunners.id }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

const liveTokenIs = (tokenHash: string) => and(eq(tenantRunners.tokenHash, tokenHash), isNull(tenantRunners.revokedAt));

const identityColumns = { id: tenantRunners.id, name: tenantRunners.name, tenantId: tenantRunners.tenantId };

export const findRunnerByTokenEffect = (
  db: DbConnectType,
  tokenHash: string,
): Effect.Effect<RunnerIdentity | null, DbError> =>
  Effect.tryPromise({
    try: () => db.select(identityColumns).from(tenantRunners).where(liveTokenIs(tokenHash)),
    catch: toDbError,
  }).pipe(Effect.flatMap((rows) => identityOrNull(db, rows)));
