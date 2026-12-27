import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLaunchNumbers } from "../launch-numbers";
import {
  accessMasterRoles,
  authUser,
  parties,
  partyMasterRoles,
  partyMasterTypes,
  partyPersons,
  partyRoles,
  platformMasterPlans,
  scanRepos,
  scans,
  tenants,
  tenantSubscriptions,
} from "../schema";
import { ensureTenantRoles, findTenantRole } from "../tenant-roles";
import { createTestDb } from "../test-db";

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url));

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

let test: TestDb;
beforeEach(async () => {
  test = await createTestDb(MIGRATIONS);
});
afterEach(async () => {
  await test.close();
});

async function seedPerson(email: string, emailVerified = true) {
  const [type] = await test.db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  const [party] = await test.db.insert(parties).values({ masterTypeId: type.id }).returning();
  await test.db.insert(partyPersons).values({ partyId: party.id, firstName: "Ada", lastName: "Rossi" });
  await test.db.insert(authUser).values({ id: email, name: "Ada Rossi", email, emailVerified, partyId: party.id });
  return party.id;
}

async function join(partyId: string, accountId: string) {
  await ensureTenantRoles(test.db, accountId);
  const role = await findTenantRole(test.db, accountId, "tenant_admin");
  if (!role) throw new Error("tenant_admin role missing");
  await test.db.insert(partyRoles).values({ partyId, tenantId: accountId, roleId: role.id, roleScope: role.scope });
}

async function seedAccount(slug: string) {
  const email = `${slug}@example.com`;
  const partyId = await seedPerson(email);
  const [account] = await test.db.insert(tenants).values({ partyId, name: slug, slug, timezone: "UTC" }).returning();
  await join(partyId, account.id);
  return { accountId: account.id, email };
}

let scanCount = 0;
async function seedScan(accountId: string, createdAt: string, overrides: Partial<typeof scans.$inferInsert> = {}) {
  const id = `scan-${++scanCount}`;
  const url = `https://github.com/octocat/${id}`;
  const [repo] = await test.db.insert(scanRepos).values({ tenantId: accountId, canonical: id, url }).returning();
  const status = overrides.status ?? "succeeded";
  await test.db.insert(scans).values({
    id,
    tenantId: accountId,
    repo: url,
    repoId: repo.id,
    status,
    skill: "security-audit",
    model: "claude-haiku-5-5",
    effort: "low",
    profile: "quick",
    maxBudgetUsd: "1.00",
    createdAt: new Date(createdAt),
    finishedAt: status === "running" ? null : new Date(createdAt),
    ...overrides,
  });
}

async function seedPlan(accountId: string, overrides: Partial<typeof tenantSubscriptions.$inferInsert>) {
  const [plan] = await test.db.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "solo"));
  const granted = overrides.source === "grant";
  await test.db.insert(tenantSubscriptions).values({
    tenantId: accountId,
    planId: plan.id,
    status: "active",
    source: "stripe",
    stripeCustomerId: granted ? null : `cus_${accountId}`,
    ...overrides,
  });
}

const noStarts = { cli: 0, cliWithoutHint: 0, agentLike: 0, agentAccounts: [], fixChecks: 0 };

