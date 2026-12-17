import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import type { FixCheckSource } from "#/modules/scan-ledger";
import { SCANS_FIX_CHECK_REFUSALS } from "#/modules/scans/constants";

export const fixCheckRefusalOf = (scanId: string, source: FixCheckSource | null, repoId: string): string | null => {
  if (source === null) return SCANS_FIX_CHECK_REFUSALS.noScan(scanId);
  if (source.repoId !== repoId) return SCANS_FIX_CHECK_REFUSALS.otherRepo(scanId);
  if (source.fixCheckOf !== null) return SCANS_FIX_CHECK_REFUSALS.isFixCheck(scanId, source.fixCheckOf);
  if (source.status !== "succeeded") return SCANS_FIX_CHECK_REFUSALS.notSucceeded(scanId);
  if (source.branchId === null) return SCANS_FIX_CHECK_REFUSALS.oneOff(scanId, source.untrackedReason);
  if (source.skill !== SCAN_RECORDS_PROFILE_SKILL) return SCANS_FIX_CHECK_REFUSALS.tooOld(scanId);
  return null;
};

export const namedProblemsOf = (asked: readonly string[], open: readonly string[]) => {
  const fingerprints = new Set<string>();
  for (const name of asked) {
    const [match, another] = open.filter((fingerprint) => fingerprint.startsWith(name));
    if (match === undefined) return { refused: SCANS_FIX_CHECK_REFUSALS.notOpen(name) };
    if (another !== undefined) return { refused: SCANS_FIX_CHECK_REFUSALS.ambiguous(name) };
    fingerprints.add(match);
  }
  return { fingerprints: [...fingerprints] };
};
