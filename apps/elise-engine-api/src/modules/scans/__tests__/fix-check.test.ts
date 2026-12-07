import { eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import {
  platformMasterPlans,
  scanFindings,
  scanRepoBranches,
  scanRepos,
  scans,
  tenantRunners,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeBindings, TEST_DATA_MASTER_KEY, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { claimJobSvc, runnerSandbox } from "#/__tests__/keyed-test-deps";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { recordScanTxSvc } from "#/modules/scan-records";
import { scanKey } from "#/modules/scan-store";
import type { ScanParams } from "#/schemas";

const REPO = "https://github.com/octocat/Hello-World";
const fp = (letter: string) => letter.repeat(64);

let test: TestDb;
let acme: string;
let createdBy: string;
let repoId: string;
let runnerId: string;
let tick = 0;
const app = tenantRouteApp(() => test);
const { env, store } = fakeBindings();

const EnvelopeSchema = z.object({ data: z.unknown() });
const QueuedSchema = z.object({ scanId: z.string() });
const TitlesSchema = z
  .array(z.object({ title: z.string() }))
  .transform((entries) => entries.map((entry) => entry.title).toSorted());
const DiffSchema = z.object({
  previousScanId: z.string().nullable(),
  new: TitlesSchema,
  fixed: TitlesSchema,
  fixCheck: z.object({
    firstScanId: z.string(),
    foundAgain: TitlesSchema,
    notFound: TitlesSchema,
    notRechecked: TitlesSchema,
  }),
});
const BranchFindingsSchema = z.object({
  findings: z.array(z.object({ title: z.string(), state: z.string(), triage: z.unknown() })),
});

beforeAll(async () => {
  test = await openTestDb();
  ({ tenantId: acme, partyId: createdBy } = await seedTenant(test, "acme"));
  const [pro] = await test.raw.select().from(platformMasterPlans).where(eq(platformMasterPlans.key, "pro"));
  await test.raw
    .insert(tenantSubscriptions)
    .values({ tenantId: acme, planId: pro.id, status: "active", source: "grant" });
  repoId = await seedRepo(test, acme, REPO);
  const [runner] = await test.raw
    .insert(tenantRunners)
    .values({ tenantId: acme, name: "laptop", createdBy, tokenHash: "fix-check-runner", pairedAt: new Date() })
    .returning();
  runnerId = runner.id;
});

afterAll(async () => {
  await test.close();
});

const messageOf = async (res: Response) =>
  z.object({ error: z.object({ message: z.string() }) }).parse(await res.json()).error.message;

type StartBody = {
  repo?: string;
  ref?: string;
  runner_id?: string;
  fix_check_of?: string;
};

afterEach(async () => {
  await test.raw
    .update(scans)
    .set({ status: "failed", finishedAt: new Date() })
    .where(inArray(scans.status, ["queued", "running"]));
  await test.raw.delete(scanFindings);
});

const send = (path: string, json?: StartBody) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: json === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": acme, "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    }),
    env,
    testExecutionContext,
  );

const dataOf = async (res: Response) => EnvelopeSchema.parse(await res.json()).data;

const branchScan = async (letters: [string, "critical" | "high" | "low"][]) => {
  tick += 1;
  const id = `first-${tick}`;
  await test.raw.insert(scans).values(
    scanValues(acme, repoId, id, new Date(Date.UTC(2026, 10, 1, 0, tick)).toISOString(), {
      skill: "full",
      partial: false,
      profileMet: "quick",
      branch: "main",
      branchId: await branchIdOf(test, repoId),
    }),
  );
  await test.raw.insert(scanFindings).values(
    letters.map(([letter, severity]) => ({
      tenantId: acme,
      scanId: id,
      findingId: fp(letter),
      fingerprint: fp(letter),
      status: "confirmed" as const,
      severity,
      title: `problem ${letter}`,
      class: "authz",
      file: `src/${letter}.ts`,
      origin: "new" as const,
    })),
  );
  return id;
};

const startFixCheck = (firstScanId: string, over: Partial<StartBody> = {}) =>
  send("/scans", { repo: REPO, ref: "elise-fix/one", runner_id: runnerId, fix_check_of: firstScanId, ...over });

const claim = async (scanId: string, scopePaths?: string[]) => {
  const [row] = await test.raw.select().from(scans).where(eq(scans.id, scanId));
  const params: ScanParams = {
    scanId,
    accountId: acme,
    repo: REPO,
    ref: row.ref ?? undefined,
    options: {
      skill: "full",
      model: "claude-sonnet-5-5",
      effort: "high",
      profile: "quick",
      maxBudgetUsd: 2,
      scopePaths,
    },
    keySource: "account",
    runnerId,
    createdAt: row.createdAt.toISOString(),
  };
  await runnerSandbox(test.http, params, runnerId).launchAgent(params.options);
  const job = await Effect.runPromise(claimJobSvc(test.http, runnerId));
  return { params, job };
};

