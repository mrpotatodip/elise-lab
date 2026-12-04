import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { platformMasterPlans, scans, tenants, tenantSubscriptions } from "@repo/db-elise/schema";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { realAppDeps } from "#/lib/app-deps";
import type { ScanState } from "#/schemas";

let test: TestDb;

const app = tenantRouteApp(() => test, { startTrial: realAppDeps.startTrial, sessionUserId: async () => "admin" });

const FREE_ON = { FREE_PLAN: "true" };
const RUNNER_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";
const NOW = new Date();
const THIS_MONTH = Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), 1);
const NEXT_MONTH = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 1)).toISOString();
const LAST_MONTH = new Date(THIS_MONTH - 1000).toISOString();

const AnswerSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }).nullable() });

type Seeded = { status: ScanState; createdAt?: string; resumes?: number };

const accountWith = async (slug: string, seeded: Seeded[] = []) => {
  const { tenantId } = await seedTenant(test, slug);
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

const start = async (tenantId: string, name = "one", env: { FREE_PLAN: string } = FREE_ON) => {
  const res = await callAs(app, tenantId, "/scans", {
    method: "POST",
    body: { repo: `https://github.com/octocat/${name}`, runner_id: RUNNER_ID },
    env,
  });
  return { status: res.status, error: AnswerSchema.parse(await res.json()).error };
};

const subscribe = async (tenantId: string, status: "active" | "canceled" | "unpaid") => {
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
  await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status, source: "grant" });
};

const succeeded: Seeded = { status: "succeeded" };
const THREE_USED = [succeeded, succeeded, succeeded];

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
    const tenantId = await accountWith("lapsed", THREE_USED);
    await subscribe(tenantId, "canceled");

    expect((await start(tenantId)).error?.code).toBe("FREE_SCAN_LIMIT");
  });

  it.each([
    ["a paying Account", "active", 201, null],
    ["an unpaid Account whose Subscription has not ended", "unpaid", 429, "PAYMENT_FAILED"],
  ] as const)("leaves out %s", async (_name, status, answer, code) => {
    const tenantId = await accountWith(`paid-${status}`, THREE_USED);
    await subscribe(tenantId, status);

    const res = await start(tenantId);

    expect([res.status, res.error?.code ?? null]).toEqual([answer, code]);
  });

  it("is nobody while the switch is off: the first Scan starts the Trial", async () => {
    const tenantId = await accountWith("off", THREE_USED);

    expect((await start(tenantId, "one", { FREE_PLAN: "false" })).status).toBe(201);
    const [account] = await test.raw.select().from(tenants).where(eq(tenants.id, tenantId));
    expect(account.trialEndsAt).not.toBeNull();
  });
});

describe("Free runs 3 succeeded Scans a month", () => {
  it.each<[string, Seeded[], number]>([
    ["2 succeeded", [succeeded, succeeded], 201],
    ["3 succeeded", THREE_USED, 429],
    ["a running Scan, which holds a place", [succeeded, succeeded, { status: "running" }], 429],
    ["a queued Scan, which holds a place", [succeeded, succeeded, { status: "queued" }], 429],
    [
      "failed and stopped Scans, which use none",
      [succeeded, succeeded, { status: "failed" }, { status: "stopped" }],
      201,
    ],
    [
      "a Scan and the Resumed Scan that succeeded, which count once",
      [succeeded, { status: "failed" }, { ...succeeded, resumes: 1 }],
      201,
    ],
    [
      "last month's Scans, which do not carry over",
      [{ ...succeeded, createdAt: LAST_MONTH }, succeeded, succeeded],
      201,
    ],
  ])("after %s", async (name, seeded, answer) => {
    const tenantId = await accountWith(name.replaceAll(/\W+/g, "-"), seeded);

    const res = await start(tenantId);

    expect([res.status, res.error?.code ?? null]).toEqual([answer, answer === 201 ? null : "FREE_SCAN_LIMIT"]);
  });

  it("lets only one of two starts at once take the last place", async () => {
    const tenantId = await accountWith("race", [succeeded, succeeded]);

    const answers = await Promise.all([start(tenantId, "left"), start(tenantId, "right")]);

    expect(answers.map((res) => res.status).toSorted()).toEqual([201, 429]);
  });

  it("takes at most 10 Scan starts a day", async () => {
    const nine = Array.from({ length: 9 }, (): Seeded => ({ status: "failed" }));
    const tenantId = await accountWith("busy", nine);

    expect((await start(tenantId, "tenth")).status).toBe(201);
    const eleventh = await start(tenantId, "eleventh");

    expect([eleventh.status, eleventh.error?.code]).toEqual([429, "FREE_DAILY_START_LIMIT"]);
  });
});

describe("Free shows the Scans left and the reset date", () => {
  const FreeBodySchema = z.object({
    data: z.object({
      trial: z.unknown().optional(),
      planKey: z.string().nullable().optional(),
      free: z.object({ scanLimit: z.number(), scansLeft: z.number(), resetsAt: z.string() }).nullable().optional(),
    }),
  });
  const read = async (tenantId: string, path: string, env: { FREE_PLAN: string }) =>
    FreeBodySchema.parse(await (await callAs(app, tenantId, path, { env })).json()).data;

  it.each(["/usage/plan", "/usage/credit"])("on %s, with no Trial beside it", async (path) => {
    const tenantId = await accountWith(`shown${path.replaceAll("/", "-")}`, [succeeded, { status: "failed" }]);

    const data = await read(tenantId, path, FREE_ON);

    expect(data.free).toEqual({ scanLimit: 3, scansLeft: 2, resetsAt: NEXT_MONTH });
    expect(data.trial).toBeUndefined();
  });

  it.each(["/usage/plan", "/usage/credit"])("and %s says nothing of Free while the switch is off", async (path) => {
    const tenantId = await accountWith(`hidden${path.replaceAll("/", "-")}`);

    expect((await read(tenantId, path, { FREE_PLAN: "false" })).free).toBeUndefined();
  });
});
