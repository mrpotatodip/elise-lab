import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import {
  FINDING_NEEDS_NOTE_CODE,
  WEAK_REASON_SIGNAL_KIND,
  type EarlierDecision,
  type Finding,
  type FindingsQuery,
  type FindingTriage,
  type FindingTriageBody,
  type FindingListItem,
} from "@repo/contracts/elise";
import {
  partyPersons,
  scanFindings,
  scanFindingTriage,
  scanRepoFindings,
  scanRepos,
  scanSignals,
  scans,
  type TFindingTriage,
} from "@repo/db-elise/schema";
import { lockAccount } from "#/lib/account-lock";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { Forbidden, Invalid, toDbError, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import { notDiffScanSql } from "#/modules/scan-lifecycle";
import { LIVE_RISK_MESSAGE, UNPROVEN_DISMISSAL_MESSAGE } from "#/modules/findings/constants";
import type { DecisionMaker, EarlierOf } from "#/modules/findings/types";
import { branchFindingFactsEffect, branchHasScanEffect, defaultBranchIdsEffect } from "#/modules/repos/queries";
import { sameRepoNamed } from "#/modules/scan-ledger";
import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import {
  openAttackPath,
  openFindingPlain,
  openMissingRepo,
  PLAIN_ONLY,
  type Sealer,
  type Unsealer,
} from "#/modules/sealed-data";

export const severityRank = sql`case ${scanFindings.severity}
  when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 when 'informational' then 4 else 5 end`;

export const exposureRank = sql`case ${scanFindings.needsLogin} when false then 0 when true then 2 else 1 end`;

export type DecidedBy = { firstName: string; lastName: string } | null;

export const decidedByName = (person: DecidedBy | undefined): string | null =>
  person ? `${person.firstName} ${person.lastName}`.trim() : null;

export const triageView = (triage: TFindingTriage, decidedBy: DecidedBy | undefined = null): FindingTriage => ({
  status: triage.status,
  note: triage.note,
  acceptedUntil: triage.acceptedUntil?.toISOString() ?? null,
  duplicateOf: triage.duplicateOf,
  updatedAt: triage.updatedAt.toISOString(),
  decidedBy: decidedByName(decidedBy),
});

const earlierKey = (repoId: string, fingerprint: string) => `${repoId}:${fingerprint}`;

export const earlierDecisionsOf = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  rows: readonly EarlierOf[],
): Effect.Effect<(row: EarlierOf) => EarlierDecision | null, DbError> => {
  const fingerprints = [...new Set(rows.flatMap((row) => (row.earlierFingerprint ? [row.earlierFingerprint] : [])))];
  const found =
    fingerprints.length === 0
      ? Effect.succeed([])
      : Effect.tryPromise({
          try: () =>
            db
              .select({ triage: scanFindingTriage, person: partyPersons })
              .from(scanFindingTriage)
              .leftJoin(partyPersons, eq(partyPersons.partyId, scanFindingTriage.setByPartyId))
              .where(
                and(eq(scanFindingTriage.tenantId, tenantId), inArray(scanFindingTriage.fingerprint, fingerprints)),
              ),
          catch: toDbError,
        });
  return Effect.map(found, (decided) => {
    const byKey = new Map(
      decided.map(({ triage, person }): [string, EarlierDecision] => [
        earlierKey(triage.repoId, triage.fingerprint),
        {
          status: triage.status,
          decidedBy: decidedByName(person),
          decidedAt: triage.updatedAt.toISOString(),
          acceptedUntil: triage.acceptedUntil?.toISOString() ?? null,
        },
      ]),
    );
    return (row: EarlierOf) =>
      row.earlierFingerprint ? (byKey.get(earlierKey(row.repoId, row.earlierFingerprint)) ?? null) : null;
  });
};

const triageFilter = (triage: FindingsQuery["triage"]): SQL | undefined => {
  if (!triage) return undefined;
  if (triage === "open") return or(isNull(scanFindingTriage.status), eq(scanFindingTriage.status, "open"));
  return eq(scanFindingTriage.status, triage);
};

