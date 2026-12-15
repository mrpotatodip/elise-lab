import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  crossCheckRunnerJobs,
  scanCrossCheckVerdicts,
  scanFindings,
  scanFindingTriage,
  scanRepos,
  scans,
  tenantProjects,
  tenantRunners,
} from "@repo/db-elise/schema";
import {
  CROSS_CHECK_VERDICT_VALUES,
  CrossCheckResultSavedSchema,
  CrossCheckVerdictSchema,
  ProjectSchema,
  type AccessPower,
  type CrossCheckCitation,
  type RunnerIdentity,
  type SaveCrossCheckResultBody,
} from "@repo/contracts/elise";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { API_URL, DASHBOARD, Envelope, fp, LONE_URL, WATCHER, WEB_URL } from "./cross-check-fixtures";

const RUNNER_TOKEN = "cross-check-runner-token";
const OTHER_RUNNER_TOKEN = "cross-check-other-runner-token";
const WEB_COMMIT = "web-commit-1";
const API_COMMIT = "api-commit-1";
const NOTE = "the API checks the user id in src/auth.ts";

const FP_A = fp("a");
const FP_B = fp("b");

let test: TestDb;
let tenantId: string;
let otherTenantId: string;
let projectId: string;
let otherProjectId: string;
let web: string;
let api: string;
let lone: string;
let otherRepo: string;
let runner: RunnerIdentity;
let otherRunner: RunnerIdentity;
let held: ReadonlySet<AccessPower> = DASHBOARD;
let counter = 0;

const identities = new Map<string, () => RunnerIdentity>([
  [RUNNER_TOKEN, () => runner],
  [OTHER_RUNNER_TOKEN, () => otherRunner],
]);
const app = tenantRouteApp(() => test, {
  sessionUserId: async () => "reader",
  userHasPower: async (_c, _userId, _accountId, power) => held.has(power),
  runnerIdentity: async (_c, token) => identities.get(token)?.() ?? null,
});

const CitationCasesSchema = z.object({
  cases: z.array(
    z.object({
      name: z.string(),
      verdict: z.enum(CROSS_CHECK_VERDICT_VALUES),
      cites: z.boolean(),
      stored: z.enum(CROSS_CHECK_VERDICT_VALUES),
    }),
  ),
});
const CITATION_CASES = CitationCasesSchema.parse(
  JSON.parse(
    readFileSync(
      resolve(__dirname, "../../../../../../packages/contracts/fixtures/cross-check-citations/cases.json"),
      "utf8",
    ),
  ),
).cases;

const ProjectsOut = z.array(ProjectSchema);
const FindingsOut = z.object({
  findings: z.array(z.object({ fingerprint: z.string(), crossCheck: CrossCheckVerdictSchema.nullish() })),
});

const commits = (over: { web?: string; api?: string } = {}) => [
  { repoId: web, branch: "main", commit: over.web ?? WEB_COMMIT },
  { repoId: api, branch: "main", commit: over.api ?? API_COMMIT },
];

const judged = (
  verdict: "confirmed" | "mitigated" | "unverified",
  over: Partial<{ repoId: string; fingerprint: string; citations: CrossCheckCitation[]; note: string | null }> = {},
) => ({
  repoId: web,
  fingerprint: FP_A,
  verdict,
  citations: [{ repoId: api, file: "src/auth.ts", line: 12 }],
  note: NOTE,
  ...over,
});

const resultOf = (over: Partial<SaveCrossCheckResultBody> = {}): SaveCrossCheckResultBody => ({
  jobId: `cc_test_${counter}`,
  outcome: "succeeded",
  repos: commits(),
  verdicts: [judged("mitigated")],
  ...over,
});

const post = async (body: SaveCrossCheckResultBody, project = projectId, token = RUNNER_TOKEN) => {
  const { env } = fakeBindings();
  const res = await app.fetch(
    new Request(`http://localhost/runners/cross-checks/${project}/result`, {
      method: "POST",
      headers: new Headers({ authorization: `Bearer ${token}`, "content-type": "application/json" }),
      body: JSON.stringify(body),
    }),
    env,
    testExecutionContext,
  );
  return { status: res.status, body: Envelope.parse(await res.json()) };
};

