import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import type { FixCheckSource } from "#/modules/scan-ledger";

const refused = (why: string) => `fix_check_of: ${why}`;

export const fixCheckRefusalOf = (scanId: string, source: FixCheckSource | null, repoId: string): string | null => {
  if (source === null) return refused(`this account has no Scan ${scanId}`);
  if (source.repoId !== repoId) return refused(`Scan ${scanId} read another repo`);
  if (source.fixCheckOf !== null)
    return refused(`Scan ${scanId} is itself a fix check, a one-off Scan. Name Scan ${source.fixCheckOf} instead`);
  if (source.status !== "succeeded") return refused(`Scan ${scanId} has not succeeded. Name a Scan that succeeded`);
  if (source.branchId === null) {
    const why = source.untrackedReason ? ` (${source.untrackedReason})` : "";
    return refused(`Scan ${scanId} is a one-off Scan${why}. Name a Scan of a tracked branch`);
  }
  if (source.skill !== SCAN_RECORDS_PROFILE_SKILL)
    return refused(`Scan ${scanId} is too old to check. Scan its branch again and name that Scan`);
  return null;
};

export const namedProblemsOf = (asked: readonly string[], open: readonly string[]) => {
  const fingerprints = new Set<string>();
  for (const name of asked) {
    const [match, another] = open.filter((fingerprint) => fingerprint.startsWith(name));
    if (match === undefined)
      return { refused: `fix_check_findings: ${name} is not an open problem of that Scan's branch` };
    if (another !== undefined)
      return { refused: `fix_check_findings: ${name} fits more than one open problem. Give more of the fingerprint` };
    fingerprints.add(match);
  }
  return { fingerprints: [...fingerprints] };
};
