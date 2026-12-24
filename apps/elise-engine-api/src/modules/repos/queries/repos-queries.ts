import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, max, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import {
  type FindingListItem,
  type Repo,
  type RepoBranch,
  type RepoFinding,
  type ScanDiff,
} from "@repo/contracts/elise";
import {
  partyPersons,
  scanFindings,
  scanFindingTriage,
  scanRepoBranches,
  scanRepoFindings,
  scanRepos,
  scans,
} from "@repo/db-elise/schema";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import { Conflict, Invalid, NotFound, toDbError, type DbError, type ExternalError } from "#/lib/effect-query";
import { addBranchesTx, classifyBranchFailure } from "#/modules/branches";
import { notDiffScanSql } from "#/modules/scan-lifecycle";
import { earlierDecisionsOf, exposureRank, severityRank, triageView } from "#/modules/findings/queries";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import {
  displayRepoUrlOf,
  repoIdentityOf,
  requireRepoPlace,
  restoreRemovedRepo,
  sameRepoIdentity,
  type RepoPlaces,
} from "#/modules/scan-ledger";
import { sourceProviderOf, type SourceProviderId } from "#/providers/registry";
import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import {
  openAttackPath,
  openFindingPlain,
  openFindingText,
  openMissingRepo,
  PLAIN_ONLY,
  type Unsealer,
} from "#/modules/sealed-data";
import { branchStateOf, isUnresolved, latestScanOf, openCountsOf, type OpenCountRow } from "#/modules/repos/utils";
import { REPOS_DIFF_SCAN_NOT_COMPARED_MESSAGE } from "#/modules/repos/constants";
import { weighedScanWhere } from "#/modules/verdict/queries";
import { diffRowsEffect, entryOf, fixCheckDiffEffect } from "./diff-rows-queries";

type BranchScope = { repoId?: string; branchId?: string; branchIds?: readonly string[] };

const branchScansWhere = (tenantId: string, scope: BranchScope) =>
  and(
    eq(scans.tenantId, tenantId),
    eq(scans.status, "succeeded"),
    eq(scans.skill, SCAN_RECORDS_PROFILE_SKILL),
    isNotNull(scans.branchId),
    scope.repoId ? eq(scans.repoId, scope.repoId) : undefined,
    scope.branchId ? eq(scans.branchId, scope.branchId) : undefined,
    scope.branchIds ? inArray(scans.branchId, [...scope.branchIds]) : undefined,
  );

const branchTips = (db: AppDbType, tenantId: string, scope: BranchScope) =>
  db
    .selectDistinctOn([scans.branchId], {
      branchId: sql<string>`${scans.branchId}`.as("tip_branch_id"),
      scanId: sql<string>`${scans.id}`.as("tip_scan_id"),
      checks: sql`${scans.openProblemChecks}`.as("tip_checks"),
      commit: sql`${scans.commitSha}`.as("tip_commit"),
    })
    .from(scans)
    .where(and(branchScansWhere(tenantId, scope), weighedScanWhere))
    .orderBy(scans.branchId, desc(scans.createdAt), desc(scans.id))
    .as("tips");

