import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  authUser,
  platformMasterPlans,
  scanRunnerJobs,
  scans,
  tenantRunners,
  tenants,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { realAppDeps } from "#/lib/app-deps";
import type { ScanState } from "#/schemas";
import type { Bindings } from "#/types/variables";

let test: TestDb;

const app = tenantRouteApp(() => test, { startTrial: realAppDeps.startTrial });

const FREE_ON = { FREE_PLAN: "true" };
const RUNNER_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";
const NOW = new Date();
const THIS_MONTH = Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), 1);
const TODAY = Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate());
const NEXT_MIDNIGHT = new Date(TODAY + 24 * 60 * 60 * 1000).toISOString();
const YESTERDAY = new Date(TODAY - 1000).toISOString();

const AnswerSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }).nullable() });

type Seeded = { status: ScanState; createdAt?: string; resumes?: number };

const accountWith = async (slug: string, seeded: Seeded[] = []) => {
  const { tenantId, partyId } = await seedTenant(test, slug);
  await test.raw
    .insert(authUser)
    .values({ id: `${tenantId}-owner`, name: "Ada Rossi", email: `${slug}@example.com`, partyId });
  const repoId = await seedRepo(test, tenantId);
  for (const [index, { status, createdAt, resumes }] of seeded.entries()) {
    await test.raw.insert(scans).values(
      scanValues(tenantId, repoId, `${slug}-${index}`, createdAt ?? NOW.toISOString(), {
        status,
        resumesScanId: resumes === undefined ? null : `${slug}-${resumes}`,
      }),
    );
  }
  return tenantId;
};

const start = async (
  tenantId: string,
  env: Partial<Bindings> = FREE_ON,
  who = "owner",
  repo = "https://github.com/octocat/Hello-World",
) => {
  const res = await callAs(app, tenantId, "/scans", {
    method: "POST",
    body: { repo, runner_id: RUNNER_ID },
    env,
    userId: `${tenantId}-${who}`,
  });
  return { status: res.status, error: AnswerSchema.parse(await res.json()).error };
};

const subscribe = async (tenantId: string, status: "active" | "canceled" | "unpaid") => {
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status, source: "grant" });
};

const succeeded: Seeded = { status: "succeeded" };
const FOUR_USED = [succeeded, succeeded, succeeded, succeeded];
const ALL_USED = [...FOUR_USED, succeeded];

beforeAll(async () => {
  test = await openTestDb();
});

afterAll(async () => {
  await test.close();
});

describe("who is on Free", () => {
  it("starts a Runner Scan for an Account with no Plan, and no Trial", async () => {
    const tenantId = await accountWith("new");

    expect((await start(tenantId)).status).toBe(201);
    const [account] = await test.raw.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(account.trialEndsAt).toBeNull();
  });

  it("replaces a Trial that has ended", async () => {
    const tenantId = await accountWith("tried");
    await test.raw
      .update(tenants)
      .set({ trialEndsAt: new Date(THIS_MONTH - 1000) })
      .where(eq(tenants.id, tenantId));

    expect((await start(tenantId)).status).toBe(201);
  });

  it("takes in an Account whose Subscription has ended", async () => {
    const tenantId = await accountWith("lapsed", ALL_USED);
    await subscribe(tenantId, "canceled");

    expect((await start(tenantId)).error?.code).toBe("FREE_SCAN_LIMIT");
  });

  it.each([
    ["a paying Account", "active", 201, null],
    ["an unpaid Account whose Subscription has not ended", "unpaid", 429, "PAYMENT_FAILED"],
  ] as const)("leaves out %s", async (_name, status, answer, code) => {
    const tenantId = await accountWith(`paid-${status}`, ALL_USED);
    await subscribe(tenantId, status);

    const res = await start(tenantId);

    expect([res.status, res.error?.code ?? null]).toEqual([answer, code]);
  });

  it("is nobody while the switch is off: the first Scan starts the Trial", async () => {
    const tenantId = await accountWith("off", ALL_USED);

    expect((await start(tenantId, { FREE_PLAN: "false" })).status).toBe(201);
    const [account] = await test.raw.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(account.trialEndsAt).not.toBeNull();
  });
});

describe("Free runs 5 succeeded Scans a UTC day", () => {
  it.each<[string, Seeded[], number]>([
    ["4 succeeded", FOUR_USED, 201],
    ["5 succeeded", ALL_USED, 429],
    ["a running Scan, which holds a place", [...FOUR_USED, { status: "running" }], 429],
    ["a queued Scan, which holds a place", [...FOUR_USED, { status: "queued" }], 429],
    ["failed and stopped Scans, which use none", [...FOUR_USED, { status: "failed" }, { status: "stopped" }], 201],
    [
      "a Scan and the Resumed Scan that succeeded, which count once",
      [succeeded, succeeded, succeeded, { status: "failed" }, { ...succeeded, resumes: 3 }],
      201,
    ],
    ["yesterday's 5 Scans, which do not carry over", ALL_USED.map((s) => ({ ...s, createdAt: YESTERDAY })), 201],
    [
      "5 Scans of an earlier day and 4 today, with no monthly limit",
      [...FOUR_USED, ...ALL_USED.map((s) => ({ ...s, createdAt: YESTERDAY }))],
      201,
    ],
  ])("after %s", async (name, seeded, answer) => {
    const tenantId = await accountWith(name.replaceAll(/\W+/g, "-"), seeded);

    const res = await start(tenantId);

    expect([res.status, res.error?.code ?? null]).toEqual([answer, answer === 201 ? null : "FREE_SCAN_LIMIT"]);
  });

  it("lets only one of two starts at once take the last place", async () => {
    const tenantId = await accountWith("race", FOUR_USED);

    const answers = await Promise.all([start(tenantId), start(tenantId)]);

    expect(answers.map((res) => res.status).toSorted()).toEqual([201, 429]);
  });

  it("takes no limit on starts: 12 failed Scans today do not stop a 13th", async () => {
    const twelve = Array.from({ length: 12 }, (): Seeded => ({ status: "failed" }));
    const tenantId = await accountWith("busy", twelve);

    expect((await start(tenantId)).status).toBe(201);
  });
});

