import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  CrossCheckCitationSchema,
  type CrossCheckCommit,
  type CrossCheckVerdict,
  type CrossCheckVerdictValue,
} from "@repo/contracts/elise";
import { scanCrossCheckVerdicts, scanFindings, scanRepos, scans, tenantProjects } from "@repo/db-elise/schema";
import { z } from "zod";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import type { Unsealer } from "#/modules/sealed-data";

export const findingKey = (repoId: string, fingerprint: string) => `${repoId}:${fingerprint}`;

export const projectRepoIdsEffect = (
  db: AppDbType,
  tenantId: string,
  projectId: string,
): Effect.Effect<Set<string> | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [project] = await db
        .select({ id: tenantProjects.id })
        .from(tenantProjects)
        .where(and(eq(tenantProjects.id, projectId), eq(tenantProjects.tenantId, tenantId)));
      if (!project) return null;
      const members = await db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.projectId, projectId), isNull(scanRepos.removedAt)));
      return new Set(members.map((member) => member.id));
    },
    catch: toDbError,
  });

export const heldFindingKeysEffect = (
  db: AppDbType,
  tenantId: string,
  pairs: readonly { repoId: string; fingerprint: string }[],
): Effect.Effect<Set<string>, DbError> =>
  pairs.length === 0
    ? Effect.succeed(new Set())
    : Effect.tryPromise({
        try: () =>
          db
            .selectDistinct({ repoId: scans.repoId, fingerprint: scanFindings.fingerprint })
            .from(scanFindings)
            .innerJoin(scans, eq(scans.id, scanFindings.scanId))
            .where(
              and(
                eq(scanFindings.tenantId, tenantId),
                inArray(scans.repoId, [...new Set(pairs.map((pair) => pair.repoId))]),
                inArray(scanFindings.fingerprint, [...new Set(pairs.map((pair) => pair.fingerprint))]),
              ),
            ),
        catch: toDbError,
      }).pipe(Effect.map((rows) => new Set(rows.map((row) => findingKey(row.repoId, row.fingerprint)))));

export type SealedVerdictRow = {
  repoId: string;
  fingerprint: string;
  verdict: CrossCheckVerdictValue;
  citationsJson: string;
  note: string | null;
  commits: CrossCheckCommit[];
};

export const upsertVerdictsEffect = (
  db: AppDbType,
  tenantId: string,
  rows: readonly SealedVerdictRow[],
  now: Date,
): Effect.Effect<void, DbError> =>
  rows.length === 0
    ? Effect.void
    : Effect.tryPromise({
        try: async () => {
          await db
            .insert(scanCrossCheckVerdicts)
            .values(
              rows.map((row) => ({
                tenantId,
                repoId: row.repoId,
                fingerprint: row.fingerprint,
                verdict: row.verdict,
                citationsJson: row.citationsJson,
                note: row.note,
                commitsJson: row.commits,
                judgedAt: now,
              })),
            )
            .onConflictDoUpdate({
              target: [
                scanCrossCheckVerdicts.tenantId,
                scanCrossCheckVerdicts.repoId,
                scanCrossCheckVerdicts.fingerprint,
              ],
              set: {
                verdict: sql`excluded.verdict`,
                citationsJson: sql`excluded.citations_json`,
                note: sql`excluded.note`,
                commitsJson: sql`excluded.commits_json`,
                judgedAt: sql`excluded.judged_at`,
              },
            });
        },
        catch: toDbError,
      });

const CitationsSchema = z.array(CrossCheckCitationSchema);

const newerScansEffect = (
  db: AppDbType,
  tenantId: string,
  repoIds: readonly string[],
  since: Date,
): Effect.Effect<{ repoId: string; branch: string | null; commitSha: string | null }[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ repoId: scans.repoId, branch: scans.branch, commitSha: scans.commitSha })
        .from(scans)
        .where(
          and(
            eq(scans.tenantId, tenantId),
            inArray(scans.repoId, [...repoIds]),
            eq(scans.status, "succeeded"),
            isNotNull(scans.commitSha),
            gt(scans.createdAt, since),
          ),
        ),
    catch: toDbError,
  });

export const attachCrossChecksEffect = <Finding extends { id: string; fingerprint: string }>(
  db: AppDbType,
  tenantId: string,
  findings: readonly Finding[],
  unsealer: Unsealer,
): Effect.Effect<(Finding & { crossCheck: CrossCheckVerdict | null })[], DbError | ExternalError> =>
  Effect.gen(function* () {
    if (findings.length === 0) return [];
    const owners = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: scanFindings.id, repoId: scans.repoId })
          .from(scanFindings)
          .innerJoin(scans, eq(scans.id, scanFindings.scanId))
          .where(
            and(
              eq(scanFindings.tenantId, tenantId),
              inArray(
                scanFindings.id,
                findings.map((finding) => finding.id),
              ),
            ),
          ),
      catch: toDbError,
    });
    const repoOf = new Map(owners.map((owner) => [owner.id, owner.repoId]));
    const stored = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scanCrossCheckVerdicts)
          .where(
            and(
              eq(scanCrossCheckVerdicts.tenantId, tenantId),
              inArray(scanCrossCheckVerdicts.repoId, [...new Set(owners.map((owner) => owner.repoId))]),
              inArray(scanCrossCheckVerdicts.fingerprint, [...new Set(findings.map((finding) => finding.fingerprint))]),
            ),
          ),
      catch: toDbError,
    });
    const rowOf = new Map(stored.map((row) => [findingKey(row.repoId, row.fingerprint), row]));
    const readRepoIds = [...new Set(stored.flatMap((row) => row.commitsJson.map((commit) => commit.repoId)))];
    const since = stored.reduce<Date | null>(
      (earliest, row) => (earliest === null || row.judgedAt < earliest ? row.judgedAt : earliest),
      null,
    );
    const newer = since && readRepoIds.length > 0 ? yield* newerScansEffect(db, tenantId, readRepoIds, since) : [];
    const opened = new Map<string, CrossCheckVerdict>();
    for (const [key, row] of rowOf) {
      const note = yield* Effect.tryPromise({ try: () => unsealer.textOrNull(row.note), catch: toExternalError });
      const citationsText = yield* Effect.tryPromise({
        try: () => unsealer.text(row.citationsJson),
        catch: toExternalError,
      });
      const citations = CitationsSchema.safeParse(yield* parsedJsonEffect(citationsText));
      const outOfDate = row.commitsJson.some((commit) =>
        newer.some(
          (scan) => scan.repoId === commit.repoId && scan.branch === commit.branch && scan.commitSha !== commit.commit,
        ),
      );
      opened.set(key, {
        verdict: row.verdict,
        citations: citations.success ? citations.data : [],
        note,
        commits: row.commitsJson,
        outOfDate: outOfDate,
        judgedAt: row.judgedAt.toISOString(),
      });
    }
    return findings.map((finding) => {
      const repoId = repoOf.get(finding.id);
      return { ...finding, crossCheck: (repoId && opened.get(findingKey(repoId, finding.fingerprint))) || null };
    });
  });

const parsedJsonEffect = (text: string) => Effect.try(() => JSON.parse(text)).pipe(Effect.orElseSucceed(() => null));
