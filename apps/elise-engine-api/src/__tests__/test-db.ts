import { createTestDb } from "@repo/db-elise/test-db";
import { isLiveScanState } from "#/modules/scan-lifecycle";
import {
  parties,
  partyMasterTypes,
  partyPersons,
  scanRepoBranches,
  scanRepos,
  scans,
  tenants,
} from "@repo/db-elise/schema";
import { and, eq, sql } from "drizzle-orm";
import type { Effect } from "effect";
import type { DbConnectType, PoolDbType, TenantDbType } from "#/lib/db-connection";
import { effectInCallback, type DbError } from "#/lib/effect-query";

export async function openTestDb() {
  const { db, close } = await createTestDb(MIGRATIONS_DIR);
  // SAFETY: the queries under test use only select, insert, update, delete and transaction, which pglite supports like Neon's HTTP driver.
  const http: DbConnectType = db as never;
  // SAFETY: the same calls, plus transaction, which pglite and Neon's pool driver both support.
  const pool: PoolDbType = db as never;
  return { http, pool, raw: db, close };
}

export type TestDb = Awaited<ReturnType<typeof openTestDb>>;

export const asTenant = <T>(test: TestDb, accountId: string, run: (db: TenantDbType) => Promise<T>): Promise<T> =>
  test.raw.transaction(async (tx) => {
    await tx.execute(sql`set local role elise_app`);
    await tx.execute(sql`select set_config('app.tenant_id', ${accountId}, true)`);
    // SAFETY: the pglite transaction answers the same calls as the pg transaction the route's real wrapper passes.
    return run(tx as never);
  });

export const asTenantEffect = <A, E>(
  test: TestDb,
  accountId: string,
  make: (db: TenantDbType) => Effect.Effect<A, E>,
): Effect.Effect<A, E | DbError> => effectInCallback((callback) => asTenant(test, accountId, callback), make);

export async function seedTenant(test: TestDb, slug = "acme") {
  const [type] = await test.raw.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  const [party] = await test.raw.insert(parties).values({ masterTypeId: type.id }).returning();
  await test.raw.insert(partyPersons).values({ partyId: party.id, firstName: "Ada", lastName: "Rossi" });
  const [tenant] = await test.raw
    .insert(tenants)
    .values({ partyId: party.id, ownerPartyId: party.id, name: slug, slug, timezone: "UTC" })
    .returning();
  return { tenantId: tenant.id, partyId: party.id };
}

export async function seedRepo(test: TestDb, tenantId: string, url = "https://github.com/octocat/Hello-World") {
  const canonical = url
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/(\.git)?\/?$/, "")
    .toLowerCase();
  const [repo] = await test.raw
    .insert(scanRepos)
    .values({ tenantId, canonical, url, defaultBranch: "main" })
    .onConflictDoNothing()
    .returning();
  if (repo) {
    await test.raw.insert(scanRepoBranches).values({ tenantId, repoId: repo.id, name: "main" });
    return repo.id;
  }
  const [existing] = await test.raw.select().from(scanRepos).where(eq(scanRepos.tenantId, tenantId));
  return existing.id;
}

export async function branchIdOf(test: TestDb, repoId: string, name = "main") {
  const [branch] = await test.raw
    .select({ id: scanRepoBranches.id })
    .from(scanRepoBranches)
    .where(and(eq(scanRepoBranches.repoId, repoId), eq(scanRepoBranches.name, name)));
  return branch.id;
}

export const scanValues = (
  tenantId: string,
  repoId: string,
  id: string,
  createdAt: string,
  overrides: Partial<typeof scans.$inferInsert> = {},
): typeof scans.$inferInsert => {
  const status = overrides.status ?? "succeeded";
  return {
    id,
    tenantId,
    repo: "https://github.com/octocat/Hello-World",
    repoId,
    status,
    skill: "lite",
    model: "claude-haiku-5-5",
    effort: "low",
    profile: "quick",
    maxBudgetUsd: "1.00",
    createdAt: new Date(createdAt),
    finishedAt: isLiveScanState(status) ? null : new Date(createdAt),
    ...overrides,
  };
};
