import { Effect } from "effect";
import { scanFiles, scanFindings, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATA_MASTER_KEY } from "#/__tests__/fake-bindings";
import { neonScanRepo } from "#/__tests__/keyed-test-deps";
import { giveDataKey } from "#/__tests__/sealed-test-helpers";
import { asTenantEffect, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { setFindingTriageSvc } from "#/modules/findings/handlers";
import { newerScansEffect } from "#/modules/cross-check/queries";
import { checkedScansEffect } from "#/modules/checked-statuses/queries";
import { findingRepoIdEffect } from "#/modules/findings/queries";
import { commitTotalsEffect, listReposEffect, scanDiffEffect } from "#/modules/repos/queries";
import { commitEvidenceEffect } from "#/modules/verdict/queries";

let test: TestDb;
let tenantId: string;
let repoId: string;
const SHA = "abc123";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const fp = (letter: string) => letter.repeat(64);

const scan = (id: string, createdAt: string, extra: Partial<typeof scans.$inferInsert> = {}) =>
  scanValues(tenantId, repoId, id, createdAt, { commitSha: SHA, skill: "full", partial: false, ...extra });

const found = (scanId: string, letter: string) => ({
  tenantId,
  scanId,
  findingId: `${scanId}-${letter}`,
  fingerprint: fp(letter),
  status: "confirmed" as const,
  severity: "high" as const,
  title: `problem ${letter}`,
  class: "authz",
  file: `src/${letter}.ts`,
  origin: "new" as const,
});

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, tenantId);
  await test.raw
    .insert(scans)
    .values([
      scan("full-1", "2026-12-01T00:00:00Z"),
      scan("full-2", "2026-12-02T00:00:00Z"),
      scan("pr", "2026-12-03T00:00:00Z", { kind: "diff" }),
    ]);
  await test.raw.insert(scanFindings).values([found("full-1", "a"), found("full-2", "a"), found("pr", "z")]);
  await test.raw.insert(scanFiles).values({
    tenantId,
    scanId: "pr",
    name: "status-facts.json",
    r2Key: "k",
    sizeBytes: 1,
    contentType: "application/json",
  });
});

afterAll(async () => {
  await test.close();
});

describe("a diff Scan", () => {
  it("is named a diff Scan, and any other Scan is a full one", async () => {
    const repo = neonScanRepo(test.http);

    expect(await run(repo.get(tenantId, "pr"))).toMatchObject({ kind: "diff" });
    expect(await run(repo.get(tenantId, "full-1"))).toMatchObject({ kind: "full" });
  });

  it("is not counted in the Repo's Scan count or taken as its last Scan", async () => {
    const [repo] = await run(listReposEffect(test.http, tenantId));

    expect(repo).toMatchObject({ scans: 2, lastScanId: "full-2" });
  });

  it("adds no Scan to the commit's totals and none to its Verdict evidence", async () => {
    const totals = await run(commitTotalsEffect(test.http, tenantId, { repoId, commitSha: SHA }));
    const evidence = await run(commitEvidenceEffect(test.http, tenantId, repoId, SHA));

    expect(totals?.scans).toBe(2);
    expect(evidence.scans.map((one) => one.id).toSorted()).toEqual(["full-1", "full-2"]);
    expect(evidence.findings.map((one) => one.fingerprint)).not.toContain(fp("z"));
  });

  it("is not compared, and does not count as a newer Scan or an earlier status check", async () => {
    const refused = await run(Effect.flip(scanDiffEffect(test.http, tenantId, "pr")));
    const newer = await run(newerScansEffect(test.http, tenantId, [repoId], new Date("2026-12-02T12:00:00Z")));
    const checked = await run(checkedScansEffect(test.http, tenantId, "full-2"));

    expect(refused).toMatchObject({ _tag: "Invalid" });
    expect(newer).toEqual([]);
    expect(checked.map((one) => one.scanId)).not.toContain("pr");
  });

  it("does not make a Finding of this Repo known by its fingerprint", async () => {
    expect(await run(findingRepoIdEffect(test.http, tenantId, "https://github.com/octocat/Hello-World", fp("z")))).toBe(
      null,
    );
  });

  it("takes a person's decision on its Finding, and still counts nowhere", async () => {
    await giveDataKey(test, tenantId);
    const decided = await run(
      asTenantEffect(test, tenantId, (db) =>
        setFindingTriageSvc(
          db,
          tenantId,
          {
            repo: "https://github.com/octocat/Hello-World",
            fingerprint: fp("z"),
            status: "false_positive",
            note: null,
          },
          { userId: undefined, mayAcceptRisk: false },
          TEST_DATA_MASTER_KEY,
        ),
      ),
    );
    const evidence = await run(commitEvidenceEffect(test.http, tenantId, repoId, SHA));
    const [repo] = await run(listReposEffect(test.http, tenantId));

    expect(decided).toMatchObject({ status: "false_positive" });
    expect(evidence.findings.map((one) => one.fingerprint)).not.toContain(fp("z"));
    expect(repo).toMatchObject({ scans: 2, lastScanId: "full-2" });
  });
});
