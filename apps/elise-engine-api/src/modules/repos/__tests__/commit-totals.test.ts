import { Effect } from "effect";
import { scanFindings, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { commitTotalsEffect } from "#/modules/repos/queries";

let test: TestDb;
let tenantId: string;
let repoId: string;

const fp = (letter: string) => letter.repeat(64);

const scan = (id: string, commitSha: string, extra: Partial<typeof scans.$inferInsert> = {}) =>
  scanValues(tenantId, repoId, id, "2026-11-01T00:00:00Z", { commitSha, ...extra });

const found = (scanId: string, letter: string, findingId = letter) => ({
  tenantId,
  scanId,
  findingId: `${scanId}-${findingId}`,
  fingerprint: fp(letter),
  status: "confirmed" as const,
  severity: "high" as const,
  title: `problem ${letter}`,
  class: "authz",
  file: `src/${letter}.ts`,
  origin: "new" as const,
});

const totals = (commitSha: string | null, account = tenantId) =>
  Effect.runPromise(commitTotalsEffect(test.http, account, { repoId, commitSha }));

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, tenantId);
  await test.raw
    .insert(scans)
    .values([
      scan("first", "one"),
      scan("second", "one", { skill: "full", partial: false }),
      scan("short", "one", { skill: "full", partial: true }),
      scan("failed", "one", { status: "failed" }),
      scan("stopped", "one", { status: "stopped" }),
      scan("elsewhere", "two"),
      scan("alone", "three"),
      scan("verify-only", "one", { skill: "full", partial: true, verifyOnly: true }),
    ]);
  await test.raw
    .insert(scanFindings)
    .values([
      found("first", "a"),
      found("first", "a", "again"),
      found("first", "b"),
      found("second", "a"),
      found("short", "c"),
      found("failed", "d"),
      found("stopped", "a"),
      found("elsewhere", "e"),
      found("alone", "a"),
    ]);
});

afterAll(async () => {
  await test.close();
});

describe("commitTotalsEffect", () => {
  it("adds up the succeeded scans of one commit, tracked by a branch or not", async () => {
    expect(await totals("one")).toEqual({
      findings: 3,
      scans: 3,
      unfinished: 1,
      reportedBy: { [fp("a")]: 2, [fp("b")]: 1, [fp("c")]: 1 },
    });
  });

  it.each([
    ["a commit with one scan", "three"],
    ["a scan with no commit", null],
  ])("has no total for %s", async (_case, commitSha) => {
    expect(await totals(commitSha)).toBeUndefined();
  });

  it("reads nothing of another account", async () => {
    const { tenantId: other } = await seedTenant(test, "globex");

    expect(await totals("one", other)).toBeUndefined();
  });
});
