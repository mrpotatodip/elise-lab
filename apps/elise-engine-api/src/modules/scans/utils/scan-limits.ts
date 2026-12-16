import { scanPathOf, type ScanPath } from "#/lib/scan-path";
import type { ScanOptions } from "#/schemas";
import type { CreateScanEnv } from "#/modules/scans/types";

export type ScanRefusal = { code: "TOO_MANY_ACTIVE_SCANS"; message: string };

export const accountLimitOf = (
  env: Pick<CreateScanEnv, "MAX_ACTIVE_SCANS" | "MAX_ACTIVE_FREE_SCANS" | "MAX_ACTIVE_FULL_SCANS">,
  path: ScanPath,
  onFree = false,
): number =>
  Number(path === "full" ? env.MAX_ACTIVE_FULL_SCANS : onFree ? env.MAX_ACTIVE_FREE_SCANS : env.MAX_ACTIVE_SCANS);

export const limitPathOf = (scan: { skill: ScanOptions["skill"]; runner?: { id: string } | null }): ScanPath =>
  scan.runner ? "lite" : scanPathOf(scan.skill);

const POOL_NAME = { full: "full", lite: "Runner" } as const;

export const scanRefusalOf = (
  env: CreateScanEnv,
  path: ScanPath,
  accountActive: number,
  onFree = false,
): ScanRefusal | null => {
  const accountLimit = accountLimitOf(env, path, onFree);
  if (accountActive >= accountLimit) {
    return {
      code: "TOO_MANY_ACTIVE_SCANS",
      message: `This account already has ${accountActive} active ${POOL_NAME[path]} scans (limit ${accountLimit})`,
    };
  }
  return null;
};
