import { eq } from "drizzle-orm";
import {
  authUser,
  platformMasterPlans,
  scanRunnerJobs,
  scans,
  tenantCliAccess,
  tenantRunners,
  tenantSubscriptions,
} from "@repo/db-elise";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { realAppDeps } from "#/lib/app-deps";
import { liveScanStateSql } from "#/modules/scan-lifecycle";
import { RUNNER_JOB_NOT_CONNECTED } from "#/modules/runners/constants";
import { RESUME_RUNNER_GONE_MESSAGE } from "#/modules/scans/constants";

const NOW = new Date("2026-12-15T09:00:00Z");
const REPO = "https://github.com/octocat/Hello-World";

let test: TestDb;
let tenantId: string;
let otherTenantId: string;
let adaId: string;
let bobId: string;
let adaRunnerId: string;
let bobRunnerId: string;
let strangerRunnerId: string;
let counter = 0;

const CLI_USERS: Record<string, string> = {};
const CLI_ACCESS_IDS: Record<string, string> = {};
const app = tenantRouteApp(() => test, {
  connectedRunnerSources: realAppDeps.connectedRunnerSources,
  cliAccess: async (_c, token) => {
    const userId = CLI_USERS[token];
    return userId === undefined
      ? null
      : { id: CLI_ACCESS_IDS[token], userId, accountId: tenantId, scope: "start", mayRecordDecisions: false };
  },
});

const ErrorSchema = z.object({ error: z.object({ message: z.string() }).nullable() });
const ListSchema = z.object({ data: z.array(z.object({ id: z.string(), mine: z.boolean() })) });

const newUser = async (slug: string) => {
  const party = await seedTenant(test, slug);
  const id = crypto.randomUUID();
  await test.raw
    .insert(authUser)
    .values({ id, name: slug, email: `${slug}@example.com`, emailVerified: true, partyId: party.partyId });
  return { id, partyId: party.partyId };
};

const newRunner = async (tenant: string, createdBy: string, name: string) => {
  const [row] = await test.raw
    .insert(tenantRunners)
    .values({ tenantId: tenant, name, createdBy, tokenHash: `${name}-token`, pairedAt: NOW })
    .returning();
  return row.id;
};

const startOn = (runnerId: string, as: { userId?: string; bearer?: string }, extra: { fix_check_of?: string } = {}) =>
  callAs(app, tenantId, "/scans", { method: "POST", body: { repo: REPO, runner_id: runnerId, ...extra }, ...as });

const messageOf = async (res: Response) => ErrorSchema.parse(await res.json()).error?.message;

const refused = async (res: Response) => ({ status: res.status, message: await messageOf(res) });
const NOT_CONNECTED = { status: 400, message: RUNNER_JOB_NOT_CONNECTED };
const RESUME_GONE = { status: 400, message: RESUME_RUNNER_GONE_MESSAGE };

