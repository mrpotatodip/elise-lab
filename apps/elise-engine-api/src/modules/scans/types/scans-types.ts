import type { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import type { DbError, ExternalError, Invalid } from "#/lib/effect-query";
import type { ScanArchiveLink } from "#/modules/archives/queries";
import type { ScanParams } from "#/schemas";
import type { AppDeps, Bindings } from "#/types/variables";

// -----
// Service inputs
// -----
export type CreateScanEnv = Pick<
  Bindings,
  | "SCAN_WORKFLOW_FULL"
  | "MODEL"
  | "EFFORT"
  | "MAX_BUDGET_FULL_USD"
  | "MAX_ACTIVE_SCANS"
  | "MAX_ACTIVE_FULL_SCANS"
  | "MONTHLY_BUDGET_USD"
  | "BUDGET_ALLOWANCE_USD"
  | "BILLING_ENFORCED"
  | "FREE_PLAN"
>;
export type DetailScanEnv = Pick<Bindings, "SCAN_WORKFLOW_FULL">;
export type SubmitScanDeps = Pick<
  AppDeps,
  | "cloudScansOffered"
  | "scanRepo"
  | "monthSpend"
  | "startTrial"
  | "holdCredit"
  | "releaseCredit"
  | "connectedRunnerSources"
  | "linkArchive"
>;

export type RunnerSources = (runnerId: string) => Effect.Effect<string[] | null, DbError>;

export type LinkArchive = (link: ScanArchiveLink) => Effect.Effect<void, Invalid | DbError>;

export type StarterIsAdmin = Effect.Effect<boolean, ExternalError>;

export type QueuedScan = { params: ScanParams; holdUsd: number };
export type SettleStopped = (input: {
  accountId: string;
  scanId: string;
  usage: ScanUsage | null;
}) => Effect.Effect<unknown, DbError>;
