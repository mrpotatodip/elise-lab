import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import {
  platformMasterPlans,
  scanFindings,
  scanFindingTriage,
  scanRepoBranches,
  scanRepos,
  scanRunnerJobs,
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
import { FixCheckAnswerSchema, FixCheckAnswersSchema } from "#/modules/scan-records/schemas";
import { scanKey } from "#/modules/scan-store";
import { unsealerEffect } from "#/modules/sealed-data";
import type { ScanParams } from "#/schemas";

const REPO = "https://github.com/octocat/Hello-World";
const fp = (letter: string) => letter.repeat(64);

let test: TestDb;
let acme: string;
let createdBy: string;
let repoId: string;
let runnerId: string;
let tick = 0;
const VERIFIES = ["git", "verify_fix"];
let runnerSources = VERIFIES;
const app = tenantRouteApp(() => test, { connectedRunnerSources: () => Effect.succeed(runnerSources) });
const { env, store, createdFull } = fakeBindings();

const EnvelopeSchema = z.object({ data: z.unknown() });
const QueuedSchema = z.object({ scanId: z.string() });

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
  fix_check_findings?: string[];
  scope_paths?: string[];
};

afterEach(async () => {
  runnerSources = VERIFIES;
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

const claim = async (scanId: string, scopePaths?: string[], sources?: string[]) => {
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
      ...createdFull.find((one) => one.id === scanId)?.params.options,
    },
    keySource: "account",
    runnerId,
    createdAt: row.createdAt.toISOString(),
  };
  await runnerSandbox(test.http, params, runnerId).launchAgent(params.options);
  const job = await Effect.runPromise(claimJobSvc(test.http, runnerId, sources ?? VERIFIES));
  if (sources === undefined) await test.raw.update(scans).set({ verifyOnly: false }).where(eq(scans.id, scanId));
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

  it("is refused on a Runner that cannot verify only, which is told to update, and starts nothing", async () => {
    const first = await branchScan([["a", "high"]]);

    runnerSources = ["git", "archive", "cross_check"];

    const res = await startFixCheck(first, { ref: "old-runner" });

    const started = await test.raw.select({ id: scans.id }).from(scans).where(eq(scans.ref, "old-runner"));
    expect({ status: res.status, message: await messageOf(res), started }).toEqual({
      status: 400,
      message: expect.stringContaining("Update the Runner"),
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

const AnswersSchema = z.object({
  fixCheck: z.object({
    foundAgain: z.array(z.object({ title: z.string() })),
    notFound: z.array(z.object({ title: z.string() })),
    notRechecked: z.array(z.object({ title: z.string() })),
    answers: z.array(
      z.object({
        title: z.string(),
        answer: z.string(),
        fix: z.object({ file: z.string(), line: z.number() }).optional(),
        reason: z.string().optional(),
      }),
    ),
  }),
});

describe("a fix check that only verifies", () => {
  const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXY"];
  const fixAt = { file: "src/middleware.ts", line: 4 };

  const verified = async () => {
    const first = await branchScan(LETTERS.map((letter) => [letter, letter === "Y" ? "low" : "high"]));
    const scanId = await queuedBy(await startFixCheck(first));
    const { params, job } = await claim(scanId, undefined, ["git", "verify_fix"]);
    store.set(
      scanKey(params.accountId, scanId, "fix-check-answers.json"),
      JSON.stringify({
        answers: [
          { fingerprint: fp("a"), answer: "fix_seen", ...fixAt },
          { fingerprint: fp("b"), answer: "still_there" },
          { fingerprint: fp("c"), answer: "cant_tell", reason: "the file is gone" },
          { fingerprint: fp("d"), answer: "fix_seen", file: "src/d.ts" },
          { fingerprint: fp("Y"), answer: "fix_seen", ...fixAt },
        ],
      }),
    );
    await finish(params, ["z"]);
    return { scanId, job };
  };

  it("answers each problem fix seen, still there or can't tell, and never reads silence as a fix", async () => {
    const { scanId, job } = await verified();

    const { fixCheck } = AnswersSchema.parse(await dataOf(await send(`/scans/${scanId}/diff`)));
    const answerTo = (letter: string) => fixCheck.answers.find((one) => one.title === `problem ${letter}`);

    expect({
      told: job?.verifyOnly,
      count: fixCheck.answers.length,
      answers: ["a", "b", "c", "d", "e", "Y"].map((letter) => answerTo(letter)),
      oldLists: [fixCheck.notFound, fixCheck.foundAgain].map((list) => list.map((one) => one.title)),
      cantTellCount: fixCheck.notRechecked.length,
    }).toEqual({
      told: true,
      count: 51,
      answers: [
        { title: "problem a", answer: "fix_seen", fix: fixAt },
        { title: "problem b", answer: "still_there" },
        { title: "problem c", answer: "cant_tell", reason: "the file is gone" },
        { title: "problem d", answer: "cant_tell", reason: "the answer named no file and line" },
        { title: "problem e", answer: "cant_tell", reason: "not reached" },
        { title: "problem Y", answer: "cant_tell", reason: "not handed to the Scan" },
      ],
      oldLists: [["problem a"], ["problem b"]],
      cantTellCount: 49,
    });
  });

  it("is failed with the update message when the Runner that claims it can no longer verify only", async () => {
    const first = await branchScan([["a", "high"]]);
    const scanId = await queuedBy(await startFixCheck(first));

    const { job } = await claim(scanId, undefined, ["git", "archive", "cross_check"]);

    const [row] = await test.raw.select().from(scanRunnerJobs).where(eq(scanRunnerJobs.scanId, scanId));
    const unsealer = await Effect.runPromise(unsealerEffect(test.http, TEST_DATA_MASTER_KEY, acme));
    expect({ job, state: row.state, error: await unsealer.textOrNull(row.error) }).toEqual({
      job: null,
      state: "failed",
      error: expect.stringContaining("Update the Runner"),
    });
  });

  it("refuses to list its Findings, so an older app that counts them never passes", async () => {
    const { scanId } = await verified();

    const res = await send(`/findings?scanId=${scanId}`);

    expect({ status: res.status, message: await messageOf(res) }).toEqual({
      status: 400,
      message: expect.stringContaining(`elise diff ${scanId}`),
    });
  });

  it("records that it was verify-only, records no Findings and seals what the agent wrote", async () => {
    const { scanId } = await verified();

    const detail = z.object({ verifyOnly: z.boolean() }).parse(await dataOf(await send(`/scans/${scanId}`)));
    const [row] = await test.raw.select().from(scans).where(eq(scans.id, scanId));
    const findings = await test.raw.select().from(scanFindings).where(eq(scanFindings.scanId, scanId));

    expect({ detail, findings }).toEqual({ detail: { verifyOnly: true }, findings: [] });
    expect(JSON.stringify(row)).not.toMatch(/src\/middleware\.ts|the file is gone/);
  });

  it("has no summary and no commit totals, so it never reads as a Scan with zero Findings", async () => {
    const { scanId } = await verified();
    await test.raw.update(scans).set({ commitSha: "verified-commit" }).where(eq(scans.id, scanId));
    await test.raw.insert(scans).values(
      ["ordinary-1", "ordinary-2"].map((id) =>
        scanValues(acme, repoId, id, "2026-11-02T00:00:00Z", {
          skill: "full",
          partial: false,
          commitSha: "verified-commit",
        }),
      ),
    );

    const detail = z
      .object({ summary: z.unknown(), commitTotals: z.unknown().optional() })
      .parse(await dataOf(await send(`/scans/${scanId}`)));

    expect(detail).toEqual({ summary: null });
  });
});

describe("a fix check that names its problems", () => {
  const named = () =>
    branchScan([
      ["a", "low"],
      ["b", "critical"],
      ["c", "high"],
    ]);
  const startedOn = (ref: string) => test.raw.select({ id: scans.id }).from(scans).where(eq(scans.ref, ref));

  it("hands over and answers only the named problems, by fingerprint or its first characters", async () => {
    const first = await named();
    const scanId = await queuedBy(await startFixCheck(first, { fix_check_findings: [fp("a"), "c".repeat(8)] }));
    const { params, job } = await claim(scanId, undefined, VERIFIES);
    await finish(params);

    const { fixCheck } = AnswersSchema.parse(await dataOf(await send(`/scans/${scanId}/diff`)));

    expect({ handed: handedOver(job), answered: fixCheck.answers.map((one) => one.title).toSorted() }).toEqual({
      handed: ["problem c", "problem a"],
      answered: ["problem a", "problem c"],
    });
  });

  it.each([
    ["an ID no problem has", { fix_check_findings: [fp("a"), "f".repeat(64)] }, "f".repeat(64)],
    ["a problem a person closed", { fix_check_findings: [fp("b")] }, fp("b")],
    ["names without a fix check", { fix_check_of: undefined, fix_check_findings: [fp("a")] }, "goes with fix_check_of"],
    ["folders with a fix check", { scope_paths: ["src"] }, "takes no folders"],
  ])("refuses %s, and starts nothing", async (_label, over, expected) => {
    const first = await named();
    await test.raw
      .insert(scanFindingTriage)
      .values({ tenantId: acme, repoId, fingerprint: fp("b"), status: "false_positive" })
      .onConflictDoNothing();

    const res = await startFixCheck(first, { ref: "not-named", ...over });

    const answer = { status: res.status, message: await messageOf(res), started: await startedOn("not-named") };
    await test.raw.delete(scanFindingTriage);
    expect(answer).toEqual({ status: 400, message: expect.stringContaining(expected), started: [] });
  });

  it("keeps the named problems when it is resumed", async () => {
    const first = await named();
    const failed = await queuedBy(await startFixCheck(first, { fix_check_findings: [fp("a")] }));
    await claim(failed);
    await test.raw.update(scans).set({ status: "failed", finishedAt: new Date() }).where(eq(scans.id, failed));

    const resumed = await queuedBy(await send(`/scans/${failed}/resume`, {}));
    const { job } = await claim(resumed);

    expect(handedOver(job)).toEqual(["problem a"]);
  });
});

describe("the fix check answers the Runner writes", () => {
  it("are read by the engine as written", () => {
    const path = "../../../../../../packages/contracts/fixtures/fix-check-answers/cases.json";
    const written: unknown = JSON.parse(readFileSync(resolve(__dirname, path), "utf8"));
    const { answers } = FixCheckAnswersSchema.parse(written);
    expect(answers.map((answer) => FixCheckAnswerSchema.parse(answer))).toEqual(answers);
  });
});
