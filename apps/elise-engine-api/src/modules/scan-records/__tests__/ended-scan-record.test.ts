import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scanFindings, scanRepoBranches, scans } from "@repo/db-elise/schema";
import { fakeBindings, TEST_DATA_MASTER_KEY } from "#/__tests__/fake-bindings";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { recordScanTxSvc } from "#/modules/scan-records/handlers";
import type { ScanParams } from "#/schemas";

const REPO = "https://github.com/octocat/Hello-World";
const FINDINGS = JSON.stringify([
  {
    verdict: "confirmed",
    fingerprint: "SQLI-1",
    title: "Missing tenant filter",
    class: "injection",
    description: "reads another tenant's data",
    severity: { overall_severity: "high" },
    evidence: [{ file: "src/orders.ts", line: 1, description: "the query has no tenant filter" }],
    remediation: { strategy: "add the tenant filter" },
  },
]);

let test: TestDb;
let acme: string;
let repoId: string;
let tick = 0;
const bindings = fakeBindings();

beforeAll(async () => {
  test = await openTestDb();
  acme = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, acme, REPO);
});

afterAll(async () => {
  await test.close();
});

const scanWithResults = async (scanId: string, over: Partial<typeof scans.$inferInsert>): Promise<ScanParams> => {
  tick += 1;
  const createdAt = new Date(Date.UTC(2026, 10, 1, 0, tick)).toISOString();
  await test.raw.insert(scans).values(scanValues(acme, repoId, scanId, createdAt, { skill: "full", ...over }));
  bindings.store.set(`accounts/${acme}/scans/${scanId}/findings.json`, FINDINGS);
  bindings.store.set(`accounts/${acme}/scans/${scanId}/REPORT.md`, "# Report");
  return {
    scanId,
    accountId: acme,
    repo: REPO,
    options: { skill: "full", model: "claude-haiku-5-5", effort: "low", profile: "quick", maxBudgetUsd: 1 },
    createdAt,
  };
};

const rowOf = async (scanId: string) => (await test.raw.select().from(scans).where(eq(scans.id, scanId)))[0];
const findingsOf = (scanId: string) => test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, scanId));
const env = { REPORTS: bindings.env.REPORTS, DATA_MASTER_KEY: TEST_DATA_MASTER_KEY };

describe("recording a Scan's results", () => {
  it.each(["succeeded", "failed", "stopped"] as const)(
    "drops the results sent for a Scan that already ended as %s",
    async (ended) => {
      const params = await scanWithResults(`ended-${ended}`, {
        status: ended,
        finishedAt: new Date(),
        branch: "main",
      });
      const before = await rowOf(params.scanId);

      await Effect.runPromise(recordScanTxSvc(test.pool, env, params, "succeeded", null, null));

      expect([await rowOf(params.scanId), await findingsOf(params.scanId)]).toEqual([before, []]);
    },
  );

  it("reads the Scan and writes its results in one transaction, so nothing it wrote stays when a later write fails", async () => {
    const params = await scanWithResults("rolled-back", { status: "running", branch: "feature-x" });

    const outOfRange = {
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.01,
      turns: 2 ** 40,
      durationMs: null,
    };

    await Effect.runPromise(Effect.flip(recordScanTxSvc(test.pool, env, params, "succeeded", null, outOfRange)));

    const branches = await test.raw
      .select()
      .from(scanRepoBranches)
      .where(and(eq(scanRepoBranches.repoId, repoId), eq(scanRepoBranches.name, "feature-x")));
    expect([(await rowOf("rolled-back")).status, branches]).toEqual(["running", []]);
  });
});