export const listFindingsEffect = (
  db: AppDbType,
  tenantId: string,
  query: FindingsQuery,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<FindingListItem[], DbError> =>
  query.scanId
    ? listRows(db, tenantId, query, unsealer, [])
    : Effect.gen(function* () {
        const branchIds = yield* defaultBranchIdsEffect(db, tenantId);
        const facts = yield* branchFindingFactsEffect(db, tenantId, branchIds);
        const rows = yield* listRows(db, tenantId, query, unsealer, [...facts.keys()]);
        return rows.map((row) => ({ ...row, ...facts.get(row.id) }));
      });

const reposNamed = (db: AppDbType, tenantId: string, repo: string | undefined) =>
  repo
    ? inArray(scans.repoId, db.select({ id: scanRepos.id }).from(scanRepos).where(sameRepoNamed(tenantId, repo)))
    : undefined;

export const defaultBranchScannedEffect = (
  db: AppDbType,
  tenantId: string,
  repo: string | undefined,
): Effect.Effect<boolean, DbError> =>
  Effect.flatMap(defaultBranchIdsEffect(db, tenantId), (branchIds) =>
    branchHasScanEffect(db, tenantId, branchIds, reposNamed(db, tenantId, repo)),
  );

const listRows = (
  db: AppDbType,
  tenantId: string,
  query: FindingsQuery,
  unsealer: Unsealer,
  branchRowIds: readonly string[],
): Effect.Effect<Finding[], DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            finding: scanFindings,
            repo: scans.repo,
            repoId: scans.repoId,
            triage: scanFindingTriage,
            person: partyPersons,
          })
          .from(scanFindings)
          .innerJoin(scans, eq(scans.id, scanFindings.scanId))
          .leftJoin(
            scanFindingTriage,
            and(
              eq(scanFindingTriage.tenantId, scanFindings.tenantId),
              eq(scanFindingTriage.repoId, scans.repoId),
              eq(scanFindingTriage.fingerprint, scanFindings.fingerprint),
            ),
          )
          .leftJoin(partyPersons, eq(partyPersons.partyId, scanFindingTriage.setByPartyId))
          .where(
            and(
              eq(scanFindings.tenantId, tenantId),
              query.scanId
                ? eq(scanFindings.scanId, query.scanId)
                : sql`${scanFindings.id} = any(${sql.param(branchRowIds)}::uuid[])`,
              reposNamed(db, tenantId, query.repo),
              query.severity ? eq(scanFindings.severity, query.severity) : undefined,
              query.status ? eq(scanFindings.status, query.status) : undefined,
              triageFilter(query.triage),
            ),
          )
          .orderBy(
            asc(exposureRank),
            asc(severityRank),
            sql`${scanFindings.identityHmac} asc nulls last`,
            desc(scanFindings.createdAt),
            asc(scanFindings.fingerprint),
            asc(scanFindings.id),
          )
          .limit(query.limit + 1)
          .offset(query.cursor ? Number(query.cursor) : 0),
      catch: toDbError,
    });
    const earlierOf = yield* earlierDecisionsOf(
      db,
      tenantId,
      rows.map(({ finding, repoId }) => ({ repoId, earlierFingerprint: finding.earlierFingerprint })),
    );
    return yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          rows.map(async ({ finding, repo, repoId, triage, person }) => ({
            id: finding.id,
            scanId: finding.scanId,
            repo,
            findingId: await unsealer.text(finding.findingId),
            fingerprint: finding.fingerprint,
            status: finding.status,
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
            plain: await openFindingPlain(unsealer, finding.plainJson),
            attackPath: await openAttackPath(unsealer, finding.attackPathJson),
            needsLogin: finding.needsLogin,
            estimatedSeverity: finding.estimatedSeverity,
            missingRepo: (await openMissingRepo(unsealer, finding.missingRepoJson)) ?? null,
            statusReusedFrom: finding.statusReusedFrom,
            createdAt: finding.createdAt.toISOString(),
            triage: triage ? triageView({ ...triage, note: await unsealer.textOrNull(triage.note) }, person) : null,
            earlierDecision: earlierOf({ repoId, earlierFingerprint: finding.earlierFingerprint }),
          })),
        ),
      catch: toDbError,
    });
  });

export const verifyOnlyScanEffect = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  scanId: string,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ verifyOnly: scans.verifyOnly })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.verifyOnly ?? false));

const repoIdOfFinding = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  repoName: string,
  fingerprint: string,
  kind: "full" | "diff",
): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ repoId: scans.repoId })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .innerJoin(scanRepos, eq(scanRepos.id, scans.repoId))
        .where(
          and(
            eq(scanFindings.tenantId, tenantId),
            ne(scans.status, "running"),
            kind === "diff" ? eq(scans.kind, "diff") : notDiffScanSql(),
            sameRepoNamed(tenantId, repoName),
            eq(scanFindings.fingerprint, fingerprint),
          ),
        )
        .limit(1),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows[0]?.repoId ?? null));

export const findingRepoIdEffect = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  repoName: string,
  fingerprint: string,
): Effect.Effect<string | null, DbError> => repoIdOfFinding(db, tenantId, repoName, fingerprint, "full");

export const diffFindingRepoIdEffect = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  repoName: string,
  fingerprint: string,
): Effect.Effect<string | null, DbError> => repoIdOfFinding(db, tenantId, repoName, fingerprint, "diff");

const DAY_MS = 86_400_000;

