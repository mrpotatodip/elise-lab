import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  authUser,
  scans,
  tenantRunners,
  tenantSourceAppInstalls,
  tenantSourcePullScans,
  tenantSourcePulls,
  tenantSourceRepoChecks,
} from "@repo/db-elise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { createRunnerEffect } from "#/modules/runners/queries";
import { recheckInTurnSvc } from "#/modules/source-app/handlers";
import type { PullRecheck } from "#/modules/source-app/types";

const PLENTY = { pulls: 100, startWithinMs: 60_000 };

type Seeded = { name: string; tenantId: string; repoId: string };

let test: TestDb;
let large: Seeded;
let small: Seeded;

const seedAccount = async (name: string): Promise<Seeded> => {
  const { tenantId, partyId } = await seedTenant(test, name);
  await test.raw
    .insert(authUser)
    .values({ id: `${name}-owner`, name, email: `${name}@example.com`, emailVerified: true, partyId });
  const runner = await Effect.runPromise(
    createRunnerEffect(test.http, {
      tenantId,
      actorUserId: `${name}-owner`,
      name: `${name}-runner`,
      codeHash: `${name}-code`,
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    }),
  );
  await test.raw.insert(tenantSourceAppInstalls).values({ tenantId, installId: name });
  await test.raw.insert(tenantSourceRepoChecks).values({
    tenantId,
    installId: name,
    repo: `${name}/app`,
    runnerId: runner.id,
    ownerUserId: `${name}-owner`,
  });
  return { name, tenantId, repoId: await seedRepo(test, tenantId) };
};

const openPulls = async ({ name, tenantId, repoId }: Seeded, count: number) => {
  for (let prNumber = 1; prNumber <= count; prNumber += 1) {
    const key = { tenantId, installId: name, repo: `${name}/app`, prNumber, headSha: "sha-1", baseRef: "main" };
    const scanId = `${name}-${prNumber}`;
    await test.raw.insert(scans).values(scanValues(tenantId, repoId, scanId, "2026-12-28T00:00:00Z"));
    await test.raw.insert(tenantSourcePulls).values({ ...key, headRef: "feature", sameRepo: true });
    await test.raw.insert(tenantSourcePullScans).values({ ...key, scanId });
  }
};

const runOnce = async (recheck: PullRecheck, limits = PLENTY, failing: string[] = []) => {
  const checked: string[] = [];
  await Effect.runPromise(
    recheckInTurnSvc(test.http, recheck, limits, ({ repo, prNumber }) =>
      Effect.sync(() => {
        checked.push(`${repo}#${prNumber}`);
      }).pipe(
        Effect.andThen(
          failing.includes(`${repo}#${prNumber}`) ? Effect.fail(new Error("Source is down")) : Effect.void,
        ),
      ),
    ),
  );
  return checked;
};

beforeAll(async () => {
  test = await openTestDb();
  large = await seedAccount("large");
  small = await seedAccount("small");
});

beforeEach(async () => {
  await test.raw.delete(tenantSourcePullScans);
  await test.raw.delete(tenantSourcePulls);
  await test.raw.delete(scans);
  await test.raw.update(tenantSourceRepoChecks).set({ enabled: true });
  await test.raw.update(tenantSourceAppInstalls).set({ uninstalledAt: null });
  await test.raw.update(tenantRunners).set({ revokedAt: null });
});

afterAll(async () => {
  await test.close();
});

describe.each(["base", "status"] as const)("one run of the %s recheck", (recheck) => {
  it("takes no more than its limit, and gives a small Account its turn beside a large one", async () => {
    await openPulls(large, 8);
    await openPulls(small, 1);

    const checked = await runOnce(recheck, { ...PLENTY, pulls: 3 });

    expect(checked).toHaveLength(3);
    expect(checked).toContain("small/app#1");
  });

  it("leaves the rest to the next run, which takes them first", async () => {
    await openPulls(large, 5);

    const first = await runOnce(recheck, { ...PLENTY, pulls: 3 });
    const second = await runOnce(recheck, { ...PLENTY, pulls: 2 });

    expect(new Set([...first, ...second]).size).toBe(5);
  });

  it("starts no check once its time is up, and keeps the turn of each one it did not reach", async () => {
    await openPulls(large, 2);

    const outOfTime = await runOnce(recheck, { ...PLENTY, startWithinMs: 0 });
    const marked = (await test.raw.select().from(tenantSourcePulls)).filter(
      (pull) => pull.baseCheckedAt !== null || pull.statusCheckedAt !== null,
    );

    expect([outOfTime, marked]).toEqual([[], []]);
  });

  it.each([
    ["the check is off", () => test.raw.update(tenantSourceRepoChecks).set({ enabled: false })],
    ["the Runner is removed", () => test.raw.update(tenantRunners).set({ revokedAt: new Date() })],
    ["the install is removed", () => test.raw.update(tenantSourceAppInstalls).set({ uninstalledAt: new Date() })],
    ["the pull request is closed", () => test.raw.update(tenantSourcePulls).set({ closed: true })],
  ])("skips a pull request when %s", async (_reason, change) => {
    await openPulls(small, 1);
    await change();

    expect(await runOnce(recheck)).toEqual([]);
  });

  it("goes on after one that fails, and does not take the failed one first again", async () => {
    await openPulls(large, 3);
    const [failed] = await runOnce(recheck, { ...PLENTY, pulls: 1 }, ["large/app#1", "large/app#2", "large/app#3"]);

    const rest = await runOnce(recheck, { ...PLENTY, pulls: 2 });
    const all = await runOnce(recheck, PLENTY, [failed]);

    expect(rest).not.toContain(failed);
    expect(all).toHaveLength(3);
  });
});

describe("what one recheck did", () => {
  it("does not use up the turn of the other", async () => {
    await openPulls(small, 1);
    await runOnce("base");

    const [pull] = await test.raw
      .select()
      .from(tenantSourcePulls)
      .where(eq(tenantSourcePulls.tenantId, small.tenantId));

    expect([pull.baseCheckedAt === null, pull.statusCheckedAt]).toEqual([false, null]);
  });
});