const handedOver = (job: { handoverFiles?: { name: string; content: string }[] } | null) => {
  const file = job?.handoverFiles?.find((one) => one.name === "open-problems.json");
  const { problems } = z
    .object({ problems: z.array(z.object({ title: z.string() })) })
    .parse(JSON.parse(file?.content ?? '{"problems":[]}'));
  return problems.map((problem) => problem.title);
};

const reported = (letter: string) => ({
  verdict: "confirmed",
  fingerprint: fp(letter),
  title: `problem ${letter}`,
  class: "authz",
  description: "reads another tenant's data",
  severity: { overall_severity: "high" },
  evidence: [{ file: `src/${letter}.ts`, line: 7, description: "no tenant filter" }],
  remediation: { strategy: "add the filter" },
});

const finish = async (
  params: ScanParams,
  found: string[] = [],
  checks: [string, "still_there" | "gone" | "not_reached"][] = [],
) => {
  const write = (name: string, content: string) => store.set(scanKey(params.accountId, params.scanId, name), content);
  write("REPORT.md", "# Report");
  write("findings.json", JSON.stringify(found.map(reported)));
  write(
    "open-problem-checks.json",
    JSON.stringify({ checks: checks.map(([letter, answer]) => ({ fingerprint: fp(letter), answer })) }),
  );
  await test.raw
    .update(scans)
    .set({ branch: params.ref ?? "develop" })
    .where(eq(scans.id, params.scanId));
  await Effect.runPromise(
    recordScanTxSvc(
      test.pool,
      { REPORTS: env.REPORTS, DATA_MASTER_KEY: TEST_DATA_MASTER_KEY },
      params,
      "succeeded",
      null,
      null,
    ),
  );
};

const queuedBy = async (res: Response) => QueuedSchema.parse(await dataOf(res)).scanId;

const diffOf = async (scanId: string) => DiffSchema.parse(await dataOf(await send(`/scans/${scanId}/diff`)));

const branchFindings = async () =>
  BranchFindingsSchema.parse(
    await dataOf(await send(`/repos/${repoId}/findings?branch=main&limit=100`)),
  ).findings.toSorted((a, b) => a.title.localeCompare(b.title));

