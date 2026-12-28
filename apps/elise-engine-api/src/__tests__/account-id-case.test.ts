import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { authUser } from "@repo/db-elise";
import { scanUploadArchives, tenantRunners } from "@repo/db-elise/schema";
import { lockWatcher } from "#/__tests__/account-locks";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { giveDataKey } from "#/__tests__/sealed-test-helpers";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { openTestDb, seedTenant, type TestDb } from "#/__tests__/test-db";
import { zipOf } from "#/__tests__/zip-fixture";

let test: TestDb;
let accountId: string;

const watcher = lockWatcher(() => test);
const app = tenantRouteApp(() => test, { sessionUserId: async () => "ada", withTenant: watcher.withTenant });

const IdSchema = z.object({ data: z.object({ id: z.string() }) });
const ArchivesSchema = z.object({ data: z.object({ archives: z.array(z.object({ label: z.string() })) }) });

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  accountId = seeded.tenantId;
  await giveDataKey(test, accountId);
  await test.raw
    .insert(authUser)
    .values({ id: "ada", name: "Ada Rossi", email: "ada@example.com", partyId: seeded.partyId });
});

afterAll(async () => {
  await test.close();
});

describe("an Account ID written in capital letters", () => {
  it("takes the same Free place lock as the lowercase one when a Runner is added", async () => {
    const add = async (as: string) =>
      (await callAs(app, as, "/runners", { method: "POST", body: { name: "Box" }, env: { FREE_PLAN: "true" } })).status;
    watcher.held.length = 0;
    const statuses = [await add(accountId), await add(accountId.toUpperCase())];
    const runners = await test.raw.select().from(tenantRunners).where(eq(tenantRunners.tenantId, accountId));

    expect([statuses, runners.length]).toEqual([[201, 201], 2]);
    const [lower, upper] = watcher.held.filter((locks) => locks.length > 0);
    expect(lower).toHaveLength(1);
    expect(upper).toEqual(lower);
  });

  const uploadInCapitals = async (repo: string) => {
    const created = await callAs(app, accountId, "/repos", { method: "POST", body: { provider: "upload", repo } });
    const { id: appId } = IdSchema.parse(await created.json()).data;
    const { env, store } = fakeBindings();
    const saved = await app.fetch(
      new Request(`http://localhost/repos/${appId}/archives?label=app.zip`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_TOKEN}`,
          "x-account-id": accountId.toUpperCase(),
          "content-type": "application/zip",
        },
        body: zipOf([{ name: "a.ts", text: "x" }]),
      }),
      env,
      testExecutionContext,
    );
    return { appId, status: saved.status, keys: [...store.keys()] };
  };

  it("stores a zip under the lowercase ID", async () => {
    const { appId, status, keys } = await uploadInCapitals("Billing");
    const [row] = await test.raw.select().from(scanUploadArchives).where(eq(scanUploadArchives.repoId, appId));

    expect(status).toBe(201);
    expect([row.r2Key, ...keys].every((key) => key.startsWith(`accounts/${accountId}/`))).toBe(true);
  });

  it("seals a zip's name so that both spellings read it", async () => {
    const { appId } = await uploadInCapitals("Payments");
    const labelsAs = async (as: string) =>
      ArchivesSchema.parse(await (await callAs(app, as, `/repos/${appId}/archives`)).json()).data.archives.map(
        (archive) => archive.label,
      );

    expect([await labelsAs(accountId), await labelsAs(accountId.toUpperCase())]).toEqual([["app.zip"], ["app.zip"]]);
  });
});