const claimJob = async (state: "claimed" | "queued" = "claimed") => {
  counter += 1;
  await test.raw.insert(crossCheckRunnerJobs).values({
    id: `cc_test_${counter}`,
    tenantId,
    projectId,
    runnerId: runner.runnerId,
    state,
    payloadJson: JSON.stringify({ repos: [{ repoId: web }, { repoId: api }] }),
  });
};

const findingsOf = async (scanId: string) => {
  const res = await callAs(app, tenantId, `/findings?scanId=${scanId}`);
  return FindingsOut.parse(Envelope.parse(await res.json()).data).findings;
};
const verdictOf = async (scanId: string, fingerprint: string) =>
  (await findingsOf(scanId)).find((finding) => finding.fingerprint === fingerprint)?.crossCheck ?? null;
const rows = () => test.raw.select().from(scanCrossCheckVerdicts);
const verdictRoute = async (repoId: string) =>
  Envelope.parse(await (await callAs(app, tenantId, `/repos/${repoId}/verdict`)).json());

const seedScan = async (repoId: string, commitSha: string, createdAt: string, accountId = tenantId) => {
  counter += 1;
  const id = `cc-scan-${counter}`;
  await test.raw.insert(scans).values(
    scanValues(accountId, repoId, id, createdAt, {
      skill: "full",
      branch: "main",
      branchId: await branchIdOf(test, repoId),
      commitSha,
    }),
  );
  return id;
};
const seedFinding = (scanId: string, fingerprint: string, title: string) =>
  test.raw.insert(scanFindings).values({
    tenantId,
    scanId,
    findingId: title,
    fingerprint,
    status: "confirmed",
    severity: "high",
    title,
    class: "authz",
  });

let webScan: string;
let apiScan: string;

beforeAll(async () => {
  test = await openTestDb();
  const acme = await seedTenant(test, "acme");
  tenantId = acme.tenantId;
  const other = await seedTenant(test, "other");
  otherTenantId = other.tenantId;
  web = await seedRepo(test, tenantId, WEB_URL);
  api = await seedRepo(test, tenantId, API_URL);
  lone = await seedRepo(test, tenantId, LONE_URL);
  otherRepo = await seedRepo(test, otherTenantId, "https://github.com/other/app");
  [{ id: projectId }, { id: otherProjectId }] = [
    ...(await test.raw.insert(tenantProjects).values({ tenantId, name: "Shop" }).returning()),
    ...(await test.raw.insert(tenantProjects).values({ tenantId: otherTenantId, name: "Shop" }).returning()),
  ];
  await test.raw.update(scanRepos).set({ projectId, projectRole: "frontend" }).where(eq(scanRepos.id, web));
  await test.raw.update(scanRepos).set({ projectId, projectRole: "api" }).where(eq(scanRepos.id, api));
  runner = { runnerId: crypto.randomUUID(), name: "laptop", accountId: tenantId, accountName: "acme" };
  otherRunner = { runnerId: crypto.randomUUID(), name: "other", accountId: otherTenantId, accountName: "other" };
  await test.raw
    .insert(tenantRunners)
    .values({ id: runner.runnerId, tenantId, name: "laptop", createdBy: acme.partyId });
  webScan = await seedScan(web, WEB_COMMIT, "2026-12-01T00:00:00Z");
  apiScan = await seedScan(api, API_COMMIT, "2026-12-01T00:00:00Z");
  await seedFinding(webScan, FP_A, "Client trusts the user id");
  await seedFinding(webScan, FP_B, "Other web finding");
  await seedFinding(apiScan, FP_B, "API finding");
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  held = DASHBOARD;
  await test.raw.delete(scanCrossCheckVerdicts);
  await test.raw.delete(crossCheckRunnerJobs);
  await test.raw.delete(scanFindingTriage);
  await test.raw.update(scanRepos).set({ projectId, projectRole: "api" }).where(eq(scanRepos.id, api));
  await claimJob();
  await test.raw
    .delete(scans)
    .where(and(eq(scans.tenantId, tenantId), eq(scans.skill, "full"), eq(scans.commitSha, "newer-commit")));
});

