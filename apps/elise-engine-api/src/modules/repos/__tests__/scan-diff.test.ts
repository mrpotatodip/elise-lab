import { Effect } from "effect";
import { scanFindings, scanRepoBranches, scanRepoFindings, scans } from "@repo/db-elise/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { scanDiffEffect } from "#/modules/repos/queries";

let test: TestDb;
let tenantId: string;
let repoId: string;
let branchId: string;

const fp = (letter: string) => letter.repeat(64);
const titles = (entries: { title: string }[]) => entries.map((entry) => entry.title);
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const fail = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect));

const scan = (id: string, createdAt: string, extra: Partial<typeof scans.$inferInsert> = {}) =>
  scanValues(tenantId, repoId, id, createdAt, { branch: "main", branchId, commitSha: `${id}-sha`, ...extra });

const found = (
  scanId: string,
  letter: string,
  severity: "critical" | "high" | "medium" | "low",
  origin: "new" | "carried" = "new",
) => ({
  tenantId,
  scanId,
  findingId: `${scanId}-${letter}`,
  fingerprint: fp(letter),
  status: "confirmed" as const,
  severity,
  title: `problem ${letter}`,
  class: "authz",
  file: `src/${letter}.ts`,
  origin,
});

const history = (letter: string, extra: Partial<typeof scanRepoFindings.$inferInsert>) => ({
  repoId,
  branchId,
  tenantId,
  fingerprint: fp(letter),
  state: "open" as const,
  firstSeenScanId: "s1",
  lastSeenScanId: "s2",
  ...extra,
});

beforeAll(async () => {
  test = await openTestDb();
  tenantId = (await seedTenant(test, "acme")).tenantId;
  repoId = await seedRepo(test, tenantId);
  branchId = await branchIdOf(test, repoId);
  await test.raw
    .insert(scans)
    .values([
      scan("s0", "2026-10-31T00:00:00Z"),
      scan("s1", "2026-11-01T00:00:00Z"),
      scan("s2", "2026-11-02T00:00:00Z"),
      scan("full", "2026-11-03T00:00:00Z", { skill: "full" }),
    ]);
  await test.raw
    .insert(scanFindings)
    .values([
      found("s0", "e", "low"),
      found("s1", "a", "high"),
      found("s1", "b", "medium"),
      found("s1", "d", "low"),
      found("s2", "a", "high", "carried"),
      found("s2", "c", "critical"),
      found("s2", "e", "low"),
    ]);
  await test.raw
    .insert(scanRepoFindings)
    .values([
      history("a", {}),
      history("b", { state: "fixed_by_code", lastSeenScanId: "s1", fixedInScanId: "s2" }),
      history("c", { firstSeenScanId: "s2" }),
      history("d", { lastSeenScanId: "s1", unchecked: true }),
      history("e", { state: "regressed", firstSeenScanId: "s0", fixedInScanId: "s1" }),
    ]);
});

afterAll(async () => {
  await test.close();
});

