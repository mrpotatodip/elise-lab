import { afterAll, beforeAll, expect, it } from "vitest";
import { scanFindings, scans } from "@repo/db-elise/schema";
import { lockWatcher } from "#/__tests__/account-locks";
import { giveDataKey } from "#/__tests__/sealed-test-helpers";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";

const REPO = "https://github.com/octocat/Hello-World";
const fp = (letter: string) => letter.repeat(64);

let test: TestDb;
let accountId: string;
const watcher = lockWatcher(() => test);
const app = tenantRouteApp(() => test, { withTenant: watcher.withTenant });

beforeAll(async () => {
  test = await openTestDb();
  accountId = (await seedTenant(test, "acme")).tenantId;
  await giveDataKey(test, accountId);
  const repoId = await seedRepo(test, accountId, REPO);
  const branchId = await branchIdOf(test, repoId);
  await test.raw
    .insert(scans)
    .values(scanValues(accountId, repoId, "s1", "2026-11-01T00:00:00Z", { skill: "full", branchId }));
  await test.raw.insert(scanFindings).values(
    ["a", "b"].map((letter) => ({
      tenantId: accountId,
      scanId: "s1",
      findingId: `F-${letter}`,
      fingerprint: fp(letter),
      status: "confirmed" as const,
      severity: "high" as const,
      title: letter,
      class: "authz",
    })),
  );
});

afterAll(async () => {
  await test.close();
});

it("lets one decision on a Finding wait for another, but not for one on a different Finding", async () => {
  const decide = async (letter: string, status: string) => {
    watcher.held.length = 0;
    const body = { repo: REPO, fingerprint: fp(letter), status };
    const answer = await callAs(app, accountId, "/findings/triage", { method: "PUT", body });
    return { status: answer.status, locks: watcher.held.flat() };
  };
  const first = await decide("a", "fixed");
  const again = await decide("a", "open");
  const other = await decide("b", "fixed");

  expect([first.status, again.status, other.status]).toEqual([200, 200, 200]);
  expect(first.locks).toHaveLength(1);
  expect(again.locks).toEqual(first.locks);
  expect(other.locks).not.toEqual(first.locks);
});