describe("POST /runners/cross-checks/:projectId/result", () => {
  it("keeps a verdict with its citation, note and commits, and shows it on the Finding", async () => {
    const saved = await post(resultOf());

    expect(saved.status).toBe(200);
    expect(CrossCheckResultSavedSchema.parse(saved.body.data)).toEqual({
      recorded: true,
      stored: 1,
      downgraded: 0,
      dropped: 0,
    });
    expect(await verdictOf(webScan, FP_A)).toMatchObject({
      verdict: "mitigated",
      citations: [{ repoId: api, file: "src/auth.ts", line: 12 }],
      note: NOTE,
      commits: commits(),
      outOfDate: false,
    });
  });

  it.each(CITATION_CASES.map((fixture) => [fixture.name, fixture] as const))(
    "applies the shared citation rule: %s",
    async (_name, fixture) => {
      await post(resultOf({ verdicts: [judged(fixture.verdict, fixture.cites ? {} : { citations: [] })] }));

      expect((await verdictOf(webScan, FP_A))?.verdict).toBe(fixture.stored);
    },
  );

  it("refuses a citation that names a Repo outside the Project and writes nothing", async () => {
    const refused = await post(
      resultOf({
        verdicts: [
          judged("confirmed", { fingerprint: FP_B }),
          judged("mitigated", { citations: [{ repoId: lone, file: "a.ts", line: 1 }] }),
        ],
      }),
    );

    expect(refused.status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it.each([
    ["a Finding", (repoId: string) => judged("confirmed", { repoId })],
    ["a citation", (repoId: string) => judged("confirmed", { citations: [{ repoId, file: "a.ts", line: 1 }] })],
    ["a commit", () => judged("confirmed")],
  ])("refuses %s that names a Repo of another Account and writes nothing", async (label, verdictFor) => {
    const verdicts = [verdictFor(otherRepo)];
    const repos = label === "a commit" ? [...commits(), { repoId: otherRepo, branch: "main", commit: "x" }] : commits();
    const refused = await post(resultOf({ verdicts, repos }));

    expect(refused.status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("refuses a verdict for a Finding the Repo does not hold", async () => {
    const refused = await post(resultOf({ verdicts: [judged("confirmed", { fingerprint: fp("9") })] }));

    expect(refused.status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("answers 404 for a Project of another Account", async () => {
    expect((await post(resultOf(), otherProjectId)).status).toBe(404);
  });

  it("answers 401 for a token no Runner holds", async () => {
    expect((await post(resultOf(), projectId, "nobody")).status).toBe(401);
  });

  it.each([
    ["no job at all", async () => {}],
    ["a job that only waits", () => claimJob("queued")],
  ])("refuses a result for %s and writes nothing", async (_label, setup) => {
    await test.raw.delete(crossCheckRunnerJobs);
    await setup();

    const refused = await post(resultOf());

    expect(refused.status).toBe(409);
    expect(await rows()).toHaveLength(0);
  });

  it("refuses a result that names another job and writes nothing", async () => {
    const refused = await post(resultOf({ jobId: "cc_other_job" }));

    expect(refused.status).toBe(409);
    expect(await rows()).toHaveLength(0);
  });

  it("refuses a second result for a job that already ended", async () => {
    await post(resultOf());

    const again = await post(resultOf({ verdicts: [judged("confirmed")] }));

    expect(again.status).toBe(409);
    expect((await rows())[0]?.verdict).toBe("mitigated");
  });

  it("lets only one of two results for one claim write", async () => {
    const [first, second] = await Promise.all([
      post(resultOf({ verdicts: [judged("mitigated")] })),
      post(resultOf({ verdicts: [judged("confirmed")] })),
    ]);

    expect([first.status, second.status].toSorted()).toEqual([200, 409]);
    expect(await rows()).toHaveLength(1);
  });

  it("ignores a Repo that left the Project since the run started, and keeps the rest", async () => {
    await test.raw.update(scanRepos).set({ projectId: null, projectRole: null }).where(eq(scanRepos.id, api));

    const saved = await post(
      resultOf({
        verdicts: [judged("unverified", { citations: [] }), judged("confirmed", { repoId: api, fingerprint: FP_B })],
      }),
    );

    expect(saved.status).toBe(200);
    expect(CrossCheckResultSavedSchema.parse(saved.body.data)).toMatchObject({ stored: 1, dropped: 1 });
    expect((await rows()).map((row) => [row.repoId, row.fingerprint, row.commitsJson.map((c) => c.repoId)])).toEqual([
      [web, FP_A, [web]],
    ]);
  });

  it("drops a verdict that cites a Repo that left the Project", async () => {
    await test.raw.update(scanRepos).set({ projectId: null, projectRole: null }).where(eq(scanRepos.id, api));

    const saved = await post(resultOf());

    expect(saved.status).toBe(200);
    expect(CrossCheckResultSavedSchema.parse(saved.body.data)).toMatchObject({ stored: 0, dropped: 1 });
    expect(await rows()).toHaveLength(0);
  });

  it("gives no verdict to a Finding that is no longer open, and says it dropped it", async () => {
    await test.raw.insert(scanFindingTriage).values({
      tenantId,
      repoId: web,
      fingerprint: FP_B,
      status: "false_positive",
    });

    const saved = await post(resultOf({ verdicts: [judged("mitigated"), judged("confirmed", { fingerprint: FP_B })] }));

    expect(saved.status).toBe(200);
    expect(CrossCheckResultSavedSchema.parse(saved.body.data)).toMatchObject({ stored: 1, dropped: 1 });
    expect((await rows()).map((row) => row.fingerprint)).toEqual([FP_A]);
  });

  it.each([
    ["failed", "failed"],
    ["stopped", "cancelled"],
  ] as const)("keeps why a %s run ended, sealed, and shows it on the Project", async (outcome, state) => {
    await post(resultOf({ outcome, reason: "https://github.com/acme/api is not checked out", verdicts: [] }));

    const [job] = await test.raw.select().from(crossCheckRunnerJobs);
    const listed = ProjectsOut.parse(Envelope.parse(await (await callAs(app, tenantId, "/projects")).json()).data);
    expect(job?.state).toBe(state);
    expect(job?.reason?.startsWith("sealed:v1:")).toBe(true);
    expect(listed.find((project) => project.id === projectId)?.crossCheck).toMatchObject({
      state,
      reason: "https://github.com/acme/api is not checked out",
    });
  });

  it("hides the last run from a login without the Dashboard Power", async () => {
    await post(resultOf({ outcome: "failed", reason: "boom", verdicts: [] }));
    held = WATCHER;

    const listed = ProjectsOut.parse(Envelope.parse(await (await callAs(app, tenantId, "/projects")).json()).data);

    expect(listed.every((project) => project.crossCheck === undefined)).toBe(true);
  });

  it("marks the verdict of a Finding a later successful run did not judge as out of date", async () => {
    await post(resultOf({ verdicts: [judged("mitigated"), judged("confirmed", { fingerprint: FP_B })] }));
    await claimJob();

    await post(resultOf({ verdicts: [judged("confirmed", { note: "again" })] }));

    expect(await verdictOf(webScan, FP_A)).toMatchObject({ verdict: "confirmed", outOfDate: false });
    expect(await verdictOf(webScan, FP_B)).toMatchObject({
      verdict: "confirmed",
      outOfDate: true,
      outOfDateReason: "not_judged_again",
    });
  });

  it("gives a Finding the result does not mention no verdict row", async () => {
    await post(resultOf());

    expect((await rows()).map((row) => row.fingerprint)).toEqual([FP_A]);
    expect(await verdictOf(webScan, FP_B)).toBeNull();
  });

  it("replaces the verdict of each Finding it judges and keeps the one of a Finding it skips", async () => {
    await post(
      resultOf({
        verdicts: [judged("mitigated"), judged("confirmed", { fingerprint: FP_B })],
      }),
    );
    await claimJob();
    await post(
      resultOf({
        repos: commits({ web: "web-commit-2" }),
        verdicts: [judged("confirmed", { note: "no check found" })],
      }),
    );

    expect(await verdictOf(webScan, FP_A)).toMatchObject({
      verdict: "confirmed",
      note: "no check found",
      commits: commits({ web: "web-commit-2" }),
    });
    expect(await verdictOf(webScan, FP_B)).toMatchObject({ verdict: "confirmed", commits: commits() });
    expect(await rows()).toHaveLength(2);
  });

  it.each(["failed", "stopped"] as const)("writes and changes nothing for a %s run", async (outcome) => {
    await post(resultOf());
    await claimJob();
    const before = await rows();

    const ended = await post(
      resultOf({
        outcome,
        verdicts: [judged("confirmed", { note: "new" }), judged("mitigated", { fingerprint: FP_B })],
      }),
    );

    expect(CrossCheckResultSavedSchema.parse(ended.body.data)).toEqual({
      recorded: false,
      stored: 0,
      downgraded: 0,
      dropped: 0,
    });
    expect(await rows()).toEqual(before);
  });

  it("seals the note and the citations at rest and opens them on read", async () => {
    await post(resultOf());
    const [row] = await rows();

    expect(row.note?.startsWith("sealed:v1:")).toBe(true);
    expect(row.citationsJson.startsWith("sealed:v1:")).toBe(true);
    expect(JSON.stringify(row)).not.toContain("src/auth.ts");
    expect((await verdictOf(webScan, FP_A))?.note).toBe(NOTE);
  });
});

describe("a verdict beside a Finding", () => {
  it("changes no decision, no Finding and no Verdict", async () => {
    const decisionsBefore = await test.raw.select().from(scanFindingTriage);
    const findingsBefore = (await findingsOf(webScan)).map(({ crossCheck: _hint, ...rest }) => rest);
    const verdictBefore = await verdictRoute(web);

    await post(resultOf({ verdicts: [judged("mitigated"), judged("confirmed", { fingerprint: FP_B })] }));

    expect(await test.raw.select().from(scanFindingTriage)).toEqual(decisionsBefore);
    expect((await findingsOf(webScan)).map(({ crossCheck: _hint, ...rest }) => rest)).toEqual(findingsBefore);
    expect(await verdictRoute(web)).toEqual(verdictBefore);
  });

  it.each([
    ["the Finding's Repo", () => web],
    ["the cited Repo", () => api],
  ])("reads as out of date when %s has a newer Scan of another commit", async (_label, repoOf) => {
    await post(resultOf());
    await seedScan(repoOf(), "newer-commit", "2999-01-01T00:00:00Z");

    const stale = await verdictOf(webScan, FP_A);

    expect(stale).toMatchObject({ verdict: "mitigated", outOfDate: true, outOfDateReason: "newer_scan" });
    expect(await rows()).toHaveLength(1);
  });

  it("judges each verdict against its own time, not the oldest one's", async () => {
    await post(resultOf({ verdicts: [judged("mitigated"), judged("confirmed", { fingerprint: FP_B })] }));
    await test.raw.update(crossCheckRunnerJobs).set({ finishedAt: new Date("2026-12-01T00:00:00Z") });
    await test.raw
      .update(scanCrossCheckVerdicts)
      .set({ judgedAt: new Date("2026-12-02T00:00:00Z") })
      .where(eq(scanCrossCheckVerdicts.fingerprint, FP_A));
    await test.raw
      .update(scanCrossCheckVerdicts)
      .set({ judgedAt: new Date("2026-12-10T00:00:00Z") })
      .where(eq(scanCrossCheckVerdicts.fingerprint, FP_B));
    await seedScan(web, "newer-commit", "2026-12-05T00:00:00Z");

    expect((await verdictOf(webScan, FP_A))?.outOfDate).toBe(true);
    expect((await verdictOf(webScan, FP_B))?.outOfDate).toBe(false);
  });

  it("names the Repos a verdict cites and read", async () => {
    await post(resultOf());

    const verdict = await verdictOf(webScan, FP_A);

    expect(verdict?.repos?.toSorted((a, b) => a.repo.localeCompare(b.repo))).toEqual([
      { repoId: api, repo: API_URL },
      { repoId: web, repo: WEB_URL },
    ]);
  });

  it("stays current when a newer Scan read the same commit", async () => {
    await post(resultOf());
    await seedScan(web, WEB_COMMIT, "2999-01-01T00:00:00Z");

    expect((await verdictOf(webScan, FP_A))?.outOfDate).toBe(false);
  });

  it("is hidden from a login without the Dashboard Power", async () => {
    await post(resultOf());
    held = WATCHER;

    const res = await callAs(app, tenantId, `/repos/${web}/findings`);
    const seen = FindingsOut.parse(Envelope.parse(await res.json()).data).findings;

    expect(seen.map((finding) => finding.fingerprint).toSorted()).toEqual([FP_A, FP_B]);
    expect(seen.map((finding) => finding.crossCheck ?? null)).toEqual([null, null]);
  });

  it("shows on the Repo's Findings for a login with the Dashboard Power", async () => {
    await post(resultOf());

    const res = await callAs(app, tenantId, `/repos/${web}/findings`);
    const seen = FindingsOut.parse(Envelope.parse(await res.json()).data).findings;

    expect(seen.find((finding) => finding.fingerprint === FP_A)?.crossCheck?.verdict).toBe("mitigated");
  });
});