const latestPerProblem = (db: AppDbType, tenantId: string, scope: BranchScope) => {
  const tips = branchTips(db, tenantId, scope);
  const problem = sql`partition by ${scans.branchId}, ${scanFindings.fingerprint}`;
  const notSeenByTip = sql`(${tips.scanId} is not null and not coalesce(bool_or(${scans.id} = ${tips.scanId}) over (${problem}), false))`;
  const checkedNotFound = sql`(${notSeenByTip} and coalesce(${tips.checks} @> jsonb_build_array(jsonb_build_object('fingerprint', ${scanFindings.fingerprint}, 'answer', 'gone')), false))`;
  const seenOnTipCommit = sql`coalesce(bool_or(${scans.commitSha} = ${tips.commit}) over (${problem}), false)`;
  const newestFirst = sql`${problem} order by ${scans.createdAt} desc, ${scans.id} desc`;
  const ofNewestRead = sql`coalesce(${scans.commitSha} = first_value(${scans.commitSha}) over (${newestFirst}), ${scans.id} = first_value(${scans.id}) over (${newestFirst}))`;
  return db
    .selectDistinctOn([scans.branchId, scanFindings.fingerprint], {
      rowId: sql<string>`${scanFindings.id}`.as("latest_row_id"),
      branchId: scans.branchId,
      scanId: sql<string>`${scans.id}`.as("latest_scan_id"),
      repoId: scans.repoId,
      tenantId: scans.tenantId,
      fingerprint: scanFindings.fingerprint,
      firstSeenScanId:
        sql<string>`first_value(${scans.id}) over (${problem} order by ${scans.createdAt} asc, ${scans.id} asc)`.as(
          "latest_first_seen_scan_id",
        ),
      unchecked: sql<boolean>`${notSeenByTip}`.as("latest_unchecked"),
      checkedNotFound: sql<boolean>`${checkedNotFound}`.as("latest_checked_not_found"),
      scansDisagree: sql<boolean>`(${checkedNotFound} and ${seenOnTipCommit})`.as("latest_scans_disagree"),
    })
    .from(scanFindings)
    .innerJoin(scans, eq(scans.id, scanFindings.scanId))
    .leftJoin(tips, eq(tips.branchId, scans.branchId))
    .where(branchScansWhere(tenantId, scope))
    .orderBy(
      scans.branchId,
      scanFindings.fingerprint,
      desc(ofNewestRead),
      asc(severityRank),
      desc(scans.createdAt),
      desc(scans.id),
      asc(scanFindings.id),
    )
    .as("latest");
};

type LatestPerProblem = ReturnType<typeof latestPerProblem>;

const historyOn = (latest: LatestPerProblem) =>
  and(eq(scanRepoFindings.branchId, latest.branchId), eq(scanRepoFindings.fingerprint, latest.fingerprint));

const triageOn = (latest: LatestPerProblem) =>
  and(
    eq(scanFindingTriage.tenantId, latest.tenantId),
    eq(scanFindingTriage.repoId, latest.repoId),
    eq(scanFindingTriage.fingerprint, latest.fingerprint),
  );

const byBranchOf = <Row extends { branchId: string | null }, Entry>(
  rows: readonly Row[],
  toEntry: (row: Row) => Entry,
) => {
  const byBranch = new Map<string, Entry[]>();
  for (const row of rows) {
    if (row.branchId === null) continue;
    const entries = byBranch.get(row.branchId);
    if (entries) entries.push(toEntry(row));
    else byBranch.set(row.branchId, [toEntry(row)]);
  }
  return byBranch;
};