describe("only the owner starts on Free", () => {
  it("refuses another person of the Account, and starts for the owner", async () => {
    const tenantId = await accountWith("owned");

    const other = await start(tenantId, FREE_ON, "teammate");
    const owner = await start(tenantId);

    expect([other.status, other.error?.code, owner.status]).toEqual([403, "FREE_OWNER_ONLY", 201]);
  });

  it("asks nobody on a paid Plan", async () => {
    const tenantId = await accountWith("paid-teammate");
    await subscribe(tenantId, "active");

    expect((await start(tenantId, FREE_ON, "teammate")).status).toBe(201);
  });
});

describe("Runner Scans live at once: 10 on a paid Plan, 3 on Free", () => {
  const LIVE = { FREE_PLAN: "true", MAX_ACTIVE_SCANS: "10", MAX_ACTIVE_FREE_SCANS: "3" };
  const seedLive = async (tenantId: string, count: number) => {
    const [account] = await test.raw.select().from(tenants).where(eq(tenants.id, tenantId));
    const [runner] = await test.raw
      .insert(tenantRunners)
      .values({ tenantId, name: "box", createdBy: account.partyId, tokenHash: `${tenantId}-box` })
      .returning();
    for (let index = 0; index < count; index += 1) {
      const repoId = await seedRepo(test, tenantId, `https://github.com/octocat/live-${index}`);
      const id = `${tenantId}-live-${index}`;
      await test.raw.insert(scans).values(
        scanValues(tenantId, repoId, id, new Date().toISOString(), {
          status: "running",
          skill: "full",
          updatedAt: new Date(),
        }),
      );
      await test.raw.insert(scanRunnerJobs).values({
        scanId: id,
        tenantId,
        runnerId: runner.id,
        state: "claimed",
        repoUrl: "https://github.com/octocat/x",
        prompt: "p",
        optionsJson: "{}",
        priorsJson: "",
      });
    }
  };

  it.each<[string, boolean, number, number, string | null]>([
    ["Free with 2 live", false, 2, 201, null],
    ["Free with 3 live", false, 3, 429, "TOO_MANY_ACTIVE_SCANS"],
    ["a paid Plan with 9 live", true, 9, 201, null],
    ["a paid Plan with 10 live", true, 10, 429, "TOO_MANY_ACTIVE_SCANS"],
  ])("starts a Scan on %s", async (name, paid, live, status, code) => {
    const tenantId = await accountWith(`live-${name.replaceAll(" ", "-")}`);
    if (paid) await subscribe(tenantId, "active");
    await seedLive(tenantId, live);

    const res = await start(tenantId, LIVE, "owner", "https://github.com/octocat/fresh");

    expect([res.status, res.error?.code ?? null]).toEqual([status, code]);
  });
});

describe("Free shows the Scans left and the reset date", () => {
  const FreeBodySchema = z.object({
    data: z.object({
      trial: z.unknown().optional(),
      planKey: z.string().nullable().optional(),
      free: z
        .object({ scanLimit: z.number(), scansLeft: z.number(), resetsAt: z.string(), period: z.string().optional() })
        .nullable()
        .optional(),
    }),
  });
  const read = async (tenantId: string, path: string, env: { FREE_PLAN: string }) =>
    FreeBodySchema.parse(await (await callAs(app, tenantId, path, { env, userId: `${tenantId}-owner` })).json()).data;

  it.each(["/usage/plan", "/usage/credit"])("on %s, with no Trial beside it", async (path) => {
    const tenantId = await accountWith(`shown${path.replaceAll("/", "-")}`, [succeeded, { status: "failed" }]);

    const data = await read(tenantId, path, FREE_ON);

    expect(data.free).toEqual({ scanLimit: 5, scansLeft: 4, resetsAt: NEXT_MIDNIGHT, period: "day" });
    expect(data.trial).toBeUndefined();
  });

  it.each(["/usage/plan", "/usage/credit"])("and %s says nothing of Free while the switch is off", async (path) => {
    const tenantId = await accountWith(`hidden${path.replaceAll("/", "-")}`);

    expect((await read(tenantId, path, { FREE_PLAN: "false" })).free).toBeUndefined();
  });
});