const RESOLVED_TARGET_MESSAGE = {
  fixed: "That Finding is marked fixed; point to a Finding that is still open",
  false_positive: "That Finding is a false positive; point to a Finding that is still open",
  accepted_risk: "That Finding is an accepted risk; point to a Finding that is still open",
} as const;

const FIXED_BY_SCAN_MESSAGE = "A later Scan found that Finding fixed; point to a Finding that is still open";
const DIFFERENT_BRANCH_MESSAGE =
  "Both Findings must appear in Scans of the same Branch. Pick one from this Branch's list";

const duplicateRefusal = (
  db: TenantDbType,
  tenantId: string,
  repoId: string,
  fingerprint: string,
  target: string,
  now: Date,
): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      if (target === fingerprint) return "A Finding cannot be a duplicate of itself";
      await lockAccount(db, "duplicate", tenantId, repoId);
      const shared = await db
        .select({ branchId: scans.branchId })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(
          and(
            eq(scanFindings.tenantId, tenantId),
            eq(scans.repoId, repoId),
            eq(scans.status, "succeeded"),
            eq(scans.skill, SCAN_RECORDS_PROFILE_SKILL),
            isNotNull(scans.branchId),
            inArray(scanFindings.fingerprint, [fingerprint, target]),
          ),
        )
        .groupBy(scans.branchId)
        .having(sql`count(distinct ${scanFindings.fingerprint}) = 2`);
      const branchIds = shared.flatMap((row) => (row.branchId ? [row.branchId] : []));
      if (branchIds.length === 0) return DIFFERENT_BRANCH_MESSAGE;
      const closed = await db
        .select({ branchId: scanRepoFindings.branchId })
        .from(scanRepoFindings)
        .where(
          and(
            eq(scanRepoFindings.tenantId, tenantId),
            inArray(scanRepoFindings.branchId, branchIds),
            eq(scanRepoFindings.fingerprint, target),
            eq(scanRepoFindings.state, "fixed_by_code"),
          ),
        );
      if (closed.length === branchIds.length) return FIXED_BY_SCAN_MESSAGE;
      const [kept] = await db
        .select({ status: scanFindingTriage.status, acceptedUntil: scanFindingTriage.acceptedUntil })
        .from(scanFindingTriage)
        .where(
          and(
            eq(scanFindingTriage.tenantId, tenantId),
            eq(scanFindingTriage.repoId, repoId),
            eq(scanFindingTriage.fingerprint, target),
          ),
        );
      if (kept?.status === "duplicate") return "That Finding is itself a duplicate; point to the Finding it keeps";
      const expired =
        kept?.status === "accepted_risk" && (!kept.acceptedUntil || kept.acceptedUntil.getTime() <= now.getTime());
      if (
        kept &&
        !expired &&
        (kept.status === "fixed" || kept.status === "false_positive" || kept.status === "accepted_risk")
      )
        return RESOLVED_TARGET_MESSAGE[kept.status];
      const pointing = await db
        .select({ id: scanFindingTriage.id })
        .from(scanFindingTriage)
        .where(
          and(
            eq(scanFindingTriage.tenantId, tenantId),
            eq(scanFindingTriage.repoId, repoId),
            eq(scanFindingTriage.status, "duplicate"),
            eq(scanFindingTriage.duplicateOf, fingerprint),
          ),
        )
        .limit(1);
      return pointing.length > 0 ? "Other Findings are duplicates that point to it; undo them first" : null;
    },
    catch: toDbError,
  });

const isUnproven = (
  db: Pick<AppDbType, "select">,
  tenantId: string,
  repoId: string,
  fingerprint: string,
  kind: "full" | "diff",
): Effect.Effect<boolean | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ status: scanFindings.status, commit: scans.commitSha, scanId: scans.id })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(
          and(
            eq(scanFindings.tenantId, tenantId),
            eq(scans.repoId, repoId),
            ne(scans.status, "running"),
            kind === "diff" ? eq(scans.kind, "diff") : notDiffScanSql(),
            eq(scanFindings.fingerprint, fingerprint),
          ),
        )
        .orderBy(desc(scans.createdAt), desc(scans.id)),
    catch: toDbError,
  }).pipe(
    Effect.map((records) => {
      const [latest] = records;
      if (!latest) return null;
      const newest = records.filter((record) =>
        latest.commit === null ? record.scanId === latest.scanId : record.commit === latest.commit,
      );
      return (
        newest.some((record) => record.status === "needs_validation") &&
        !newest.some((record) => record.status === "confirmed")
      );
    }),
  );