export const repoFindingsEffect = (
  db: AppDbType,
  tenantId: string,
  branchId?: string,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<Map<string, RepoFinding[]>, DbError> =>
  Effect.gen(function* () {
    const latest = latestPerProblem(db, tenantId, { branchId });
    const found = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            finding: scanFindings,
            branchId: latest.branchId,
            repoId: latest.repoId,
            firstSeenScanId: latest.firstSeenScanId,
            unchecked: latest.unchecked,
            checkedNotFound: latest.checkedNotFound,
            scansDisagree: latest.scansDisagree,
            history: scanRepoFindings,
            triage: scanFindingTriage,
            person: partyPersons,
            url: scanRepos.url,
          })
          .from(latest)
          .innerJoin(scanFindings, eq(scanFindings.id, latest.rowId))
          .innerJoin(scanRepos, eq(scanRepos.id, latest.repoId))
          .leftJoin(scanRepoFindings, historyOn(latest))
          .leftJoin(scanFindingTriage, triageOn(latest))
          .leftJoin(partyPersons, eq(partyPersons.partyId, scanFindingTriage.setByPartyId))
          .orderBy(
            latest.branchId,
            asc(exposureRank),
            asc(severityRank),
            sql`${scanFindings.identityHmac} asc nulls last`,
            latest.fingerprint,
          ),
      catch: toDbError,
    });
    const earlierOf = yield* earlierDecisionsOf(
      db,
      tenantId,
      found.map(({ finding, repoId }) => ({ repoId, earlierFingerprint: finding.earlierFingerprint })),
    );
    return yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          found.map(async (row) => ({
            ...row,
            earlierDecision: earlierOf({ repoId: row.repoId, earlierFingerprint: row.finding.earlierFingerprint }),
            finding: await openFindingText(unsealer, row.finding),
            plain: await openFindingPlain(unsealer, row.finding.plainJson),
            attackPath: await openAttackPath(unsealer, row.finding.attackPathJson),
            missingRepo: await openMissingRepo(unsealer, row.finding.missingRepoJson),
            triage: row.triage && { ...row.triage, note: await unsealer.textOrNull(row.triage.note) },
          })),
        ),
      catch: toDbError,
    });
  }).pipe(
    Effect.map((rows) =>
      byBranchOf(rows, (row): RepoFinding => {
        const {
          finding,
          plain,
          attackPath,
          missingRepo,
          firstSeenScanId,
          unchecked,
          checkedNotFound,
          scansDisagree,
          history,
          triage,
          person,
          url,
          earlierDecision,
        } = row;
        return {
          id: finding.id,
          scanId: finding.scanId,
          repo: url,
          findingId: finding.findingId,
          fingerprint: finding.fingerprint,
          status: finding.status,
          severity: finding.severity,
          title: finding.title,
          class: finding.class,
          file: finding.file,
          line: finding.line,
          actor: finding.actor,
          impact: finding.impact,
          evidence: finding.evidence,
          fix: finding.fix,
          needs: finding.needs,
          plain,
          attackPath,
          needsLogin: finding.needsLogin,
          estimatedSeverity: finding.estimatedSeverity,
          missingRepo: missingRepo ?? null,
          statusReusedFrom: finding.statusReusedFrom,
          createdAt: finding.createdAt.toISOString(),
          triage: triage ? triageView(triage, person) : null,
          earlierDecision,
          state: branchStateOf(row),
          unchecked,
          checkedNotFound,
          scansDisagree,
          firstSeenScanId,
          fixedInScanId: history?.fixedInScanId ?? null,
          possibleDuplicateOf: history?.possibleDuplicateOf ?? null,
        };
      }),
    ),
  );

const repoOpenCountRowsEffect = (
  db: AppDbType,
  tenantId: string,
  scope: BranchScope,
): Effect.Effect<Map<string, (OpenCountRow & { rowId: string; checkedNotFound: boolean })[]>, DbError> =>
  Effect.tryPromise({
    try: () => {
      const latest = latestPerProblem(db, tenantId, scope);
      return db
        .select({
          rowId: latest.rowId,
          branchId: latest.branchId,
          unchecked: latest.unchecked,
          checkedNotFound: latest.checkedNotFound,
          severity: scanFindings.severity,
          history: { state: scanRepoFindings.state },
          triageStatus: scanFindingTriage.status,
        })
        .from(latest)
        .innerJoin(scanFindings, eq(scanFindings.id, latest.rowId))
        .leftJoin(scanRepoFindings, historyOn(latest))
        .leftJoin(scanFindingTriage, triageOn(latest));
    },
    catch: toDbError,
  }).pipe(
    Effect.map((rows) =>
      byBranchOf(rows, (row) => {
        return {
          rowId: row.rowId,
          state: branchStateOf(row),
          unchecked: row.unchecked,
          checkedNotFound: row.checkedNotFound,
          severity: row.severity,
          triage: row.triageStatus ? { status: row.triageStatus } : null,
        };
      }),
    ),
  );

export const branchFindingFactsEffect = (
  db: AppDbType,
  tenantId: string,
  branchIds: readonly string[],
): Effect.Effect<Map<string, Pick<FindingListItem, "open" | "latestScan">>, DbError> =>
  repoOpenCountRowsEffect(db, tenantId, { branchIds }).pipe(
    Effect.map(
      (byBranch) =>
        new Map(
          [...byBranch.values()]
            .flat()
            .map((row) => [row.rowId, { open: isUnresolved(row), latestScan: latestScanOf(row) }]),
        ),
    ),
  );

