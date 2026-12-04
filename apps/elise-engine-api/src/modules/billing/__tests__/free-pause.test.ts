import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { platformFreeSettings, platformMasterPlans, scans, tenantSubscriptions } from "@repo/db-elise/schema";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import type { ScanState } from "#/schemas";

let test: TestDb;

const app = tenantRouteApp(() => test, { sessionUserId: async () => "admin" });

const FREE_ON = { FREE_PLAN: "true" };
const RUNNER_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";
const LAST_YEAR = "2025-01-15T10:00:00.000Z";

const AnswerSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }).nullable() });
const FreeBodySchema = z.object({ data: z.object({ free: z.object({ paused: z.boolean().optional() }).optional() }) });

const accountWith = async (slug: string, seeded: ScanState[] = []) => {
  const { tenantId } = await seedTenant(test, slug);
  const repoId = await seedRepo(test, tenantId);
  for (const [index, status] of seeded.entries()) {
    await test.raw.insert(scans).values(scanValues(tenantId, repoId, `${slug}-${index}`, LAST_YEAR, { status }));
  }
  return tenantId;
};

const pause = (paused: boolean) => test.raw.update(platformFreeSettings).set({ paused });

const start = async (tenantId: string) => {
  const res = await callAs(app, tenantId, "/scans", {
    method: "POST",
    body: { repo: "https://github.com/octocat/Hello-World", runner_id: RUNNER_ID },
    env: FREE_ON,
  });
  return [res.status, AnswerSchema.parse(await res.json()).error?.code ?? null];
};

const freeOf = async (tenantId: string, path: string) =>
  FreeBodySchema.parse(await (await callAs(app, tenantId, path, { env: FREE_ON })).json()).data.free;

beforeAll(async () => {
  test = await openTestDb();
  await pause(true);
});

afterAll(async () => {
  await test.close();
});

describe("while new Free Accounts are paused", () => {
  it.each<[string, ScanState[], number, string | null]>([
    ["refuses the first Scan of a new Account", [], 429, "FREE_PLAN_PAUSED"],
    ["refuses an Account whose Scans never succeeded", ["failed", "stopped"], 429, "FREE_PLAN_PAUSED"],
    ["keeps an Account that has finished a Scan on Free", ["succeeded"], 201, null],
  ])("%s", async (name, seeded, status, code) => {
    const tenantId = await accountWith(name.replaceAll(/\W+/g, "-"), seeded);

    expect(await start(tenantId)).toEqual([status, code]);
  });

  it("starts the first Scan of an Account on a paid Plan", async () => {
    const tenantId = await accountWith("payer");
    const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
    await test.raw.insert(tenantSubscriptions).values({ tenantId, planId: plan.id, status: "active", source: "grant" });

    expect(await start(tenantId)).toEqual([201, null]);
  });

  it.each(["/usage/plan", "/usage/credit"])("tells a new Account on %s, and no other", async (path) => {
    const slug = path.replaceAll("/", "-");

    expect((await freeOf(await accountWith(`new${slug}`), path))?.paused).toBe(true);
    expect((await freeOf(await accountWith(`old${slug}`, ["succeeded"]), path))?.paused).toBeUndefined();
  });
});

describe("with the pause off again", () => {
  it("starts the first Scan of a new Account", async () => {
    const tenantId = await accountWith("later");
    await pause(false);

    expect(await start(tenantId)).toEqual([201, null]);
  });
});
