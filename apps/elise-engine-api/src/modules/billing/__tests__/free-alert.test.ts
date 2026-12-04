import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { platformFreeSettings, platformMasterPlans, scans, tenantSubscriptions } from "@repo/db-elise/schema";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { freeAlertSvc } from "#/modules/billing/handlers";
import type { QueuedEmail } from "#/modules/email";

let test: TestDb;
let sent: QueuedEmail[];

const ENV = { FREE_PLAN: "true", OPERATOR_EMAIL: "operator@example.com", DASHBOARD_URL: "https://app.example.com" };

const send = async (mail: QueuedEmail) => {
  sent.push(mail);
};

const refuse = async () => {
  throw new Error("queue down");
};

const check = (env: Parameters<typeof freeAlertSvc>[1] = ENV, queue: typeof send = send) =>
  Effect.runPromise(freeAlertSvc(test.http, env, queue, new Date()));

const finishedAccount = async (slug: string) => {
  const { tenantId } = await seedTenant(test, slug);
  const repoId = await seedRepo(test, tenantId);
  await test.raw
    .insert(scans)
    .values(["one", "two"].map((name) => scanValues(tenantId, repoId, `${slug}-${name}`, "2026-01-15T10:00:00.000Z")));
  return tenantId;
};

beforeAll(async () => {
  test = await openTestDb();
  for (let index = 0; index < 99; index++) await finishedAccount(`free-${index}`);
  const payer = await finishedAccount("payer");
  const [plan] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "runner"));
  await test.raw
    .insert(tenantSubscriptions)
    .values({ tenantId: payer, planId: plan.id, status: "active", source: "grant" });
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  sent = [];
  await test.raw.update(platformFreeSettings).set({ alertSentAt: null });
});

describe("the operator's email about Free Accounts", () => {
  it("waits for the 100th Free Account with a finished Scan, and goes out once", async () => {
    await check();
    expect(sent).toEqual([]);

    await finishedAccount("hundredth");
    await check();
    await check();

    expect(sent).toEqual([
      { kind: "free-accounts-alert", to: "operator@example.com", accounts: 100, link: "https://app.example.com" },
    ]);
  });

  it("is tried again when it could not be queued", async () => {
    await expect(check(ENV, refuse)).rejects.toBeInstanceOf(Error);
    await check();

    expect(sent).toHaveLength(1);
  });

  it.each([
    ["with no operator address", { ...ENV, OPERATOR_EMAIL: undefined }],
    ["while Free is off", { ...ENV, FREE_PLAN: "false" }],
  ])("is not sent %s, and still goes out later", async (_name, env) => {
    await check(env);
    expect(sent).toEqual([]);

    await check();
    expect(sent).toHaveLength(1);
  });
});