describe("a fix check", () => {
  it("hands the Runner the open problems of the first Scan's Branch, worst first", async () => {
    const first = await branchScan([
      ["a", "low"],
      ["b", "critical"],
    ]);

    const { job } = await claim(await queuedBy(await startFixCheck(first)));

    expect(handedOver(job)).toEqual(["problem b", "problem a"]);
  });

  it("is a one-off Scan: it takes no Branch place, adds nothing to a Branch and does not move the default", async () => {
    const first = await branchScan([["a", "high"]]);
    const scanId = await queuedBy(await startFixCheck(first, { ref: undefined }));
    const { params } = await claim(scanId);

    await finish({ ...params, ref: undefined }, ["a"]);

    const [scan] = await test.raw
      .select({ status: scans.status, branchId: scans.branchId, reason: scans.untrackedReason })
      .from(scans)
      .where(eq(scans.id, scanId));
    const branches = await test.raw
      .select({ name: scanRepoBranches.name })
      .from(scanRepoBranches)
      .where(eq(scanRepoBranches.repoId, repoId));
    const [repo] = await test.raw
      .select({ defaultBranch: scanRepos.defaultBranch })
      .from(scanRepos)
      .where(eq(scanRepos.id, repoId));
    expect({ scan, branches, repo }).toEqual({
      scan: { status: "succeeded", branchId: null, reason: expect.stringContaining(first) },
      branches: [{ name: "main" }],
      repo: { defaultBranch: "main" },
    });
  });

  it("answers each old problem found again, not found or not re-checked, and closes or decides none", async () => {
    const first = await branchScan(["a", "b", "c", "d", "e"].map((letter) => [letter, "high"]));
    const before = await branchFindings();
    const scanId = await queuedBy(await startFixCheck(first));
    const { params } = await claim(scanId);

    await finish(
      params,
      ["a", "n"],
      [
        ["b", "still_there"],
        ["c", "gone"],
        ["d", "not_reached"],
      ],
    );

    expect({ diff: await diffOf(scanId), branch: await branchFindings() }).toEqual({
      diff: {
        previousScanId: first,
        new: ["problem n"],
        fixed: [],
        fixCheck: {
          firstScanId: first,
          foundAgain: ["problem a", "problem b"],
          notFound: ["problem c"],
          notRechecked: ["problem d", "problem e"],
        },
      },
      branch: before,
    });
    expect(before).toHaveLength(5);
  });

  it("never says not found of a problem it was not given, whatever the check wrote", async () => {
    const letters = Array.from({ length: 51 }, (_, index) => String.fromCharCode(0x100 + index));
    const last = letters[50];
    const first = await branchScan(letters.map((letter) => [letter, letter === last ? "low" : "high"]));
    const scanId = await queuedBy(await startFixCheck(first));
    const { params, job } = await claim(scanId);

    await finish(params, [], [[last, "gone"]]);

    const { fixCheck } = await diffOf(scanId);
    expect({
      given: handedOver(job).length,
      notFound: fixCheck.notFound,
      listed: fixCheck.notRechecked.length,
    }).toEqual({ given: 50, notFound: [], listed: 51 });
  });

  it("lists a problem that a Branch Scan queued after it found before the Runner took the job", async () => {
    const first = await branchScan([["a", "high"]]);
    const scanId = await queuedBy(await startFixCheck(first));
    const later = await branchScan([
      ["b", "high"],
      ["c", "high"],
    ]);
    await test.raw
      .update(scans)
      .set({ createdAt: new Date(Date.now() + 60_000) })
      .where(eq(scans.id, later));
    const { params } = await claim(scanId);

    await finish(
      params,
      ["b"],
      [
        ["a", "gone"],
        ["c", "gone"],
      ],
    );

    const { new: added, fixCheck } = await diffOf(scanId);
    expect({ added, fixCheck }).toEqual({
      added: [],
      fixCheck: {
        firstScanId: first,
        foundAgain: ["problem b"],
        notFound: ["problem a", "problem c"],
        notRechecked: [],
      },
    });
  });

  it("is not given a problem outside its folders, so that one is never not found", async () => {
    const letters = ["a", "b", "c", "d"];
    const first = await branchScan(letters.map((letter) => [letter, "high"]));
    for (const [letter, file] of [
      ["b", "web/b.ts"],
      ["c", "src-old/c.ts"],
      ["d", null],
    ] as const)
      await test.raw
        .update(scanFindings)
        .set({ file })
        .where(eq(scanFindings.fingerprint, fp(letter)));
    const scanId = await queuedBy(await startFixCheck(first));
    const { params, job } = await claim(scanId, ["src"]);

    await finish(
      params,
      [],
      letters.map((letter) => [letter, "gone"]),
    );

    const { fixCheck } = await diffOf(scanId);
    expect({ given: handedOver(job), notFound: fixCheck.notFound, notRechecked: fixCheck.notRechecked }).toEqual({
      given: ["problem a"],
      notFound: ["problem a"],
      notRechecked: ["problem b", "problem c", "problem d"],
    });
  });

  it("refuses to name a fix check, and says which Scan to name", async () => {
    const first = await branchScan([["a", "high"]]);
    const fixCheck = await queuedBy(await startFixCheck(first));
    const { params } = await claim(fixCheck);
    await finish(params);

    const res = await startFixCheck(fixCheck);

    expect({ status: res.status, message: await messageOf(res) }).toEqual({
      status: 400,
      message: expect.stringContaining(`Name Scan ${first} instead`),
    });
  });

  it.each([
    ["no such Scan", {}, "has no Scan"],
    ["a failed Scan", { status: "failed" as const, partial: null, profileMet: null }, "has not succeeded"],
    ["a one-off Scan", { branchId: null, untrackedReason: "a tag" }, "one-off Scan (a tag)"],
  ])("refuses %s as the first Scan, and starts nothing", async (_label, change, expected) => {
    const first = await branchScan([["a", "high"]]);
    if (Object.keys(change).length > 0) await test.raw.update(scans).set(change).where(eq(scans.id, first));
    const named = Object.keys(change).length > 0 ? first : "nothing-by-this-id";

    const res = await startFixCheck(named, { ref: "refused" });

    const started = await test.raw.select({ id: scans.id }).from(scans).where(eq(scans.ref, "refused"));
    expect({ status: res.status, message: await messageOf(res), started }).toEqual({
      status: 400,
      message: expect.stringContaining(expected),
      started: [],
    });
  });

  it("is still a fix check of the same first Scan when it is resumed", async () => {
    const first = await branchScan([["a", "high"]]);
    const failed = await queuedBy(await startFixCheck(first));
    await claim(failed);
    await test.raw.update(scans).set({ status: "failed", finishedAt: new Date() }).where(eq(scans.id, failed));

    const resumed = await queuedBy(await send(`/scans/${failed}/resume`, {}));

    const detail = z.object({ fixCheckOf: z.string().nullable() }).parse(await dataOf(await send(`/scans/${resumed}`)));
    expect(detail).toEqual({ fixCheckOf: first });
  });
});