const effectiveDefaultBranch = (pointer: string | null, trackedNames: readonly string[]): string | null =>
  pointer ?? trackedNames[0] ?? null;

export const defaultBranchIdsEffect = (db: AppDbType, tenantId: string): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const repos = await db
        .select({ id: scanRepos.id, defaultBranch: scanRepos.defaultBranch })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), isNull(scanRepos.removedAt)));
      const branches = await db
        .select({ id: scanRepoBranches.id, repoId: scanRepoBranches.repoId, name: scanRepoBranches.name })
        .from(scanRepoBranches)
        .where(eq(scanRepoBranches.tenantId, tenantId))
        .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name));
      return repos.flatMap((repo) => {
        const own = branches.filter((branch) => branch.repoId === repo.id);
        const name = effectiveDefaultBranch(
          repo.defaultBranch,
          own.map((branch) => branch.name),
        );
        return own.filter((branch) => branch.name === name).map((branch) => branch.id);
      });
    },
    catch: toDbError,
  });

export const branchHasScanEffect = (
  db: AppDbType,
  tenantId: string,
  branchIds: readonly string[],
  repoWhere: SQL | undefined,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select({ id: scans.id })
        .from(scans)
        .where(and(branchScansWhere(tenantId, { branchIds }), repoWhere))
        .limit(1);
      return rows.length > 0;
    },
    catch: toDbError,
  });

export const listReposEffect = (
  db: AppDbType,
  tenantId: string,
  repoId?: string,
  removedOnly = false,
): Effect.Effect<Repo[], DbError> =>
  Effect.gen(function* () {
    const repos = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scanRepos)
          .where(
            and(
              eq(scanRepos.tenantId, tenantId),
              repoId
                ? eq(scanRepos.id, repoId)
                : removedOnly
                  ? isNotNull(scanRepos.removedAt)
                  : isNull(scanRepos.removedAt),
            ),
          )
          .orderBy(asc(scanRepos.canonical)),
      catch: toDbError,
    });
    const totals = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ repoId: scans.repoId, total: count(), lastAt: max(scans.createdAt) })
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), notDiffScanSql(), repoId ? eq(scans.repoId, repoId) : undefined))
          .groupBy(scans.repoId),
      catch: toDbError,
    });
    const latest = yield* Effect.tryPromise({
      try: () =>
        db
          .selectDistinctOn([scans.repoId], {
            repoId: scans.repoId,
            id: scans.id,
            status: scans.status,
            createdAt: scans.createdAt,
          })
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), notDiffScanSql(), repoId ? eq(scans.repoId, repoId) : undefined))
          .orderBy(scans.repoId, desc(scans.createdAt), desc(scans.id)),
      catch: toDbError,
    });
    const branches = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: scanRepoBranches.id, repoId: scanRepoBranches.repoId, name: scanRepoBranches.name })
          .from(scanRepoBranches)
          .where(and(eq(scanRepoBranches.tenantId, tenantId), repoId ? eq(scanRepoBranches.repoId, repoId) : undefined))
          .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name)),
      catch: toDbError,
    });
    const tracked = repos.map((repo) => {
      const branchNames = branches.filter((branch) => branch.repoId === repo.id).map((branch) => branch.name);
      const defaultBranch = effectiveDefaultBranch(repo.defaultBranch, branchNames);
      const defaultBranchId = branches.find((branch) => branch.repoId === repo.id && branch.name === defaultBranch)?.id;
      return { repo, branchNames, defaultBranch, defaultBranchId };
    });
    const defaultBranchIds = tracked.flatMap((entry) => (entry.defaultBranchId ? [entry.defaultBranchId] : []));
    const findings =
      defaultBranchIds.length === 0
        ? new Map<string, OpenCountRow[]>()
        : yield* repoOpenCountRowsEffect(db, tenantId, { branchIds: defaultBranchIds });
    const latestOnDefault =
      defaultBranchIds.length === 0
        ? []
        : yield* Effect.tryPromise({
            try: () =>
              db
                .selectDistinctOn([scanRepoBranches.id], {
                  branchId: scanRepoBranches.id,
                  status: scans.status,
                  createdAt: scans.createdAt,
                })
                .from(scans)
                .innerJoin(
                  scanRepoBranches,
                  and(eq(scanRepoBranches.repoId, scans.repoId), eq(scanRepoBranches.tenantId, scans.tenantId)),
                )
                .where(
                  and(
                    eq(scans.tenantId, tenantId),
                    notDiffScanSql(),
                    inArray(scanRepoBranches.id, defaultBranchIds),
                    or(
                      eq(scans.branchId, scanRepoBranches.id),
                      and(
                        isNull(scans.branchId),
                        sql`coalesce(${scans.branch}, ${scans.ref}, ${scanRepoBranches.name}) = ${scanRepoBranches.name}`,
                      ),
                    ),
                  ),
                )
                .orderBy(scanRepoBranches.id, desc(scans.createdAt), desc(scans.id)),
            catch: toDbError,
          });
    return tracked.map(({ repo, branchNames, defaultBranch, defaultBranchId }) => {
      const last = latest.find((row) => row.repoId === repo.id);
      const onDefault = defaultBranchId && latestOnDefault.find((row) => row.branchId === defaultBranchId);
      return {
        id: repo.id,
        provider: repo.provider,
        host: repo.host,
        url: repo.url,
        canonical: repo.canonical,
        isPrivate: repo.isPrivate,
        projectId: repo.projectId,
        role: repo.projectRole,
        defaultBranch,
        branchNames,
        scans: totals.find((row) => row.repoId === repo.id)?.total ?? 0,
        lastScanId: last?.id ?? null,
        lastScanStatus: last?.status ?? null,
        lastScanAt: last?.createdAt.toISOString() ?? null,
        defaultBranchScan: onDefault
          ? { status: onDefault.status, createdAt: onDefault.createdAt.toISOString() }
          : null,
        open: openCountsOf((defaultBranchId ? findings.get(defaultBranchId) : undefined) ?? []),
        removedAt: repo.removedAt?.toISOString() ?? null,
      };
    });
  });

