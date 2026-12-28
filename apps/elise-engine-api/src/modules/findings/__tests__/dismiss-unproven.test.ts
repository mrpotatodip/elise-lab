import { Effect } from "effect";
import type { FindingTriageBody } from "@repo/contracts/elise";
import { scanFindings, scans } from "@repo/db-elise/schema";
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
let sealer: Sealer;

const REPO = "https://github.com/octocat/Hello-World";
const OLD = "1".repeat(40);
const NEW = "2".repeat(40);
const fp = (letter: string) => letter.repeat(64);

const dismiss = (letter: string, note: string | null) => {
  const body: FindingTriageBody = { repo: REPO, fingerprint: fp(letter), status: "false_positive", note };
  return asTenantEffect(test, tenantId, (db) =>
    setTriageEffect(
      db,
      tenantId,
      repoId,
      body,
      { userId: undefined, mayAcceptRisk: false },
      new Date("2026-12-17T00:00:00Z"),
      sealer,
    ),
  );
};

const reported = (scanId: string, letter: string, status: "confirmed" | "needs_validation") => ({
  tenantId,
  scanId,
  findingId: `F-${letter}`,
  fingerprint: fp(letter),
  status,
  severity: status === "confirmed" ? ("high" as const) : null,
  title: letter,
  class: "authz",
});

beforeAll(async () => {
  test = await openTestDb();
  ({ tenantId } = await seedTenant(test, "acme"));
  sealer = await testSealer(tenantId);
  repoId = await seedRepo(test, tenantId, REPO);
  const branchId = await branchIdOf(test, repoId);
  await test.raw.insert(scans).values(
    [
      { id: "s1", at: "2026-12-01T00:00:00Z", commitSha: OLD },
      { id: "s2", at: "2026-12-02T00:00:00Z", commitSha: NEW },
      { id: "s3", at: "2026-12-03T00:00:00Z", commitSha: NEW },
      { id: "s4", at: "2026-12-04T00:00:00Z", commitSha: null },
      { id: "s5", at: "2026-12-05T00:00:00Z", commitSha: null },
    ].map(({ id, at, commitSha }) => scanValues(tenantId, repoId, id, at, { skill: "full", branchId, commitSha })),
  );
  await test.raw
    .insert(scanFindings)
    .values([
      reported("s3", "a", "needs_validation"),
      reported("s3", "b", "confirmed"),
      reported("s2", "c", "confirmed"),
      reported("s3", "c", "needs_validation"),
      reported("s1", "d", "confirmed"),
      reported("s3", "d", "needs_validation"),
      reported("s4", "e", "confirmed"),
      reported("s5", "e", "needs_validation"),
    ]);
});

afterAll(async () => {
  await test.close();
});

describe("marking a Finding a false positive", () => {
  it.each([
    ["no note", "a", null],
    ["a blank note", "a", "   "],
    ["no note, and proof only at an older commit", "d", null],
    ["no note, and proof only from an older Scan with no commit", "e", null],
  ])("is refused for an unproven Finding with %s", async (_case, letter, note) => {
    const refused = await Effect.runPromise(Effect.flip(dismiss(letter, note)));

    expect(refused).toMatchObject({
      _tag: "Invalid",
      message: "Say what you checked before marking an unproven Finding a false positive",
      code: "FINDING_NEEDS_NOTE",
    });
  });

  it.each([
    ["an unproven Finding with a note", "a", "The route sits behind the gateway"],
    ["a proven Finding with no note", "b", null],
    ["a Finding another Scan of the commit proved, with no note", "c", null],
  ])("is saved for %s", async (_case, letter, note) => {
    const saved = await Effect.runPromise(dismiss(letter, note));

    expect(saved).toMatchObject({ status: "false_positive", note });
  });
});
