import { Effect } from "effect";
import { scanFindings, scanFindingTriage, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { listFindingsEffect } from "#/modules/findings/queries";
import { repoFindingsEffect } from "#/modules/repos/queries";

let test: TestDb;
let tenantId: string;
let repoId: string;
let branchId: string;

const fp = (letter: string) => letter.repeat(64);
const DECIDED_AT = new Date("2026-11-05T10:00:00Z");

const finding = (scanId: string, letter: string, extra: Partial<typeof scanFindings.$inferInsert> = {}) => ({
  tenantId,
  scanId,
  findingId: `F-${letter}`,
  fingerprint: fp(letter),
  status: "confirmed" as const,
  severity: "high" as const,
  title: letter,
  class: "injection",
  ...extra,
});

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  tenantId = seeded.tenantId;
  repoId = await seedRepo(test, tenantId);
  branchId = await branchIdOf(test, repoId);
  await test.raw
    .insert(scans)
    .values(scanValues(tenantId, repoId, "s2", "2026-11-06T00:00:00Z", { skill: "full", branchId }));
  await test.raw.insert(scanFindings).values([finding("s2", "b", { earlierFingerprint: fp("a") }), finding("s2", "c")]);
  await test.raw.insert(scanFindingTriage).values({
    tenantId,
    repoId,
    fingerprint: fp("a"),
    status: "false_positive",
    setByPartyId: seeded.partyId,
    createdAt: DECIDED_AT,
    updatedAt: DECIDED_AT,
  });
});

afterAll(async () => {
  await test.close();
});

const EARLIER = {
  status: "false_positive",
  decidedBy: "Ada Rossi",
  decidedAt: DECIDED_AT.toISOString(),
  acceptedUntil: null,
};

describe("the earlier decision beside a Finding that opened again", () => {
  it("shows in the Scan's Finding list, and only on the Finding that points at it", async () => {
    const rows = await Effect.runPromise(listFindingsEffect(test.http, tenantId, { limit: 50, scanId: "s2" }));

    expect(rows.map((row) => [row.findingId, row.earlierDecision ?? null])).toEqual([
      ["F-b", EARLIER],
      ["F-c", null],
    ]);
  });

  it("shows in the Branch's Findings", async () => {
    const rows = (await Effect.runPromise(repoFindingsEffect(test.http, tenantId))).get(branchId) ?? [];

    expect(rows.map((row) => [row.findingId, row.earlierDecision ?? null])).toEqual([
      ["F-b", EARLIER],
      ["F-c", null],
    ]);
  });
});