export const restoreRepoEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  userId: string,
  places: RepoPlaces,
): Effect.Effect<void, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ removedAt: scanRepos.removedAt })
          .from(scanRepos)
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId))),
      catch: toDbError,
    });
    if (!row?.removedAt) return yield* new NotFound({ message: "Removed repo not found" });
    const restored = yield* Effect.tryPromise({
      try: () => restoreRemovedRepo(db, tenantId, eq(scanRepos.id, repoId), places),
      catch: toDbError,
    });
    if (!restored) return yield* new Conflict(places.refusal);
    yield* Effect.tryPromise({
      try: async () => {
        const actorPartyId = await actorPartyOf(db, userId);
        await insertAuditEntry(db, { actorPartyId, action: "repo.restored", subjectId: repoId, tenantId });
      },
      catch: toDbError,
    });
  });

export const getRepoEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
): Effect.Effect<Repo, NotFound | DbError> =>
  listReposEffect(db, tenantId, repoId).pipe(
    Effect.flatMap(([repo]) =>
      repo ? Effect.succeed(repo) : Effect.fail(new NotFound({ message: "Repo not found" })),
    ),
  );

export const listRepoBranchesEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
): Effect.Effect<RepoBranch[], DbError> =>
  Effect.gen(function* () {
    const [repo] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ defaultBranch: scanRepos.defaultBranch })
          .from(scanRepos)
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId))),
      catch: toDbError,
    });
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
          .from(scanRepoBranches)
          .where(and(eq(scanRepoBranches.tenantId, tenantId), eq(scanRepoBranches.repoId, repoId)))
          .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name)),
      catch: toDbError,
    });
    const latest = yield* Effect.tryPromise({
      try: () =>
        db
          .selectDistinctOn([scans.branchId], {
            branchId: scans.branchId,
            id: scans.id,
            commitSha: scans.commitSha,
            createdAt: scans.createdAt,
          })
          .from(scans)
          .where(
            and(
              eq(scans.tenantId, tenantId),
              eq(scans.repoId, repoId),
              eq(scans.status, "succeeded"),
              notDiffScanSql(),
            ),
          )
          .orderBy(scans.branchId, desc(scans.createdAt), desc(scans.id)),
      catch: toDbError,
    });
    const tips = branchTips(db, tenantId, { repoId });
    const fullScans = yield* Effect.tryPromise({
      try: () => db.select({ branchId: tips.branchId, scanId: tips.scanId }).from(tips),
      catch: toDbError,
    });
    const findings = yield* repoOpenCountRowsEffect(db, tenantId, { repoId });
    const defaultBranch = effectiveDefaultBranch(
      repo?.defaultBranch ?? null,
      rows.map((branch) => branch.name),
    );
    return rows.map((branch) => {
      const last = latest.find((row) => row.branchId === branch.id);
      return {
        id: branch.id,
        name: branch.name,
        isDefault: branch.name === defaultBranch,
        open: openCountsOf(findings.get(branch.id) ?? []),
        latestScanId: last?.id ?? null,
        latestCommit: last?.commitSha ?? null,
        latestScanAt: last?.createdAt.toISOString() ?? null,
        fullScanId: fullScans.find((row) => row.branchId === branch.id)?.scanId ?? null,
      };
    });
  });

