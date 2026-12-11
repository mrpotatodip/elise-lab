import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { FindingListSchema, RepoFindingListSchema } from "@repo/contracts/elise";
import { scanFindings, scans } from "@repo/db-elise/schema";
import { fakeBindings, TEST_DATA_MASTER_KEY } from "#/__tests__/fake-bindings";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { resolveScanBranchEffect } from "#/modules/branches";
import { listRepoFindingsSvc } from "#/modules/repos/handlers";
import { saveScanFilesEffect } from "#/modules/scan-store";
import { recordSealedScanSvc } from "#/modules/scan-records/handlers";
import { sealerEffect } from "#/modules/sealed-data";
import type { ScanParams } from "#/schemas";

const REPO = "https://github.com/octocat/Hello-World";
const SEALED = /^sealed:v1:/;
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const EnvelopeSchema = z.object({ data: FindingListSchema });

let test: TestDb;
let acme: string;
let repoId: string;
let tick = 0;
const bindings = fakeBindings();
const app = tenantRouteApp(() => test);

const PLAIN = {
  summary: "Any customer can open another customer's orders.",
  who: "Any signed-in customer",
  what_happens: "They could read other customers' orders.",
  fix: "Check the customer on every order lookup.",
};

const STEPS = [
  { kind: "entrypoint", label: "Customer asks for an order", file: "src/routes.ts", line: 4 },
  { kind: "propagation", label: "Order number goes on unchecked", file: "src/orders.ts", line: 9 },
  { kind: "sink", label: "Any order is returned", file: "src/orders.ts", line: 21 },
];

const record = (id: string, extra: { plain?: typeof PLAIN; trace?: unknown[]; fix_at?: number } = {}) => ({
  verdict: "confirmed",
  fingerprint: id,
  title: `Problem ${id}`,
  description: "the orders query has no tenant filter",
  severity: { overall_severity: "high" },
  evidence: [{ file: "src/orders.ts", line: 1, description: "no filter" }],
  remediation: { strategy: "add the tenant filter" },
  ...extra,
});

const recordScan = async (scanId: string, findings: unknown[]) => {
  tick += 1;
  const createdAt = new Date(Date.UTC(2026, 10, 1, 0, tick)).toISOString();
  await test.raw.insert(scans).values(
    scanValues(acme, repoId, scanId, createdAt, {
      skill: "full",
      status: "running",
      step: "saving",
      commitSha: "c1",
    }),
  );
  const params: ScanParams = {
    scanId,
    accountId: acme,
    repo: REPO,
    options: { skill: "full", model: "claude-haiku-5-5", effort: "low", profile: "quick", maxBudgetUsd: 1 },
    createdAt,
  };
  const sealer = await run(sealerEffect(test.http, TEST_DATA_MASTER_KEY, acme));
  await run(
    saveScanFilesEffect(bindings.env.REPORTS, sealer, acme, scanId, {
      "REPORT.md": "# Report",
      "findings.json": JSON.stringify(findings),
    }),
  );
  const outcome = await run(resolveScanBranchEffect(test.http, acme, repoId, { name: "main", ref: null }));
  await run(
    recordSealedScanSvc(
      test.http,
      { REPORTS: bindings.env.REPORTS, DATA_MASTER_KEY: TEST_DATA_MASTER_KEY },
      params,
      repoId,
      { ...outcome, name: "main" },
      "succeeded",
      null,
      null,
    ),
  );
};

const stored = async (scanId: string) =>
  (await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, scanId)))[0];
const listed = async (scanId: string) =>
  EnvelopeSchema.parse(await (await callAs(app, acme, `/findings?scanId=${scanId}`)).json()).data.findings;

beforeAll(async () => {
  test = await openTestDb();
  acme = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, acme, REPO);
});

afterAll(async () => {
  await test.close();
});

