import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";
import { scanFindings, scanFindingTriage, scanRepoBranches, scanRepos, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { OpenFindingsOfRepo } from "#/modules/cross-check/types";
import type { Unsealer } from "#/modules/sealed-data";

const severityRank = sql`case ${scanFindings.severity}
  when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 when 'informational' then 4 else 5 end`;

export const openFindingsOfRepoEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  limit: number,
  unsealer: Unsealer,
): Effect.Effect<OpenFindingsOfRepo, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [repo] = await db
        .select({ defaultBranch: scanRepos.defaultBranch })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)));
      const branches = await db
        .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
        .from(scanRepoBranches)
        .where(and(eq(scanRepoBranches.tenantId, tenantId), eq(scanRepoBranches.repoId, repoId)))
        .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name));
      const wanted = repo?.defaultBranch ?? branches[0]?.name;
      const branch = branches.find((item) => item.name === wanted);
      if (!branch) return { findings: [], truncated: false };
      const latest = db
        .selectDistinctOn([scanFindings.fingerprint], { id: scanFindings.id })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(and(eq(scanFindings.tenantId, tenantId), eq(scans.repoId, repoId), eq(scans.branchId, branch.id)))
        .orderBy(scanFindings.fingerprint, desc(scans.createdAt), desc(scanFindings.createdAt))
        .as("latest");
      const rows = await db
        .select({ finding: scanFindings })
        .from(latest)
        .innerJoin(scanFindings, eq(scanFindings.id, latest.id))
        .leftJoin(
          scanFindingTriage,
          and(
            eq(scanFindingTriage.tenantId, scanFindings.tenantId),
            eq(scanFindingTriage.repoId, repoId),
            eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
          ),
        )
        .where(or(isNull(scanFindingTriage.status), eq(scanFindingTriage.status, "open")))
        .orderBy(asc(severityRank), desc(scanFindings.createdAt), asc(scanFindings.fingerprint), asc(scanFindings.id))
        .limit(limit + 1);
      const findings = await Promise.all(
        rows.slice(0, limit).map(async ({ finding }) => ({
          fingerprint: finding.fingerprint,
          findingId: await unsealer.text(finding.findingId),
          severity: finding.severity,
          title: await unsealer.text(finding.title),
          class: await unsealer.text(finding.class),
          file: await unsealer.textOrNull(finding.file),
          line: finding.line,
          actor: await unsealer.textOrNull(finding.actor),
          impact: await unsealer.textOrNull(finding.impact),
          evidence: await unsealer.textOrNull(finding.evidence),
          fix: await unsealer.textOrNull(finding.fix),
          needs: await unsealer.textOrNull(finding.needs),
        })),
      );
      return { findings, truncated: rows.length > limit };
    },
    catch: toDbError,
  });
