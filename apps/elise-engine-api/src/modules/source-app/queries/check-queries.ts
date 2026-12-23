import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { tenantRunners, tenantSourceAppInstalls, tenantSourceRepoChecks } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { RepoCheckRow } from "#/modules/source-app/types";

const columns = {
  id: tenantSourceRepoChecks.id,
  installId: tenantSourceRepoChecks.installId,
  repo: tenantSourceRepoChecks.repo,
  runnerId: tenantSourceRepoChecks.runnerId,
  ownerUserId: tenantSourceRepoChecks.ownerUserId,
  budgetCapUsd: tenantSourceRepoChecks.budgetCapUsd,
  enabled: tenantSourceRepoChecks.enabled,
  runnerRevokedAt: tenantRunners.revokedAt,
};

type Selected = {
  id: string;
  installId: string;
  repo: string;
  runnerId: string;
  ownerUserId: string;
  budgetCapUsd: string;
  enabled: boolean;
  runnerRevokedAt: Date | null;
};

const rowOf = ({ runnerRevokedAt, budgetCapUsd, enabled, ...rest }: Selected): RepoCheckRow => ({
  ...rest,
  budgetCapUsd: Number(budgetCapUsd),
  enabled: enabled && runnerRevokedAt === null,
});

export const installOfAccountEffect = (
  db: AppDbType,
  tenantId: string,
  installId: string,
): Effect.Effect<{ uninstalledAt: Date | null } | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ uninstalledAt: tenantSourceAppInstalls.uninstalledAt })
        .from(tenantSourceAppInstalls)
        .where(and(eq(tenantSourceAppInstalls.tenantId, tenantId), eq(tenantSourceAppInstalls.installId, installId))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const installTenantEffect = (
  db: AppDbType,
  installId: string,
): Effect.Effect<{ tenantId: string; uninstalledAt: Date | null } | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ tenantId: tenantSourceAppInstalls.tenantId, uninstalledAt: tenantSourceAppInstalls.uninstalledAt })
        .from(tenantSourceAppInstalls)
        .where(eq(tenantSourceAppInstalls.installId, installId)),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

const checksQuery = (db: AppDbType) =>
  db
    .select(columns)
    .from(tenantSourceRepoChecks)
    .innerJoin(tenantRunners, eq(tenantRunners.id, tenantSourceRepoChecks.runnerId));

export const listChecksEffect = (
  db: AppDbType,
  tenantId: string,
  installId: string,
): Effect.Effect<RepoCheckRow[], DbError> =>
  Effect.tryPromise({
    try: () =>
      checksQuery(db)
        .where(and(eq(tenantSourceRepoChecks.tenantId, tenantId), eq(tenantSourceRepoChecks.installId, installId)))
        .orderBy(asc(tenantSourceRepoChecks.repo)),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map(rowOf)));

export const findCheckEffect = (
  db: AppDbType,
  tenantId: string,
  checkId: string,
): Effect.Effect<RepoCheckRow | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      checksQuery(db).where(and(eq(tenantSourceRepoChecks.tenantId, tenantId), eq(tenantSourceRepoChecks.id, checkId))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => (row ? rowOf(row) : null)));

export const findRepoCheckEffect = (
  db: AppDbType,
  tenantId: string,
  installId: string,
  repo: string,
): Effect.Effect<RepoCheckRow | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      checksQuery(db).where(
        and(
          eq(tenantSourceRepoChecks.tenantId, tenantId),
          eq(tenantSourceRepoChecks.installId, installId),
          eq(tenantSourceRepoChecks.repo, repo),
        ),
      ),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => (row ? rowOf(row) : null)));

export const upsertCheckEffect = (
  db: AppDbType,
  check: {
    tenantId: string;
    installId: string;
    repo: string;
    runnerId: string;
    ownerUserId: string;
    budgetCapUsd: number;
  },
): Effect.Effect<string, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .insert(tenantSourceRepoChecks)
        .values({ ...check, budgetCapUsd: check.budgetCapUsd.toFixed(2), enabled: true })
        .onConflictDoUpdate({
          target: [tenantSourceRepoChecks.tenantId, tenantSourceRepoChecks.installId, tenantSourceRepoChecks.repo],
          set: {
            runnerId: check.runnerId,
            ownerUserId: check.ownerUserId,
            budgetCapUsd: check.budgetCapUsd.toFixed(2),
            enabled: true,
            updatedAt: new Date(),
          },
        })
        .returning({ id: tenantSourceRepoChecks.id }),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.id ?? ""));

export const disableCheckEffect = (db: AppDbType, tenantId: string, checkId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenantSourceRepoChecks)
        .set({ enabled: false, updatedAt: new Date() })
        .where(and(eq(tenantSourceRepoChecks.tenantId, tenantId), eq(tenantSourceRepoChecks.id, checkId))),
    catch: toDbError,
  }).pipe(Effect.asVoid);
