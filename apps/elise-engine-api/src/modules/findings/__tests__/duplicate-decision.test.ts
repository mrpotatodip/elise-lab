import { Effect } from "effect";
import type { FindingTriageBody } from "@repo/contracts/elise";
import { accessAuditLog, authUser } from "@repo/db-elise";
import { scanFindings, scanRepoBranches, scanRepoFindings, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  asTenantEffect,
  branchIdOf,
  openTestDb,
  scanValues,
  seedRepo,
  seedTenant,
  type TestDb,
} from "#/__tests__/test-db";
import { testSealer } from "#/__tests__/sealed-test-helpers";
import { setTriageEffect } from "#/modules/findings/queries";
import type { Sealer } from "#/modules/sealed-data";

let test: TestDb;
let tenantId: string;
let repoId: string;
let partyId: string;
let sealer: Sealer;

const REPO = "https://github.com/octocat/Hello-World";
const NOW = new Date("2026-11-10T00:00:00Z");
const fp = (letter: string) => letter.repeat(64);

const body = (status: FindingTriageBody["status"], letter: string, duplicateOf?: string): FindingTriageBody => ({
  repo: REPO,
  fingerprint: fp(letter),
  status,
  duplicateOf: duplicateOf ? fp(duplicateOf) : undefined,
});

const set = (input: FindingTriageBody) =>
  asTenantEffect(test, tenantId, (db) =>
    setTriageEffect(db, tenantId, repoId, input, { userId: "admin", mayAcceptRisk: false }, NOW, sealer),
  );
const refusal = async (input: FindingTriageBody) => {
  const error = await Effect.runPromise(Effect.flip(set(input)));
  return { tag: error._tag, message: "message" in error ? error.message : "" };
};

beforeAll(async () => {
  test = await openTestDb();
  const seeded = await seedTenant(test, "acme");
  tenantId = seeded.tenantId;
  partyId = seeded.partyId;
  sealer = await testSealer(tenantId);
  repoId = await seedRepo(test, tenantId, REPO);
  await test.raw.insert(authUser).values({ id: "admin", name: "Ada Rossi", email: "ada@example.com", partyId });
  const [dev] = await test.raw.insert(scanRepoBranches).values({ tenantId, repoId, name: "dev" }).returning();
  const main = await branchIdOf(test, repoId);
  await test.raw
    .insert(scans)
    .values([
      scanValues(tenantId, repoId, "s1", "2026-11-01T00:00:00Z", { skill: "full", branchId: main }),
      scanValues(tenantId, repoId, "s2", "2026-11-02T00:00:00Z", { skill: "full", branchId: dev.id }),
    ]);
  const found = (scanId: string, letter: string) => ({
    tenantId,
    scanId,
    findingId: `F-${letter}`,
    fingerprint: fp(letter),
    status: "confirmed" as const,
    severity: "high" as const,
    title: letter,
    class: "authz",
  });
  await test.raw
    .insert(scanFindings)
    .values([...["a", "b", "c", "d", "g"].map((letter) => found("s1", letter)), found("s2", "e")]);
  await test.raw.insert(scanRepoFindings).values({
    tenantId,
    repoId,
    branchId: main,
    fingerprint: fp("g"),
    state: "fixed_by_code",
    firstSeenScanId: "s1",
    lastSeenScanId: "s1",
    fixedInScanId: "s1",
  });
});

afterAll(async () => {
  await test.close();
});

describe("a duplicate decision", () => {
  it("links to a Finding of the same Branch, is audited with the link, and is undone by open", async () => {
    const saved = await Effect.runPromise(set(body("duplicate", "a", "b")));
    const undone = await Effect.runPromise(set(body("open", "a")));
    const audit = await test.raw.select().from(accessAuditLog).orderBy(accessAuditLog.createdAt);

    expect(saved).toMatchObject({ status: "duplicate", duplicateOf: fp("b"), decidedBy: "Ada Rossi" });
    expect(undone).toMatchObject({ status: "open", duplicateOf: null });
    expect(audit[0]).toMatchObject({
      actorPartyId: partyId,
      after: expect.objectContaining({ status: "duplicate", duplicateOf: fp("b") }),
    });
  });

  it.each([
    ["the Finding itself", body("duplicate", "a", "a"), "itself"],
    ["a Finding of another Branch", body("duplicate", "a", "e"), "same Branch"],
    ["a Finding with no record on the Branch", body("duplicate", "a", "f"), "same Branch"],
  ])("refuses %s", async (_name, input, message) => {
    expect(await refusal(input)).toMatchObject({ tag: "Invalid", message: expect.stringContaining(message) });
  });

  it("refuses a target a later Scan found fixed", async () => {
    expect(await refusal(body("duplicate", "a", "g"))).toMatchObject({
      tag: "Invalid",
      message: expect.stringContaining("found that Finding fixed"),
    });
  });

  it("refuses a target that is itself a duplicate, and a Finding others point to", async () => {
    await Effect.runPromise(set(body("duplicate", "c", "d")));

    expect(await refusal(body("duplicate", "a", "c"))).toMatchObject({
      tag: "Invalid",
      message: expect.stringContaining("itself a duplicate"),
    });
    expect(await refusal(body("duplicate", "d", "b"))).toMatchObject({
      tag: "Invalid",
      message: expect.stringContaining("point to it"),
    });
  });

  it.each([
    ["fixed", "marked fixed"],
    ["false_positive", "false positive"],
  ] as const)("refuses a target that is %s", async (status, message) => {
    await Effect.runPromise(set(body(status, "b")));

    expect(await refusal(body("duplicate", "a", "b"))).toMatchObject({
      tag: "Invalid",
      message: expect.stringContaining(message),
    });
  });
});