const seedFailedScan = async (runnerId: string) => {
  counter += 1;
  const scanId = `owner-scan-${counter}`;
  const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/owner-${counter}`);
  await test.raw.insert(scans).values(
    scanValues(tenantId, repoId, scanId, NOW.toISOString(), {
      status: "failed",
      skill: "full",
      profile: "standard",
      maxBudgetUsd: "7.00",
      ref: "main",
      error: "the agent crashed",
      updatedAt: NOW,
    }),
  );
  await test.raw.insert(scanRunnerJobs).values({
    scanId,
    tenantId,
    runnerId,
    state: "failed",
    repoUrl: REPO,
    ref: "main",
    prompt: "p",
    optionsJson: JSON.stringify({
      skill: "full",
      model: "claude-sonnet-5-5",
      effort: "high",
      profile: "standard",
      maxBudgetUsd: 7,
    }),
    priorsJson: "",
  });
  return scanId;
};

beforeAll(async () => {
  test = await openTestDb();
  ({ tenantId } = await seedTenant(test, "owner-account"));
  ({ tenantId: otherTenantId } = await seedTenant(test, "owner-other"));
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: pro.id, status: "active", source: "grant" });
  const ada = await newUser("ada");
  const bob = await newUser("bob");
  adaId = ada.id;
  bobId = bob.id;
  adaRunnerId = await newRunner(tenantId, ada.partyId, "ada-laptop");
  bobRunnerId = await newRunner(tenantId, bob.partyId, "bob-laptop");
  strangerRunnerId = await newRunner(otherTenantId, ada.partyId, "stranger-laptop");
  CLI_USERS["elc_ada"] = adaId;
  CLI_USERS["elc_bob"] = bobId;
  for (const [token, personId] of [
    ["elc_ada", ada.partyId],
    ["elc_bob", bob.partyId],
  ] as const) {
    const [access] = await test.raw
      .insert(tenantCliAccess)
      .values({ tenantId, personId, name: token, scope: "start", tokenHash: `${token}-hash`, approvedAt: NOW })
      .returning();
    CLI_ACCESS_IDS[token] = access.id;
  }
});

afterEach(async () => {
  await test.raw.update(scans).set({ status: "failed", finishedAt: NOW }).where(liveScanStateSql());
});

afterAll(async () => {
  await test.close();
});

describe("starting a Scan on a Runner", () => {
  it("lets the Runner owner start a Scan on it", async () => {
    const res = await startOn(adaRunnerId, { userId: adaId });

    expect(res.status).toBe(201);
  });

  it("refuses a member on a teammate's Runner with the answer for a Runner of another Account", async () => {
    const teammate = await startOn(adaRunnerId, { userId: bobId });
    const stranger = await startOn(strangerRunnerId, { userId: bobId });

    expect(await refused(teammate)).toEqual(NOT_CONNECTED);
    expect(await refused(stranger)).toEqual(NOT_CONNECTED);
  });

  it("gives an admin no exception, however many Powers the Role holds", async () => {
    const admin = tenantRouteApp(() => test, {
      connectedRunnerSources: realAppDeps.connectedRunnerSources,
      userHasPower: async () => true,
    });
    const res = await callAs(admin, tenantId, "/scans", {
      method: "POST",
      body: { repo: REPO, runner_id: bobRunnerId },
      userId: adaId,
    });

    expect(await refused(res)).toEqual(NOT_CONNECTED);
  });

  it("refuses a fix-check Scan on a teammate's Runner", async () => {
    const res = await startOn(adaRunnerId, { userId: bobId }, { fix_check_of: "owner-first-scan" });

    expect(await refused(res)).toEqual(NOT_CONNECTED);
  });

  it("holds for an elc_ token that names a teammate's Runner, and lets the owner's token through", async () => {
    const teammateToken = await startOn(adaRunnerId, { bearer: "elc_bob" });
    const allowed = await startOn(adaRunnerId, { bearer: "elc_ada" });

    expect(await refused(teammateToken)).toEqual(NOT_CONNECTED);
    expect(allowed.status).toBe(201);
  });

  it("refuses the shared service token, which carries no person", async () => {
    const res = await startOn(adaRunnerId, {});

    expect(await refused(res)).toEqual(NOT_CONNECTED);
  });
});

describe("resuming a Scan on a Runner", () => {
  const resumeOnAdasRunner = async (as: { userId?: string; bearer?: string }) => {
    const old = await seedFailedScan(adaRunnerId);
    return callAs(app, tenantId, `/scans/${old}/resume`, { method: "POST", ...as });
  };

  it("lets the Runner owner resume", async () => {
    const res = await resumeOnAdasRunner({ userId: adaId });

    expect(res.status).toBe(201);
  });

  it.each([
    { who: "a teammate", as: { userId: bobId } },
    { who: "a teammate's elc_ token", as: { bearer: "elc_bob" } },
    { who: "the shared token", as: {} },
  ])("refuses $who", async ({ as }) => {
    const res = await resumeOnAdasRunner(as);

    expect(await refused(res)).toEqual(RESUME_GONE);
  });
});

describe("listing Runners", () => {
  it("marks only the caller's own Runners as mine", async () => {
    const as = async (userId: string) =>
      ListSchema.parse(await (await callAs(app, tenantId, "/runners", { userId })).json()).data.map(({ id, mine }) => [
        id,
        mine,
      ]);

    expect((await as(adaId)).toSorted()).toEqual(
      [
        [adaRunnerId, true],
        [bobRunnerId, false],
      ].toSorted(),
    );
    expect((await as(bobId)).toSorted()).toEqual(
      [
        [adaRunnerId, false],
        [bobRunnerId, true],
      ].toSorted(),
    );
  });
});
