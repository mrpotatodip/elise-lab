import { and, eq, inArray, notLike, or, sql } from "drizzle-orm";
import { VERDICT_SCAN_WEIGHTS } from "@repo/contracts/elise";
import { scans } from "@repo/db-elise/schema";
import { UNPROVEN_MODEL_PREFIX } from "#/modules/verdict/constants";
import type { JudgedScan } from "#/modules/verdict/types";

type Weighable = Pick<JudgedScan, "skill" | "profile" | "partial" | "profileMet">;

const PROFILE_WEIGHTS = new Map<string, number>(Object.entries(VERDICT_SCAN_WEIGHTS));

export const isUnproven = ({ model }: Pick<JudgedScan, "model">): boolean => model.startsWith(UNPROVEN_MODEL_PREFIX);

const workWeight = ({ skill, profile, partial, profileMet }: Weighable): number => {
  if (skill === "lite") return VERDICT_SCAN_WEIGHTS.lite;
  if (partial !== false) return 0;
  if (profileMet === "none") return 0;
  return PROFILE_WEIGHTS.get(profileMet ?? profile) ?? 0;
};

export const scanWeight = (scan: Weighable & Pick<JudgedScan, "model">): number =>
  isUnproven(scan) ? 0 : workWeight(scan);

export const scanWasRead = (scan: Weighable): boolean =>
  workWeight(scan) > 0 || scan.partial === true || scan.profileMet === "none";

const WEIGHED_PROFILES = Object.entries(VERDICT_SCAN_WEIGHTS)
  .filter(([name, weight]) => name !== "lite" && weight > 0)
  .map(([name]) => name);

export const weighedScanWhere = and(
  notLike(scans.model, `${UNPROVEN_MODEL_PREFIX}%`),
  or(
    VERDICT_SCAN_WEIGHTS.lite > 0 ? eq(scans.skill, "lite") : undefined,
    and(eq(scans.partial, false), inArray(sql`coalesce(${scans.profileMet}, ${scans.profile})`, WEIGHED_PROFILES)),
  ),
);
