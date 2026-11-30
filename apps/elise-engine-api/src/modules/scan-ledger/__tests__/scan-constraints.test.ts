import { scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";

let test: TestDb;
let tenantId: string;
let repoId: string;

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test)).tenantId;
  repoId = await seedRepo(test, tenantId);
});

afterAll(async () => {
  await test.close();
});

const ENDED_AT = new Date("2026-11-30T01:00:00Z");

const BROKEN_ROWS: [string, Partial<typeof scans.$inferInsert>, string][] = [
  ["a queued Scan with a finished_at", { status: "queued", finishedAt: ENDED_AT }, "scans_finished_at"],
  ["a running Scan with a finished_at", { status: "running", finishedAt: ENDED_AT }, "scans_finished_at"],
  ["a succeeded Scan with no finished_at", { status: "succeeded", finishedAt: null }, "scans_finished_at"],
  ["a failed Scan with no finished_at", { status: "failed", finishedAt: null }, "scans_finished_at"],
  ["a stopped Scan with no finished_at", { status: "stopped", finishedAt: null }, "scans_finished_at"],
  ["a succeeded Scan with a step", { status: "succeeded", step: "saving" }, "scans_ended_step"],
  ["a failed Scan with a step", { status: "failed", step: "auditing" }, "scans_ended_step"],
  ["a stopped Scan with a step", { status: "stopped", step: "cloning" }, "scans_ended_step"],
  ["a failed Scan with a partial flag", { status: "failed", partial: false }, "scans_succeeded_result"],
  ["a stopped Scan with a profile met", { status: "stopped", profileMet: "quick" }, "scans_succeeded_result"],
];

describe("the column rules of a Scan row", () => {
  it.each(BROKEN_ROWS)("refuses %s", async (title, columns, constraint) => {
    const row = scanValues(tenantId, repoId, title, "2026-11-30T00:00:00Z", columns);

    await expect(test.raw.insert(scans).values(row)).rejects.toMatchObject({ cause: { constraint } });
  });
});
