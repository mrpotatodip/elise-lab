import {
  FREE_LIMIT_CODES,
  FREE_REPOS_MAX,
  FREE_RUNNERS_MAX,
  FREE_START_CODES,
  type FreeKeep,
  type FreeScans,
} from "@repo/contracts/elise";
import {
  BILLING_FREE_DAILY_START_LIMIT_MESSAGE,
  BILLING_FREE_NOT_PICKED_MESSAGE,
  BILLING_FREE_PAUSED_MESSAGE,
  BILLING_FREE_PICK_NEEDED_MESSAGE,
  BILLING_FREE_SCAN_LIMIT_MESSAGE,
  BILLING_FREE_SCANS_A_MONTH,
  BILLING_FREE_STARTS_A_DAY,
} from "#/modules/billing/constants";
import type { FreeBlock, FreeHeld, FreeUse, PlanState } from "#/modules/billing/types";
import type { Bindings } from "#/types/variables";

export const isOnFree = (
  env: Pick<Bindings, "FREE_PLAN">,
  plan: Pick<PlanState, "status" | "trialEndsAt"> | null,
): boolean =>
  env.FREE_PLAN === "true" &&
  (plan === null || plan.trialEndsAt !== undefined || plan.status === "canceled" || plan.status === "incomplete");

export const effectivePlanOf = (env: Pick<Bindings, "FREE_PLAN">, plan: PlanState | null) => {
  const onFree = isOnFree(env, plan);
  return { onFree, plan: onFree ? null : plan };
};

export const freeWindowOf = (now: Date) => {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return {
    monthStart: new Date(Date.UTC(year, month, 1)),
    dayStart: new Date(Date.UTC(year, month, now.getUTCDate())),
    resetsAt: new Date(Date.UTC(year, month + 1, 1)),
  };
};

const keptOf = (heldIds: string[], max: number, pickedId: string | null) => {
  if (heldIds.length <= max) return undefined;
  return pickedId !== null && heldIds.includes(pickedId) ? pickedId : null;
};

export const freeKeepOf = (held: FreeHeld): FreeKeep => {
  const repoId = keptOf(held.repoIds, FREE_REPOS_MAX, held.pickedRepoId);
  const runnerId = keptOf(held.runnerIds, FREE_RUNNERS_MAX, held.pickedRunnerId);
  return { ...(repoId !== undefined && { repoId }), ...(runnerId !== undefined && { runnerId }) };
};

export const freePickRefusalOf = (keptId: string | null | undefined, wantedId: string) => {
  if (keptId === undefined || keptId === wantedId) return null;
  return keptId === null
    ? { code: FREE_START_CODES.pickNeeded, message: BILLING_FREE_PICK_NEEDED_MESSAGE }
    : { code: FREE_START_CODES.notPicked, message: BILLING_FREE_NOT_PICKED_MESSAGE };
};

export const freeScansOf = (use: FreeUse, now: Date, keep: FreeKeep = {}): FreeScans => ({
  scanLimit: BILLING_FREE_SCANS_A_MONTH,
  scansLeft: Math.max(0, BILLING_FREE_SCANS_A_MONTH - use.monthScans),
  resetsAt: freeWindowOf(now).resetsAt.toISOString(),
  ...(use.heldByPause && { paused: true }),
  ...(Object.keys(keep).length > 0 && { keep }),
});

export const freeBlockOf = (use: FreeUse): FreeBlock | null => {
  if (use.heldByPause) return { code: FREE_LIMIT_CODES.paused, message: BILLING_FREE_PAUSED_MESSAGE };
  if (use.monthScans >= BILLING_FREE_SCANS_A_MONTH)
    return { code: FREE_LIMIT_CODES.scan, message: BILLING_FREE_SCAN_LIMIT_MESSAGE };
  if (use.startsToday >= BILLING_FREE_STARTS_A_DAY)
    return { code: FREE_LIMIT_CODES.dailyStart, message: BILLING_FREE_DAILY_START_LIMIT_MESSAGE };
  return null;
};