describe("scanDiffEffect", () => {
  it("sorts a scan against the previous one", async () => {
    const diff = await run(scanDiffEffect(test.http, tenantId, "s2"));

    expect(diff.previousScanId).toBe("s1");
    expect(titles(diff.stillOpen)).toEqual(["problem a"]);
    expect(titles(diff.new)).toEqual(["problem c"]);
    expect(titles(diff.regressed)).toEqual(["problem e"]);
    expect(titles(diff.fixed)).toEqual(["problem b"]);
    expect(titles(diff.notRechecked)).toEqual(["problem d"]);
  });

  it("calls everything new in the first scan", async () => {
    const diff = await run(scanDiffEffect(test.http, tenantId, "s0"));

    expect(diff.previousScanId).toBeNull();
    expect(diff.stillOpen).toEqual([]);
    expect(diff.regressed).toEqual([]);
  });

  it("refuses a scan that has no recorded findings, and one that is not there", async () => {
    expect(await fail(scanDiffEffect(test.http, tenantId, "full"))).toMatchObject({ _tag: "Invalid" });
    expect(await fail(scanDiffEffect(test.http, tenantId, "nope"))).toMatchObject({ _tag: "NotFound" });
  });

  it("refuses a scan with no tracked branch, and never takes it as the previous scan of a later one", async () => {
    await test.raw
      .insert(scans)
      .values([
        scan("branch", "2026-11-02T12:00:00Z", { ref: "feature/x", branch: null, branchId: null }),
        scan("s3", "2026-11-04T00:00:00Z"),
      ]);
    await test.raw.insert(scanFindings).values([found("branch", "a", "high"), found("s3", "a", "high")]);

    expect(await fail(scanDiffEffect(test.http, tenantId, "branch"))).toMatchObject({ _tag: "Invalid" });
    expect((await run(scanDiffEffect(test.http, tenantId, "s3"))).previousScanId).toBe("s2");
  });

  it("sorts a full scan by what earlier full scans of its branch saw", async () => {
    const [{ id: lineId }] = await test.raw
      .insert(scanRepoBranches)
      .values({ tenantId, repoId, name: "full-line" })
      .returning({ id: scanRepoBranches.id });
    const fullScan = (id: string, createdAt: string, extra: Partial<typeof scans.$inferInsert> = {}) =>
      scan(id, createdAt, { skill: "full", partial: false, branch: "full-line", branchId: lineId, ...extra });
    await test.raw.insert(scans).values([
      fullScan("f1", "2026-11-06T00:00:00Z"),
      fullScan("f2", "2026-11-07T00:00:00Z"),
      fullScan("f3", "2026-11-08T00:00:00Z", {
        openProblemChecks: [
          { fingerprint: fp("b"), answer: "gone" },
          { fingerprint: fp("e"), answer: "still_there" },
        ],
      }),
    ]);
    await test.raw
      .insert(scanFindings)
      .values([
        found("f1", "a", "high"),
        found("f2", "b", "medium"),
        found("f2", "d", "low"),
        found("f2", "e", "low"),
        found("f3", "a", "high"),
        found("f3", "c", "critical", "carried"),
      ]);

    const diff = await run(scanDiffEffect(test.http, tenantId, "f3"));

    expect(diff.previousScanId).toBe("f2");
    expect(titles(diff.stillOpen)).toEqual(["problem a", "problem e"]);
    expect(titles(diff.new)).toEqual(["problem c"]);
    expect(titles(diff.regressed)).toEqual([]);
    expect(titles(diff.fixed)).toEqual(["problem b"]);
    expect(titles(diff.notRechecked)).toEqual(["problem d"]);
    expect((await run(scanDiffEffect(test.http, tenantId, "f1"))).previousScanId).toBeNull();
  });

  it.each([
    ["the previous scan", {}, "one-sha", true],
    ["the previous scan", {}, "other-sha", false],
    ["the first scan of a fix check", { fixCheckOf: "same-first", branchId: null }, "one-sha", true],
    ["the first scan of a fix check", { fixCheckOf: "same-first", branchId: null }, "other-sha", false],
  ])("says whether a scan and %s read the same commit", async (_against, extra, commitSha, sameCommit) => {
    const name = `same-${commitSha}-${"fixCheckOf" in extra}`;
    const [{ id: lineId }] = await test.raw
      .insert(scanRepoBranches)
      .values({ tenantId, repoId, name })
      .returning({ id: scanRepoBranches.id });
    const firstId = "fixCheckOf" in extra ? "same-first" : `${name}-first`;
    const fullScan = { skill: "full" as const, partial: false, branch: name, branchId: lineId };
    await test.raw
      .insert(scans)
      .values(scan(firstId, "2026-11-10T00:00:00Z", { ...fullScan, commitSha: "one-sha" }))
      .onConflictDoNothing();
    await test.raw.insert(scans).values(scan(name, "2026-11-11T00:00:00Z", { ...fullScan, commitSha, ...extra }));

    expect((await run(scanDiffEffect(test.http, tenantId, name))).sameCommit).toBe(sameCommit);
  });

  it("compares a scan only with the previous scan of its own branch", async () => {
    const [{ id: releaseId }] = await test.raw
      .insert(scanRepoBranches)
      .values({ tenantId, repoId, name: "release" })
      .returning({ id: scanRepoBranches.id });
    await test.raw.insert(scans).values(scan("r1", "2026-11-05T00:00:00Z", { branch: "release", branchId: releaseId }));
    await test.raw.insert(scanFindings).values(found("r1", "x", "medium"));
    await test.raw
      .insert(scanRepoFindings)
      .values({ ...history("x", { firstSeenScanId: "r1", lastSeenScanId: "r1" }), branchId: releaseId });

    const diff = await run(scanDiffEffect(test.http, tenantId, "r1"));

    expect(diff.previousScanId).toBeNull();
    expect(titles(diff.new)).toEqual(["problem x"]);
  });
});
