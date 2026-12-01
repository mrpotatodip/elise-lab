import type { Effect } from "effect";
import type { DbError } from "#/lib/effect-query";

export type SettlementInput = { status: "succeeded" | "failed"; costUsd: number | null; markup: number };

export type Settlement = { ok: true; chargeUsd: number } | { ok: false; reason: "missing_cost" };

export type HoldResult = { held: boolean; balanceUsd: number };

export type HoldCredit = (scanId: string, holdUsd: number) => Effect.Effect<HoldResult, DbError>;
export type SettleResult = { settled: boolean; chargeUsd: number };

export type ReleaseCredit = (scanId: string) => Effect.Effect<SettleResult, DbError>;
export type RenewResult = { grantedUsd: number; duplicate: boolean };