export const setTriageEffect = (
  db: TenantDbType,
  tenantId: string,
  repoId: string,
  body: FindingTriageBody,
  { userId, mayAcceptRisk }: DecisionMaker,
  now: Date,
  sealer: Sealer,
): Effect.Effect<FindingTriage, Forbidden | Invalid | ExternalError | DbError> =>
  Effect.gen(function* () {
    const accepting = body.status === "accepted_risk";
    const note = body.note?.trim() ? body.note : null;
    if (accepting && (body.acceptDays === undefined || !note))
      return yield* new Invalid({ message: "An accepted risk needs a reason and a number of days" });
    if (body.status === "false_positive" && !note) {
      const unproven =
        (yield* isUnproven(db, tenantId, repoId, body.fingerprint, "full")) ??
        (yield* isUnproven(db, tenantId, repoId, body.fingerprint, "diff"));
      if (unproven) return yield* new Invalid({ message: UNPROVEN_DISMISSAL_MESSAGE, code: FINDING_NEEDS_NOTE_CODE });
    }
    const duplicateOf = body.status === "duplicate" ? (body.duplicateOf ?? null) : null;
    if (body.status === "duplicate" && !duplicateOf)
      return yield* new Invalid({ message: "A duplicate needs the Finding it duplicates" });
    if (duplicateOf) {
      const refusal = yield* duplicateRefusal(db, tenantId, repoId, body.fingerprint, duplicateOf, now);
      if (refusal) return yield* new Invalid({ message: refusal });
    }
    if (body.signalId) {
      const warned = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: scanSignals.id })
            .from(scanSignals)
            .where(
              and(
                eq(scanSignals.id, body.signalId ?? ""),
                eq(scanSignals.tenantId, tenantId),
                eq(scanSignals.repoId, repoId),
                eq(scanSignals.fingerprint, body.fingerprint),
                eq(scanSignals.kind, WEAK_REASON_SIGNAL_KIND),
              ),
            ),
        catch: toDbError,
      });
      if (warned.length === 0)
        return yield* new Invalid({ message: "That Signal is not a weak-reason warning for this Finding" });
    }
    const actorPartyId = userId
      ? yield* Effect.tryPromise({ try: () => actorPartyOf(db, userId), catch: toDbError })
      : null;
    if (accepting && !actorPartyId) return yield* new Forbidden({ message: "Forbidden" });
    const acceptedUntil =
      accepting && body.acceptDays !== undefined ? new Date(now.getTime() + body.acceptDays * DAY_MS) : null;
    const sealedNote = yield* Effect.tryPromise({ try: () => sealer.textOrNull(note), catch: toExternalError });
    const noLiveRisk = or(
      ne(scanFindingTriage.status, "accepted_risk"),
      isNull(scanFindingTriage.acceptedUntil),
      lte(scanFindingTriage.acceptedUntil, now),
    );
    const saved = yield* Effect.tryPromise({
      try: async () => {
        const key = and(
          eq(scanFindingTriage.tenantId, tenantId),
          eq(scanFindingTriage.repoId, repoId),
          eq(scanFindingTriage.fingerprint, body.fingerprint),
        );
        await lockAccount(db, "decision", tenantId, repoId, body.fingerprint);
        const [previous] = await db.select().from(scanFindingTriage).where(key).for("update");
        const [row] = await db
          .insert(scanFindingTriage)
          .values({
            tenantId,
            repoId,
            fingerprint: body.fingerprint,
            status: body.status,
            note: sealedNote,
            acceptedUntil,
            duplicateOf,
            setByPartyId: actorPartyId,
          })
          .onConflictDoUpdate({
            target: [scanFindingTriage.tenantId, scanFindingTriage.repoId, scanFindingTriage.fingerprint],
            set: {
              status: body.status,
              note: sealedNote,
              acceptedUntil,
              duplicateOf,
              setByPartyId: actorPartyId,
              updatedAt: now,
            },
            setWhere: mayAcceptRisk ? undefined : noLiveRisk,
          })
          .returning();
        if (!row) return null;
        await insertAuditEntry(db, {
          actorPartyId,
          action: accepting ? "finding.risk.accepted" : "finding.triage.set",
          subjectId: row.id,
          tenantId,
          before: previous
            ? {
                status: previous.status,
                note: previous.note,
                acceptedUntil: previous.acceptedUntil?.toISOString() ?? null,
                duplicateOf: previous.duplicateOf,
              }
            : undefined,
          after: {
            fingerprint: body.fingerprint,
            status: body.status,
            note: sealedNote,
            acceptedUntil: acceptedUntil?.toISOString() ?? null,
            duplicateOf,
            signalId: body.signalId,
          },
        });
        const [person] = actorPartyId
          ? await db.select().from(partyPersons).where(eq(partyPersons.partyId, actorPartyId))
          : [];
        return triageView({ ...row, note }, person);
      },
      catch: toDbError,
    });
    return saved ?? (yield* new Forbidden({ message: LIVE_RISK_MESSAGE }));
  });
