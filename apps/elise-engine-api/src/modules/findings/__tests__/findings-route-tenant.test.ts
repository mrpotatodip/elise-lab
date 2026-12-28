import { eq } from "drizzle-orm";
import { scanFindings, scanFindingTriage, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { giveDataKey } from "#/__tests__/sealed-test-helpers";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";

let test: TestDb;
let tenantId: string;
let otherTenantId: string;

const fp = (letter: string) => letter.repeat(64);
const FindingsBodySchema = z.object({ data: z.object({ findings: z.array(z.object({ findingId: z.string() })) }) });

const app = tenantRouteApp(() => test);

const listFindings = async (accountId: string, search = "") => {
  const res = await callAs(app, accountId, `/findings${search}`);
  return FindingsBodySchema.parse(await res.json()).data.findings.map((finding) => finding.findingId);
};

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "acme")).tenantId;
  otherTenantId = (await seedTenant(test, "other")).tenantId;
  const repoId = await seedRepo(test, tenantId);
  const otherRepoId = await seedRepo(test, otherTenantId);
  const mine = { skill: "full", branchId: await branchIdOf(test, repoId) } as const;
  const theirs = { skill: "full", branchId: await branchIdOf(test, otherRepoId) } as const;
  await test.raw
    .insert(scans)
    .values([
      scanValues(tenantId, repoId, "mine", "2026-11-01T00:00:00Z", mine),
      scanValues(otherTenantId, otherRepoId, "theirs", "2026-11-01T00:00:00Z", theirs),
    ]);
  await test.raw.insert(scanFindings).values([
    {
      tenantId,
      scanId: "mine",
      findingId: "F-MINE",
      fingerprint: fp("a"),
      status: "confirmed",
      severity: "high",
      title: "mine",
      class: "authz",
    },
    {
      tenantId: otherTenantId,
      scanId: "theirs",
      findingId: "F-THEIRS",
      fingerprint: fp("b"),
      status: "confirmed",
      severity: "high",
      title: "theirs",
      class: "authz",
    },
  ]);
});

afterAll(async () => {
  await test.close();
});

describe("PUT /findings/triage on a live accepted risk", () => {
  it("is refused for a member and saved for an admin", async () => {
    await giveDataKey(test, tenantId);
    const [finding] = await test.raw.select({ repoId: scans.repoId }).from(scans).where(eq(scans.id, "mine"));
    await test.raw.insert(scanFindingTriage).values({
      tenantId,
      repoId: finding.repoId,
      fingerprint: fp("a"),
      status: "accepted_risk",
      note: "behind the VPN",
      acceptedUntil: new Date(Date.now() + 86_400_000),
    });
    const body = { repo: "https://github.com/octocat/Hello-World", fingerprint: fp("a"), status: "open" };
    const reopenAs = async (admin: boolean) =>
      (
        await callAs(
          tenantRouteApp(() => test, {
            userHasPower: async (_c, _userId, _accountId, power) =>
              admin || power !== "company:findings:accepted_risk:update",
          }),
          tenantId,
          "/findings/triage",
          { method: "PUT", userId: "person", body },
        )
      ).status;

    expect([await reopenAs(false), await reopenAs(true)]).toEqual([403, 200]);
  });
});

describe("GET /findings as one account", () => {
  it("lists only the findings of the account in x-account-id", async () => {
    expect(await listFindings(tenantId)).toEqual(["F-MINE"]);
    expect(await listFindings(otherTenantId)).toEqual(["F-THEIRS"]);
  });

  it("returns nothing when the caller names another account's scan", async () => {
    expect(await listFindings(tenantId, "?scanId=theirs")).toEqual([]);
  });
});