export const scanDiffEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<ScanDiff, NotFound | Invalid | DbError | ExternalError> =>
  Effect.gen(function* () {
    const [scan] = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId))),
      catch: toDbError,
    });
    if (!scan) return yield* new NotFound({ message: "Scan not found" });
    if (scan.kind === "diff") return yield* new Invalid({ message: REPOS_DIFF_SCAN_NOT_COMPARED_MESSAGE });
    const full = scan.skill === SCAN_RECORDS_PROFILE_SKILL;
    if (scan.status !== "succeeded" || (full ? scan.partial === null : scan.skill !== "lite")) {
      return yield* new Invalid({ message: "Only a succeeded scan with recorded findings can be compared" });
    }
    const { branchId, fixCheckOf } = scan;
    const readSameCommit = (other: { commitSha: string | null } | undefined) =>
      full && scan.commitSha !== null && other?.commitSha === scan.commitSha;
    if (fixCheckOf !== null) {
      const [first] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ commitSha: scans.commitSha })
            .from(scans)
            .where(and(eq(scans.tenantId, tenantId), eq(scans.id, fixCheckOf))),
        catch: toDbError,
      });
      const compared = yield* fixCheckDiffEffect(db, tenantId, { ...scan, fixCheckOf }, unsealer);
      return { ...compared, sameCommit: readSameCommit(first) };
    }
    if (branchId === null)
      return yield* new Invalid({ message: "A scan with no tracked branch has no history to compare with" });
    const earlier = and(
      eq(scans.tenantId, tenantId),
      eq(scans.branchId, branchId),
      eq(scans.status, "succeeded"),
      eq(scans.skill, scan.skill),
      full ? isNotNull(scans.partial) : undefined,
      lt(scans.createdAt, scan.createdAt),
    );
    const [previous] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: scans.id, commitSha: scans.commitSha })
          .from(scans)
          .where(earlier)
          .orderBy(desc(scans.createdAt), desc(scans.id))
          .limit(1),
      catch: toDbError,
    });
    const rowsOf = (id: string) => diffRowsEffect(db, eq(scanFindings.scanId, id), unsealer);
    const current = yield* rowsOf(scanId);
    const before = previous ? yield* rowsOf(previous.id) : [];
    const fingerprints = [...new Set([...current, ...before].map((row) => row.fingerprint))];
    const seenEarlier =
      !full || current.length === 0
        ? []
        : yield* Effect.tryPromise({
            try: () =>
              db
                .selectDistinct({ fingerprint: scanFindings.fingerprint })
                .from(scanFindings)
                .innerJoin(scans, eq(scans.id, scanFindings.scanId))
                .where(
                  and(
                    earlier,
                    inArray(
                      scanFindings.fingerprint,
                      current.map((row) => row.fingerprint),
                    ),
                  ),
                ),
            catch: toDbError,
          });
    const seenIds = new Set(seenEarlier.map((row) => row.fingerprint));
    const answers = new Map((scan.openProblemChecks ?? []).map((check) => [check.fingerprint, check.answer]));
    const history =
      full || fingerprints.length === 0
        ? []
        : yield* Effect.tryPromise({
            try: () =>
              db
                .select({
                  fingerprint: scanRepoFindings.fingerprint,
                  firstSeenScanId: scanRepoFindings.firstSeenScanId,
                  fixedInScanId: scanRepoFindings.fixedInScanId,
                })
                .from(scanRepoFindings)
                .where(
                  and(eq(scanRepoFindings.branchId, branchId), inArray(scanRepoFindings.fingerprint, fingerprints)),
                ),
            catch: toDbError,
          });
    const historyOf = new Map(history.map((row) => [row.fingerprint, row]));
    const beforeIds = new Set(before.map((row) => row.fingerprint));
    const currentIds = new Set(current.map((row) => row.fingerprint));

    const diff: ScanDiff = {
      scanId,
      previousScanId: previous?.id ?? null,
      sameCommit: readSameCommit(previous),
      new: [],
      stillOpen: [],
      regressed: [],
      fixed: [],
      notRechecked: [],
    };
    for (const row of current) {
      if ((!full && row.origin === "carried") || beforeIds.has(row.fingerprint) || seenIds.has(row.fingerprint))
        diff.stillOpen.push(entryOf(row));
      else if (full || historyOf.get(row.fingerprint)?.firstSeenScanId === scanId) diff.new.push(entryOf(row));
      else diff.regressed.push(entryOf(row));
    }
    for (const row of before.filter((item) => !currentIds.has(item.fingerprint))) {
      const answer = full ? answers.get(row.fingerprint) : undefined;
      const fixed = full ? answer === "gone" : historyOf.get(row.fingerprint)?.fixedInScanId === scanId;
      if (answer === "still_there") diff.stillOpen.push(entryOf(row));
      else (fixed ? diff.fixed : diff.notRechecked).push(entryOf(row));
    }
    return diff;
  });

