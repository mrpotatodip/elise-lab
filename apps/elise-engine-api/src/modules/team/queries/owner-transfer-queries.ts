import { and, eq, gt, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { findTenantRole, partyRoles, tenantOwnerTransfers, tenants, type TTenantOwnerTransfer } from "@repo/db-elise";
import {
  TENANT_ADMIN_ROLE_KEY,
  type OwnerTransfer,
  type OwnerTransferEnded,
  type OwnerTransferRead,
  type OwnerTransferResolutionValue,
} from "@repo/contracts/elise";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import { Forbidden, Invalid, NotFound, toDbError, type DbError } from "#/lib/effect-query";
import { accountOwnerEffect, requireAccountOwnerEffect } from "#/modules/account-owner";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import {
  TEAM_MEMBER_NOT_FOUND,
  TEAM_TRANSFER_NONE_WAITING,
  TEAM_TRANSFER_NOT_FOUND,
  TEAM_TRANSFER_SELF,
} from "#/modules/team/constants";

type Tx = Parameters<Parameters<AppTxDbType["transaction"]>[0]>[0];
type TransferFailure = NotFound | Invalid | Forbidden;
type Outcome<A> = { ok: true; value: A } | { ok: false; failure: TransferFailure };

const done = <A>(value: A): Outcome<A> => ({ ok: true, value });
const stop = (failure: TransferFailure): Outcome<never> => ({ ok: false, failure });

const settle = <A>(run: () => Promise<Outcome<A>>): Effect.Effect<A, TransferFailure | DbError> =>
  Effect.tryPromise({ try: run, catch: toDbError }).pipe(
    Effect.flatMap((outcome) => (outcome.ok ? Effect.succeed(outcome.value) : Effect.fail(outcome.failure))),
  );

const waitingOf = (tx: Tx, tenantId: string) =>
  tx
    .select()
    .from(tenantOwnerTransfers)
    .where(and(eq(tenantOwnerTransfers.tenantId, tenantId), isNull(tenantOwnerTransfers.resolution)))
    .then(([row]) => row);

const resolveTransfer = async (
  tx: Tx,
  transfer: TTenantOwnerTransfer,
  resolution: OwnerTransferResolutionValue,
  step: { now: Date; actorPartyId: string; subjectId: string; roleChanged?: boolean },
) => {
  await tx
    .update(tenantOwnerTransfers)
    .set({ resolution, resolvedAt: step.now })
    .where(eq(tenantOwnerTransfers.id, transfer.id));
  await insertAuditEntry(tx, {
    actorPartyId: step.actorPartyId,
    action: `team.owner_transfer.${resolution}`,
    subjectId: step.subjectId,
    tenantId: transfer.tenantId,
    after: { fromPartyId: transfer.fromPartyId, toPartyId: transfer.toPartyId, roleChanged: step.roleChanged },
  });
};

const roleIdOf = (tx: Tx, tenantId: string, partyId: string) =>
  tx
    .select({ roleId: partyRoles.roleId })
    .from(partyRoles)
    .where(and(eq(partyRoles.tenantId, tenantId), eq(partyRoles.partyId, partyId)))
    .then(([row]) => row?.roleId);

const shown = (transfer: Pick<TTenantOwnerTransfer, "id" | "toPartyId" | "expiresAt">): OwnerTransfer => ({
  id: transfer.id,
  toPartyId: transfer.toPartyId,
  expiresAt: transfer.expiresAt.toISOString(),
});

export const waitingOwnerTransferEffect = (
  db: AppDbType,
  tenantId: string,
  callerUserId: string | undefined,
  now: Date,
): Effect.Effect<OwnerTransferRead, DbError> =>
  Effect.gen(function* () {
    const owner = yield* accountOwnerEffect(db, tenantId, callerUserId);
    const ownerTransfer = yield* Effect.tryPromise({
      try: async () => {
        if (!callerUserId) return null;
        const [waiting] = await db
          .select()
          .from(tenantOwnerTransfers)
          .where(
            and(
              eq(tenantOwnerTransfers.tenantId, tenantId),
              isNull(tenantOwnerTransfers.resolution),
              gt(tenantOwnerTransfers.expiresAt, now),
            ),
          );
        if (!waiting) return null;
        const forCaller = waiting.toPartyId === (await actorPartyOf(db, callerUserId));
        return forCaller || owner?.isCaller ? { ...shown(waiting), forCaller } : null;
      },
      catch: toDbError,
    });
    return { owner, ownerTransfer };
  });

export const startOwnerTransferEffect = (
  db: AppTxDbType,
  input: { tenantId: string; actorUserId: string; toPartyId: string; now: Date; expiresAt: Date },
): Effect.Effect<OwnerTransfer, TransferFailure | DbError> =>
  Effect.gen(function* () {
    const { tenantId, actorUserId, toPartyId, now, expiresAt } = input;
    yield* requireAccountOwnerEffect(db, tenantId, actorUserId);
    return yield* settle(() =>
      db.transaction(async (tx) => {
        const actorPartyId = await actorPartyOf(tx, actorUserId);
        if (!actorPartyId) return stop(new Forbidden({ message: "Forbidden" }));
        if (toPartyId === actorPartyId) return stop(new Invalid({ message: TEAM_TRANSFER_SELF }));
        if (!(await roleIdOf(tx, tenantId, toPartyId))) return stop(new NotFound({ message: TEAM_MEMBER_NOT_FOUND }));
        const old = await waitingOf(tx, tenantId);
        if (old) {
          await resolveTransfer(tx, old, old.expiresAt <= now ? "expired" : "replaced", {
            now,
            actorPartyId,
            subjectId: old.toPartyId,
          });
        }
        const [created] = await tx
          .insert(tenantOwnerTransfers)
          .values({ tenantId, fromPartyId: actorPartyId, toPartyId, expiresAt })
          .returning();
        await insertAuditEntry(tx, {
          actorPartyId,
          action: "team.owner_transfer.started",
          subjectId: toPartyId,
          tenantId,
          after: { fromPartyId: actorPartyId, toPartyId },
        });
        return done(shown(created));
      }),
    );
  });

export const cancelOwnerTransferEffect = (
  db: AppTxDbType,
  input: { tenantId: string; actorUserId: string; now: Date },
): Effect.Effect<OwnerTransferEnded, TransferFailure | DbError> =>
  Effect.gen(function* () {
    const { tenantId, actorUserId, now } = input;
    yield* requireAccountOwnerEffect(db, tenantId, actorUserId);
    return yield* settle(() =>
      db.transaction(async (tx) => {
        const actorPartyId = await actorPartyOf(tx, actorUserId);
        if (!actorPartyId) return stop(new Forbidden({ message: "Forbidden" }));
        const waiting = await waitingOf(tx, tenantId);
        if (!waiting) return stop(new NotFound({ message: TEAM_TRANSFER_NONE_WAITING }));
        if (waiting.expiresAt <= now) return stop(new NotFound({ message: TEAM_TRANSFER_NONE_WAITING }));
        await resolveTransfer(tx, waiting, "cancelled", { now, actorPartyId, subjectId: waiting.toPartyId });
        return done({ id: waiting.id });
      }),
    );
  });

export const answerOwnerTransferEffect = (
  db: AppTxDbType,
  input: { tenantId: string; userId: string; accept: boolean; now: Date },
): Effect.Effect<OwnerTransferEnded, TransferFailure | DbError> =>
  settle(() =>
    db.transaction(async (tx) => {
      const { tenantId, userId, accept, now } = input;
      const partyId = await actorPartyOf(tx, userId);
      const waiting = await waitingOf(tx, tenantId);
      if (!partyId || !waiting || waiting.toPartyId !== partyId) {
        return stop(new NotFound({ message: TEAM_TRANSFER_NOT_FOUND }));
      }
      if (waiting.expiresAt <= now) return stop(new NotFound({ message: TEAM_TRANSFER_NOT_FOUND }));
      const step = { now, actorPartyId: partyId, subjectId: partyId };
      if (!accept) {
        await resolveTransfer(tx, waiting, "declined", step);
        return done({ id: waiting.id });
      }
      const held = await roleIdOf(tx, tenantId, partyId);
      const admin = await findTenantRole(tx, tenantId, TENANT_ADMIN_ROLE_KEY);
      if (!held || !admin) return stop(new NotFound({ message: TEAM_TRANSFER_NOT_FOUND }));
      const roleChanged = held !== admin.id;
      await tx.update(tenants).set({ ownerPartyId: partyId }).where(eq(tenants.id, tenantId));
      if (roleChanged) {
        await tx
          .update(partyRoles)
          .set({ roleId: admin.id })
          .where(and(eq(partyRoles.tenantId, tenantId), eq(partyRoles.partyId, partyId)));
      }
      await resolveTransfer(tx, waiting, "accepted", { ...step, roleChanged });
      return done({ id: waiting.id });
    }),
  );