describe("a Finding's plain words", () => {
  it("comes back unsealed from the findings query, fills Who could exploit it, and sits sealed in the database", async () => {
    await recordScan("with-plain", [record("P-1", { plain: PLAIN })]);
    const row = await stored("with-plain");
    const [finding] = await listed("with-plain");

    expect(finding.plain).toEqual(PLAIN);
    expect(finding.actor).toBe(PLAIN.who);
    expect(row.plainJson).toMatch(SEALED);
    expect(row.actor).toMatch(SEALED);
  });

  it("is absent for a record from an older Runner, whose other values stay as they were", async () => {
    await recordScan("without-plain", [record("P-2")]);
    const row = await stored("without-plain");
    const [finding] = await listed("without-plain");

    expect(finding.plain).toBeUndefined();
    expect([row.plainJson, finding.actor, finding.fix]).toEqual([null, null, "add the tenant filter"]);
  });

  it("is the newest Scan's on a Branch", async () => {
    await recordScan("branch-old", [record("P-3", { plain: PLAIN })]);
    await recordScan("branch-new", [record("P-3", { plain: { ...PLAIN, summary: "Newest words." } })]);
    const { findings } = await run(listRepoFindingsSvc(test.http, acme, repoId, { limit: 50 }, TEST_DATA_MASTER_KEY));
    const found = RepoFindingListSchema.parse({ findings, nextCursor: null }).findings.find(
      (finding) => finding.title === "Problem P-3",
    );

    expect([found?.scanId, found?.plain?.summary]).toEqual(["branch-new", "Newest words."]);
  });
});

describe("a Finding's Attack path", () => {
  it("comes back unsealed and in order from the findings query, and sits sealed in the database", async () => {
    await recordScan("with-path", [record("A-1", { trace: STEPS.map((step) => ({ ...step, scope: "x" })) })]);
    const row = await stored("with-path");
    const [finding] = await listed("with-path");

    expect(finding.attackPath).toEqual(STEPS);
    expect(row.attackPathJson).toMatch(SEALED);
  });

  it("is absent for a record without one, or whose steps have no label", async () => {
    await recordScan("without-path", [
      record("A-2"),
      record("A-3", { trace: STEPS.map(({ label: _label, ...step }) => step) }),
    ]);
    const rows = await listed("without-path");

    expect(rows.map((finding) => finding.attackPath)).toEqual([undefined, undefined]);
  });

  it("flags the step where the fix goes, from the record's fix_at", async () => {
    await recordScan("with-fix", [record("F-1", { trace: STEPS, fix_at: 1 })]);
    const [finding] = await listed("with-fix");

    expect(finding.attackPath?.map((step) => step.fix)).toEqual([undefined, true, undefined]);
  });

  it("keeps the Finding, without a path, when a step has a line that is not a whole number", async () => {
    await recordScan("odd-line", [record("L-1", { trace: STEPS.map((step) => ({ ...step, line: 1.5 })) })]);
    const [finding] = await listed("odd-line");

    expect([finding.title, finding.attackPath]).toEqual(["Problem L-1", undefined]);
  });

  it("lists the other Findings when one row holds stored JSON that cannot be read", async () => {
    await recordScan("bad-json", [
      record("B-1", { plain: PLAIN, trace: STEPS }),
      record("B-2", { plain: PLAIN, trace: STEPS }),
    ]);
    const [first] = await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, "bad-json"));
    await test.raw
      .update(scanFindings)
      .set({ plainJson: "{not json", attackPathJson: "[1," })
      .where(eq(scanFindings.id, first.id));
    const findings = await listed("bad-json");

    expect(
      findings.map((finding) => [finding.plain === undefined, finding.attackPath === undefined]).toSorted(),
    ).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it.each([
    ["no fix_at", undefined],
    ["a fix_at past the last step", 3],
    ["a negative fix_at", -1],
  ])("flags no step for %s", async (name, fixAt) => {
    const scanId = `no-fix-${name.replaceAll(" ", "-")}`;
    await recordScan(scanId, [record("F-2", { trace: STEPS, fix_at: fixAt })]);
    const [finding] = await listed(scanId);

    expect(finding.attackPath).toEqual(STEPS);
  });

  it("is the newest Scan's on a Branch", async () => {
    await recordScan("path-old", [record("A-4", { trace: STEPS })]);
    await recordScan("path-new", [record("A-4", { trace: STEPS.slice(0, 1) })]);
    const { findings } = await run(listRepoFindingsSvc(test.http, acme, repoId, { limit: 50 }, TEST_DATA_MASTER_KEY));
    const found = RepoFindingListSchema.parse({ findings, nextCursor: null }).findings.find(
      (finding) => finding.title === "Problem A-4",
    );

    expect([found?.scanId, found?.attackPath]).toEqual(["path-new", STEPS.slice(0, 1)]);
  });
});