export const addRepoEffect = (
  db: AppTxDbType,
  tenantId: string,
  url: string,
  branches: string[],
  provider: SourceProviderId | undefined,
  places: RepoPlaces,
): Effect.Effect<string, Conflict | NotFound | DbError> =>
  Effect.tryPromise({
    try: () =>
      db.transaction(async (tx) => {
        const identity = repoIdentityOf(url, provider);
        const [existing] = await tx
          .select({ id: scanRepos.id, removedAt: scanRepos.removedAt })
          .from(scanRepos)
          .where(sameRepoIdentity(tenantId, identity));
        let repoId = existing?.id;
        if (existing?.removedAt && !(await restoreRemovedRepo(tx, tenantId, eq(scanRepos.id, existing.id), places)))
          throw new Conflict(places.refusal);
        if (!repoId) {
          await requireRepoPlace(tx, tenantId, places);
          const [created] = await tx
            .insert(scanRepos)
            .values({
              tenantId,
              ...identity,
              url: displayRepoUrlOf(url, provider),
              defaultBranch: sourceProviderOf(identity.provider).fixedBranch,
            })
            .onConflictDoNothing()
            .returning({ id: scanRepos.id });
          repoId = created?.id;
          if (!repoId) {
            const [raced] = await tx
              .select({ id: scanRepos.id })
              .from(scanRepos)
              .where(sameRepoIdentity(tenantId, identity));
            repoId = raced.id;
          }
        }
        await addBranchesTx(tx, tenantId, repoId, branches);
        return repoId;
      }),
    catch: classifyBranchFailure,
  });