describe("launch numbers", () => {
  it("counts a signup for each person whose email is verified", async () => {
    const acme = await seedAccount("acme");
    await join(await seedPerson("colleague@example.com"), acme.accountId);
    await seedPerson("unverified@example.com", false);

    expect(await readLaunchNumbers(test.db, [])).toMatchObject({ signups: 2 });
  });

  it("counts each Account with a succeeded Scan once, and no failed, stopped, live or demo Scan", async () => {
    const acme = await seedAccount("acme");
    await seedScan(acme.accountId, "2026-12-07T10:00:00Z");
    await seedScan(acme.accountId, "2026-12-08T10:00:00Z");
    for (const status of ["failed", "stopped", "running"] as const) {
      await seedScan((await seedAccount(status)).accountId, "2026-12-07T10:00:00Z", { status });
    }
    await seedScan((await seedAccount("demo")).accountId, "2026-12-07T10:00:00Z", { isDemo: true });

    expect(await readLaunchNumbers(test.db, [])).toMatchObject({ finishedAScan: 1 });
  });

  it.each([
    { second: "2026-12-14T00:00:00Z", status: "succeeded", expected: 1 },
    { second: "2026-12-13T23:59:59Z", status: "succeeded", expected: 0 },
    { second: "2026-12-14T00:00:00Z", status: "failed", expected: 0 },
  ] as const)(
    "counts $expected return Account for a $status Scan at $second after one on Monday 7 December",
    async ({ second, status, expected }) => {
      const acme = await seedAccount("acme");
      await seedScan(acme.accountId, "2026-12-07T10:00:00Z");
      await seedScan(acme.accountId, second, { status });

      expect(await readLaunchNumbers(test.db, [])).toMatchObject({ scannedInALaterWeek: expected });
    },
  );

  it("counts an Account as paying only while Stripe holds a live payment for it, never for a grant", async () => {
    await seedPlan((await seedAccount("monthly")).accountId, { billingInterval: "month" });
    await seedPlan((await seedAccount("lifetime")).accountId, { billingInterval: "lifetime" });
    await seedPlan((await seedAccount("late")).accountId, { status: "past_due" });
    await seedPlan((await seedAccount("grant")).accountId, { source: "grant" });
    for (const status of ["canceled", "unpaid", "incomplete"] as const) {
      await seedPlan((await seedAccount(status)).accountId, { status });
    }
    await seedAccount("free");

    expect(await readLaunchNumbers(test.db, [])).toMatchObject({ paying: 3 });
  });

  it.each([
    { by: "a login email", own: (mine: { accountId: string; email: string }) => mine.email.toUpperCase() },
    { by: "an Account ID", own: (mine: { accountId: string; email: string }) => mine.accountId },
  ])("leaves the operator's own Account and its people out of every number, named by $by", async ({ own }) => {
    const mine = await seedAccount("mine");
    await join(await seedPerson("tester@example.com"), mine.accountId);
    const customer = await seedAccount("customer");
    for (const { accountId } of [mine, customer]) {
      await seedScan(accountId, "2026-12-07T10:00:00Z");
      await seedScan(accountId, "2026-12-14T10:00:00Z");
      await seedPlan(accountId, {});
    }

    expect(await readLaunchNumbers(test.db, [own(mine)])).toEqual({
      signups: 1,
      finishedAScan: 1,
      scannedInALaterWeek: 1,
      paying: 1,
      ownAccountsLeftOut: 1,
      starts: { last4Weeks: noStarts, total: noStarts },
    });
  });

  it("counts CLI Scans, those a Coding agent looks to have started, their Accounts' first dates and Fix checks, for 4 weeks and in total", async () => {
    const own = await seedAccount("own");
    const ada = await seedAccount("ada");
    const bob = await seedAccount("bob");
    const cli = { startChannel: "cli" } as const;
    const hint = (terminal: boolean, agent: string) => ({ cliVersion: "0.28.0", terminal, json: false, agent });
    await seedScan(own.accountId, "2026-12-20T10:00:00Z", { ...cli, startHint: hint(false, "unknown") });
    await seedScan(ada.accountId, "2026-12-12T10:00:00Z", { ...cli, startHint: hint(true, "unknown") });
    await seedScan(ada.accountId, "2026-12-10T10:00:00Z", { ...cli, startHint: hint(false, "unknown") });
    await seedScan(ada.accountId, "2026-12-15T10:00:00Z", { ...cli, startHint: hint(false, "unknown") });
    await seedScan(bob.accountId, "2026-10-01T10:00:00Z", { ...cli, startHint: hint(true, "claude-code") });
    await seedScan(bob.accountId, "2026-08-01T10:00:00Z", { id: "parent" });
    await seedScan(bob.accountId, "2026-12-11T10:00:00Z", { ...cli, startHint: null });
    await seedScan(bob.accountId, "2026-12-11T11:00:00Z", { startChannel: "dashboard" });
    await seedScan(bob.accountId, "2026-12-12T10:00:00Z", { startChannel: "dashboard", fixCheckOf: "parent" });
    await seedScan(bob.accountId, "2026-09-12T10:00:00Z", { startChannel: "pull_request", fixCheckOf: "parent" });

    const { starts } = await readLaunchNumbers(test.db, [own.email], new Date("2026-12-28T12:00:00Z"));

    expect(starts).toEqual({
      last4Weeks: { cli: 4, cliWithoutHint: 1, agentLike: 2, agentAccounts: ["2026-12-10"], fixChecks: 1 },
      total: {
        cli: 5,
        cliWithoutHint: 1,
        agentLike: 3,
        agentAccounts: ["2026-10-01", "2026-12-10"],
        fixChecks: 2,
      },
    });
  });

  it("leaves out every Account the operator's login belongs to", async () => {
    const first = await seedAccount("first");
    const second = await seedAccount("second");
    const [login] = await test.db.select().from(authUser).where(eq(authUser.email, first.email));
    await join(login.partyId, second.accountId);

    expect(await readLaunchNumbers(test.db, [first.email])).toMatchObject({ signups: 0, ownAccountsLeftOut: 2 });
  });

  it("refuses an own value that matches nothing, without repeating it", async () => {
    const mine = await seedAccount("mine");

    await expect(readLaunchNumbers(test.db, [mine.email, "typo@example.com", "not-an-id"])).rejects.toThrow(
      /^--own values 2, 3 match no login email or Account ID$/,
    );
  });
});
