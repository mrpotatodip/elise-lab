import { Effect } from "effect";
import { HANDOVER_FILE_MAX } from "@repo/contracts/elise";
import { scanFiles, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { checkedStatusesFilesSvc } from "#/modules/checked-statuses/handlers";
import { checkedStatusesHandover } from "#/modules/checked-statuses/utils";

let test: TestDb;
let tenantId: string;
let otherTenantId: string;

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const bytes = new Map<string, string>();
const store = { read: async (key: string) => bytes.get(key) ?? null };

const seedScan = async (
  owner: string,
  repoId: string,
  id: string,
  at: string,
  over: Partial<typeof scans.$inferInsert>,
) => {
  await test.raw
    .insert(scans)
    .values(
      scanValues(owner, repoId, id, at, { skill: "full", model: "m1", effort: "high", commitSha: "c1", ...over }),
    );
};

const seedFacts = async (owner: string, scanId: string, text: string) => {
  const r2Key = `accounts/${owner}/scans/${scanId}/status-facts.json`;
  bytes.set(r2Key, text);
  await test.raw.insert(scanFiles).values({
    tenantId: owner,
    scanId,
    name: "status-facts.json",
    r2Key,
    sizeBytes: text.length,
    contentType: "application/json",
  });
};

beforeAll(async () => {
  test = await openTestDb();
  ({ tenantId } = await seedTenant(test));
  ({ tenantId: otherTenantId } = await seedTenant(test, "other"));
  const repoId = await seedRepo(test, tenantId);
  const otherRepoId = await seedRepo(test, otherTenantId);
  await seedScan(tenantId, repoId, "s-old", "2026-12-01T10:00:00Z", {});
  await seedScan(tenantId, repoId, "s-failed", "2026-12-02T10:00:00Z", { status: "failed" });
  await seedScan(tenantId, repoId, "s-now", "2026-12-03T10:00:00Z", { status: "running" });
  await seedScan(otherTenantId, otherRepoId, "s-other", "2026-12-02T10:00:00Z", {});
  await seedScan(otherTenantId, otherRepoId, "s-other-now", "2026-12-03T10:00:00Z", { status: "running" });
  await seedFacts(tenantId, "s-old", JSON.stringify([{ fingerprint: "fp-1", status: "confirmed" }]));
  await seedFacts(tenantId, "s-failed", JSON.stringify([{ fingerprint: "fp-9", status: "confirmed" }]));
  await seedFacts(otherTenantId, "s-other", JSON.stringify([{ fingerprint: "fp-8", status: "confirmed" }]));
});

afterAll(async () => {
  await test.close();
});

describe("the statuses a Scan may keep", () => {
  it("come from this Account's own succeeded Scans of the repository, with their commit, model and effort", async () => {
    const files = await run(checkedStatusesFilesSvc(test.http, store, tenantId, "s-now"));

    expect(files.map((file) => file.name)).toEqual(["checked-statuses.json"]);
    expect(JSON.parse(files[0].content)).toEqual({
      scans: [
        {
          scanId: "s-old",
          commit: "c1",
          model: "m1",
          effort: "high",
          entries: [{ fingerprint: "fp-1", status: "confirmed" }],
        },
      ],
    });
  });

  it("never include another Account's Scans", async () => {
    const files = await run(checkedStatusesFilesSvc(test.http, store, otherTenantId, "s-other-now"));
    const handed = JSON.parse(files[0].content).scans.map((scan: { scanId: string }) => scan.scanId);
    const asked = await run(checkedStatusesFilesSvc(test.http, store, otherTenantId, "s-now"));

    expect([handed, asked]).toEqual([["s-other"], []]);
  });

  it("are cut to fit the hand-over file, newest Scan first", () => {
    const entry = { fingerprint: "fp", pad: "x".repeat(10_000) };
    const scan = (scanId: string) => ({
      scanId,
      commit: "c",
      model: "m",
      effort: "high",
      entries: Array.from({ length: 8 }, () => ({ ...entry })),
    });

    const [file] = checkedStatusesHandover([scan("new"), scan("old")]);

    expect(file.content.length).toBeLessThanOrEqual(HANDOVER_FILE_MAX);
    expect(JSON.parse(file.content).scans[0].scanId).toBe("new");
  });
});
