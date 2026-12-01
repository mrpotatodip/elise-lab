import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { tenantCreditLedger, tenants } from "@repo/db-elise/schema";
import type { AppDbType, AppTxDbType, DbConnectType, PoolDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { HoldResult, RenewResult, SettleResult } from "#/modules/credit/types";
import type { Sealer } from "#/modules/sealed-data";
import { renewalGrantOf, roundUsd } from "#/modules/credit/utils";

const sumOf = (tenantId: string) =>
  sql<string>`coalesce((select sum(${tenantCreditLedger.amountUsd}) from ${tenantCreditLedger} where ${tenantCreditLedger.tenantId} = ${tenantId}), 0)`;

export const balanceEffect = (db: AppDbType, tenantId: string): Effect.Effect<number, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [row] = await db
        .select({ balance: sumOf(tenantId) })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      return Number(row?.balance ?? 0);
    },
    catch: toDbError,
  });

const lockedBalanceOf = async (tx: AppDbType, tenantId: string): Promise<number> => {
  const [row] = await tx
    .select({ balance: sumOf(tenantId) })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .for("update");
  return Number(row?.balance ?? 0);
};

export const holdCreditEffect = (
  db: AppTxDbType,
  input: { tenantId: string; scanId: string; holdUsd: number },
): Effect.Effect<HoldResult, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.transaction(async (tx) => {
        const balanceUsd = await lockedBalanceOf(tx, input.tenantId);
        const [existing] = await tx
          .select({ id: tenantCreditLedger.id })
          .from(tenantCreditLedger)
          .where(and(eq(tenantCreditLedger.scanId, input.scanId), eq(tenantCreditLedger.kind, "scan_hold")));
        if (existing) return { held: true, balanceUsd };
        if (balanceUsd < input.holdUsd) return { held: false, balanceUsd };
        await tx.insert(tenantCreditLedger).values({
          tenantId: input.tenantId,
          kind: "scan_hold",
          amountUsd: (-input.holdUsd).toFixed(4),
          scanId: input.scanId,
        });
        return { held: true, balanceUsd: roundUsd(balanceUsd - input.holdUsd) };
      }),
    catch: toDbError,
  });

export const settleCreditEffect = (
  db: AppTxDbType,
  input: { tenantId: string; scanId: string; chargeUsd: number },
): Effect.Effect<SettleResult, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.transaction(async (tx) => {
        await lockedBalanceOf(tx, input.tenantId);
        const [hold] = await tx
          .select({ amount: tenantCreditLedger.amountUsd })
          .from(tenantCreditLedger)
          .where(and(eq(tenantCreditLedger.scanId, input.scanId), eq(tenantCreditLedger.kind, "scan_hold")));
        if (!hold) return { settled: false, chargeUsd: 0 };
        const inserted = await tx
          .insert(tenantCreditLedger)
          .values({
            tenantId: input.tenantId,
            kind: "scan_settle",
            amountUsd: roundUsd(-Number(hold.amount) - input.chargeUsd).toFixed(4),
            scanId: input.scanId,
          })
          .onConflictDoNothing()
          .returning({ id: tenantCreditLedger.id });
        return { settled: inserted.length > 0, chargeUsd: input.chargeUsd };
      }),
    catch: toDbError,
  });

type LedgerNote = { note?: undefined; sealer?: undefined } | { note: string; sealer: Sealer };

const sealedNoteOf = (input: LedgerNote): Promise<string | null> =>
  input.note === undefined ? Promise.resolve(null) : input.sealer.text(input.note);

export const addTopupEffect = (
  db: DbConnectType,
  input: { tenantId: string; amountUsd: number; idempotencyKey: string } & LedgerNote,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const inserted = await db
        .insert(tenantCreditLedger)
        .values({
          tenantId: input.tenantId,
          kind: "topup",
          amountUsd: input.amountUsd.toFixed(4),
          idempotencyKey: input.idempotencyKey,
          note: await sealedNoteOf(input),
        })
        .onConflictDoNothing()
        .returning({ id: tenantCreditLedger.id });
      return inserted.length > 0;
    },
    catch: toDbError,
  });

export const renewCreditEffect = (
  db: PoolDbType,
  input: { tenantId: string; grantUsd: number; capUsd: number | null; idempotencyKey: string } & LedgerNote,
): Effect.Effect<RenewResult, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const note = await sealedNoteOf(input);
      return db.transaction(async (tx) => {
        const balanceUsd = await lockedBalanceOf(tx, input.tenantId);
        const [existing] = await tx
          .select({ id: tenantCreditLedger.id })
          .from(tenantCreditLedger)
          .where(
            and(
              eq(tenantCreditLedger.tenantId, input.tenantId),
              eq(tenantCreditLedger.idempotencyKey, input.idempotencyKey),
            ),
          );
        if (existing) return { grantedUsd: 0, duplicate: true };
        const grantedUsd = renewalGrantOf(balanceUsd, input.grantUsd, input.capUsd);
        await tx.insert(tenantCreditLedger).values({
          tenantId: input.tenantId,
          kind: "grant",
          amountUsd: grantedUsd.toFixed(4),
          idempotencyKey: input.idempotencyKey,
          note,
        });
        return { grantedUsd, duplicate: false };
      });
    },
    catch: toDbError,
  });
