import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  accessAuditLog,
  authUser,
  crossCheckRunnerJobs,
  scanFindings,
  scanFindingTriage,
  scanRepos,
  scans,
  tenantProjects,
  tenantRunners,
  tenants,
} from "@repo/db-elise/schema";
import {
  CROSS_CHECK_JOB_FINDINGS_PER_REPO,
  CrossCheckJobSchema,
  CrossCheckStartedSchema,
  type AccessPower,
  type RunnerIdentity,
  type StartCrossCheckBody,
} from "@repo/contracts/elise";
import { fakeBindings, testExecutionContext } from "#/__tests__/fake-bindings";
import { branchIdOf, openTestDb, scanValues, seedRepo, seedTenant, type TestDb } from "#/__tests__/test-db";
import { callAs, tenantRouteApp } from "#/__tests__/tenant-route-harness";
import { realAppDeps } from "#/lib/app-deps";
import type { PlanState } from "#/modules/billing";
import { claimPairingEffect, createRunnerEffect } from "#/modules/runners/queries";
import { API_URL, DASHBOARD, Envelope, fp, LONE_URL, WATCHER, WEB_URL } from "./cross-check-fixtures";

const USER = "cross-check-start-user";
const BOB = "cross-check-start-bob";
const RUNNER_TOKEN = "cross-check-start-runner-token";
const NOW = new Date("2026-12-16T09:00:00Z");

const FP_OPEN = fp("a");
const FP_DECIDED = fp("b");
const FP_API = fp("c");

const MEMBER = DASHBOARD;

const ACTIVE_PLAN: PlanState = {
  planKey: "runner",
  includedCreditUsd: 0,
  keySource: "account",
  creditMarkup: 1,
  creditBalanceUsd: 0,
  monthlyScanAllowance: null,
  hostedScansAllowed: false,
  maxMembers: 20,
  status: "active",
  pastDueSince: null,
};

let test: TestDb;
let tenantId: string;
let partyId: string;
let bobParty: string;
let otherTenantId: string;
let projectId: string;
let loneProjectId: string;
let otherProjectId: string;
let web: string;
let api: string;
let runnerId: string;
let oldRunnerId: string;
let otherRunnerId: string;
let bobRunnerId: string;
let held: ReadonlySet<AccessPower> = MEMBER;
let plan: PlanState | null = ACTIVE_PLAN;
let counter = 0;
let auditSeen = 0;

const identities = new Map<string, () => RunnerIdentity>();
const app = tenantRouteApp(() => test, {
  sessionUserId: async () => USER,
  userHasPower: async (_c, _userId, _accountId, power) => held.has(power),
  monthSpend: () =>
    Effect.succeed({
      spentUsd: 0,
      scans: 0,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      budgetOverrideUsd: null,
      budgetAllowanceUsd: null,
      platformSpentUsd: 0,
      platformReservedUsd: 0,
      ownKey: true,
      plan,
    }),
  connectedRunnerSources: realAppDeps.connectedRunnerSources,
  runnerIdentity: async (_c, token) => identities.get(token)?.() ?? null,
});

const pair = async (account: string, label: string, sources: string[], owner = USER) => {
  counter += 1;
  const created = await Effect.runPromise(
    createRunnerEffect(test.http, {
      tenantId: account,
      actorUserId: owner,
      name: `${label}-${counter}`,
      codeHash: `cross-start-code-${counter}`,
      expiresAt: new Date("2026-12-16T10:00:00Z"),
    }),
  );
  await Effect.runPromise(
    claimPairingEffect(test.http, {
      codeHash: `cross-start-code-${counter}`,
      tokenHash: `cross-start-token-${counter}`,
      now: NOW,
    }),
  );
  await test.raw.update(tenantRunners).set({ jobSources: sources }).where(eq(tenantRunners.id, created.id));
  return created.id;
};

const start = async (project: string, body: StartCrossCheckBody, accountId = tenantId) => {
  const res = await callAs(app, accountId, `/projects/${project}/cross-check`, { method: "POST", body });
  return { status: res.status, body: Envelope.parse(await res.json()) };
};

const claim = async () => {
  const { env } = fakeBindings();
  const res = await app.fetch(
    new Request("http://localhost/runners/cross-checks/claim", {
      method: "POST",
      headers: new Headers({ authorization: `Bearer ${RUNNER_TOKEN}`, "content-type": "application/json" }),
      body: "{}",
    }),
    env,
    testExecutionContext,
  );
  return { status: res.status, body: Envelope.parse(await res.json()) };
};

const seedFinding = async (repoId: string, fingerprint: string, title: string) => {
  counter += 1;
  const scanId = `cc-start-scan-${counter}`;
  await test.raw.insert(scans).values(
    scanValues(tenantId, repoId, scanId, "2026-12-01T00:00:00Z", {
      skill: "full",
      branch: "main",
      branchId: await branchIdOf(test, repoId),
      commitSha: `commit-${counter}`,
    }),
  );
  await test.raw.insert(scanFindings).values({
    tenantId,
    scanId,
    findingId: title,
    fingerprint,
    status: "confirmed",
    severity: "high",
    title,
    class: "authz",
    file: "src/client.ts",
    line: 7,
    impact: "A user reads another user's data",
  });
};

const jobRows = () => test.raw.select().from(crossCheckRunnerJobs);

beforeAll(async () => {
  test = await openTestDb();
  const acme = await seedTenant(test, "acme");
  tenantId = acme.tenantId;
  partyId = acme.partyId;
  await test.raw
    .insert(authUser)
    .values({ id: USER, name: "Ada", email: "cross-start@example.com", emailVerified: true, partyId });
  otherTenantId = (await seedTenant(test, "other")).tenantId;
  web = await seedRepo(test, tenantId, WEB_URL);
  api = await seedRepo(test, tenantId, API_URL);
  const lone = await seedRepo(test, tenantId, LONE_URL);
  const otherRepo = await seedRepo(test, otherTenantId, "https://github.com/other/app");
  const projects = await test.raw
    .insert(tenantProjects)
    .values([
      { tenantId, name: "Shop" },
      { tenantId, name: "Solo" },
      { tenantId: otherTenantId, name: "Shop" },
    ])
    .returning();
  [{ id: projectId }, { id: loneProjectId }, { id: otherProjectId }] = projects;
  await test.raw.update(scanRepos).set({ projectId, projectRole: "frontend" }).where(eq(scanRepos.id, web));
  await test.raw.update(scanRepos).set({ projectId, projectRole: "api" }).where(eq(scanRepos.id, api));
  await test.raw.update(scanRepos).set({ projectId: loneProjectId }).where(eq(scanRepos.id, lone));
  await test.raw.update(scanRepos).set({ projectId: otherProjectId }).where(eq(scanRepos.id, otherRepo));
  await seedFinding(web, FP_OPEN, "Client trusts the user id");
  await seedFinding(web, FP_DECIDED, "Already decided");
  await seedFinding(api, FP_API, "No CSRF token");
  await test.raw.insert(scanFindingTriage).values({
    tenantId,
    repoId: web,
    fingerprint: FP_DECIDED,
    status: "false_positive",
  });
  bobParty = (await seedTenant(test, "bob")).partyId;
  await test.raw
    .insert(authUser)
    .values({ id: BOB, name: "Bob", email: "cross-start-bob@example.com", emailVerified: true, partyId: bobParty });
  bobRunnerId = await pair(tenantId, "bobs", ["git", "cross_check"], BOB);
  runnerId = await pair(tenantId, "laptop", ["git", "cross_check"]);
  oldRunnerId = await pair(tenantId, "old", ["git"]);
  otherRunnerId = await pair(otherTenantId, "stranger", ["git", "cross_check"]);
  identities.set(RUNNER_TOKEN, () => ({ runnerId, name: "laptop", accountId: tenantId, accountName: "acme" }));
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  held = MEMBER;
  plan = ACTIVE_PLAN;
  await test.raw.delete(crossCheckRunnerJobs);
  auditSeen = (await test.raw.select({ id: accessAuditLog.id }).from(accessAuditLog)).length;
});

describe("POST /projects/:projectId/cross-check", () => {
  it("creates a job for a Project with two Repos and returns its ID", async () => {
    const started = await start(projectId, { runner_id: runnerId });

    expect(started.status).toBe(201);
    const data = CrossCheckStartedSchema.parse(started.body.data);
    expect(data).toMatchObject({ projectId, repos: 2 });
    expect((await jobRows()).map((row) => [row.id, row.state, row.runnerId])).toEqual([
      [data.jobId, "queued", runnerId],
    ]);
  });

  it("hands the Runner the Project's Repos, their roles and only their open Findings, sealed at rest", async () => {
    await start(projectId, { runner_id: runnerId, max_budget_usd: 3 });

    const [row] = await jobRows();
    expect(row?.payloadJson.startsWith("sealed:v1:")).toBe(true);
    const claimed = await claim();
    const job = CrossCheckJobSchema.parse(claimed.body.data);
    expect(job).toMatchObject({ kind: "cross_check", projectId, projectName: "Shop", maxBudgetUsd: 3 });
    const frontend = job.repos.find((repo) => repo.role === "frontend");
    const backend = job.repos.find((repo) => repo.role === "api");
    expect(frontend?.repo).toBe(WEB_URL);
    expect(frontend?.findings.map((finding) => finding.fingerprint)).toEqual([FP_OPEN]);
    expect(frontend?.findings[0]).toMatchObject({ title: "Client trusts the user id", file: "src/client.ts" });
    expect(backend?.findings.map((finding) => finding.fingerprint)).toEqual([FP_API]);
    expect((await jobRows())[0]?.state).toBe("claimed");
  });

  it.each([
    ["waits", false],
    ["runs", true],
  ] as const)("refuses a second Cross-check of a Project whose first one %s", async (_label, claimFirst) => {
    await start(projectId, { runner_id: runnerId });
    if (claimFirst) await claim();

    const again = await start(projectId, { runner_id: runnerId });

    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: "cross_check_already_running" } });
    expect(await jobRows()).toHaveLength(1);
  });

  it("starts another once the first one has ended", async () => {
    await start(projectId, { runner_id: runnerId });
    await test.raw.update(crossCheckRunnerJobs).set({ state: "succeeded" });

    const again = await start(projectId, { runner_id: runnerId });

    expect(again.status).toBe(201);
    expect(await jobRows()).toHaveLength(2);
  });

  it("closes a Cross-check that was claimed and never ended, and starts a new one", async () => {
    await start(projectId, { runner_id: runnerId });
    await claim();
    await test.raw.update(crossCheckRunnerJobs).set({ claimedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) });

    const again = await start(projectId, { runner_id: runnerId });

    expect(again.status).toBe(201);
    const rows = await jobRows();
    expect(rows.map((row) => row.state).toSorted()).toEqual(["failed", "queued"]);
    expect(rows.find((row) => row.state === "failed")?.reason).toContain("did not finish");
  });

  it("gives a claim nothing when no job waits", async () => {
    const claimed = await claim();

    expect(claimed.body.data).toBeNull();
  });

  it("refuses a Project with fewer than two Repos, and makes no job", async () => {
    const refused = await start(loneProjectId, { runner_id: runnerId });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      data: null,
      error: { code: "cross_check_needs_two_repos", message: expect.stringContaining("two Repos") },
    });
    expect(await jobRows()).toEqual([]);
  });

  it.each([
    ["a Project of another Account", () => otherProjectId],
    ["a Project that does not exist", () => crypto.randomUUID()],
  ])("refuses %s with a 404", async (_label, project) => {
    const refused = await start(project(), { runner_id: runnerId });

    expect(refused.status).toBe(404);
    expect(await jobRows()).toEqual([]);
  });

  it("refuses a Runner of another Account", async () => {
    const refused = await start(projectId, { runner_id: otherRunnerId });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ error: { code: "cross_check_runner_not_connected" } });
    expect(await jobRows()).toEqual([]);
  });

  it("refuses a Runner another member owns, the same as a Runner of another Account", async () => {
    const refused = await start(projectId, { runner_id: bobRunnerId });
    const elsewhere = await start(projectId, { runner_id: otherRunnerId });

    expect(refused).toEqual(elsewhere);
    expect(refused.status).toBe(400);
    expect(await jobRows()).toEqual([]);
  });

  it("tells the Runner when a Repo had more open Findings than the job carries", async () => {
    const scanId = "cc-start-scan-many";
    await test.raw.insert(scans).values(
      scanValues(tenantId, api, scanId, "2026-12-02T00:00:00Z", {
        skill: "full",
        branch: "main",
        branchId: await branchIdOf(test, api),
        commitSha: "commit-many",
      }),
    );
    await test.raw.insert(scanFindings).values(
      Array.from({ length: CROSS_CHECK_JOB_FINDINGS_PER_REPO + 1 }, (_, index) => ({
        tenantId,
        scanId,
        findingId: `Extra ${index}`,
        fingerprint: `${index}`.padStart(64, "f"),
        status: "confirmed" as const,
        severity: "high" as const,
        title: `Extra ${index}`,
        class: "authz",
      })),
    );
    await start(projectId, { runner_id: runnerId });

    const job = CrossCheckJobSchema.parse((await claim()).body.data);
    await test.raw.delete(scanFindings).where(eq(scanFindings.scanId, scanId));
    await test.raw.delete(scans).where(eq(scans.id, scanId));

    expect(job.repos.map((repo) => [repo.repo, repo.findings.length, repo.truncated]).toSorted()).toEqual([
      [API_URL, CROSS_CHECK_JOB_FINDINGS_PER_REPO, true],
      [WEB_URL, 1, false],
    ]);
  });

  it("refuses a Runner too old to know the job kind, tells the person to update, and queues nothing", async () => {
    const refused = await start(projectId, { runner_id: oldRunnerId });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      error: { code: "cross_check_runner_too_old", message: expect.stringContaining("Update") },
    });
    expect(await jobRows()).toEqual([]);
  });

  it("refuses an Account with no active Plan, as a Scan is", async () => {
    plan = null;
    const refused = await start(projectId, { runner_id: runnerId });

    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ error: { code: "NO_ACTIVE_PLAN" } });
    expect(await jobRows()).toEqual([]);
  });

  it("lets an Account on Free start one, as it may start a Scan", async () => {
    plan = null;
    const res = await callAs(app, tenantId, `/projects/${projectId}/cross-check`, {
      method: "POST",
      body: { runner_id: runnerId },
      env: { FREE_PLAN: "true" },
    });

    expect(res.status).toBe(201);
  });

  it("refuses a person on Free who is not the Account owner, and queues nothing", async () => {
    plan = null;
    const [before] = await test.raw.select().from(tenants).where(eq(tenants.id, tenantId));
    await test.raw.update(tenants).set({ ownerPartyId: bobParty }).where(eq(tenants.id, tenantId));
    const res = await callAs(app, tenantId, `/projects/${projectId}/cross-check`, {
      method: "POST",
      body: { runner_id: runnerId },
      env: { FREE_PLAN: "true" },
    });
    await test.raw.update(tenants).set({ ownerPartyId: before.ownerPartyId }).where(eq(tenants.id, tenantId));

    expect([res.status, Envelope.parse(await res.json()).error]).toMatchObject([403, { code: "FREE_OWNER_ONLY" }]);
    expect(await jobRows()).toEqual([]);
  });

  it("refuses a login without the Power to start a Scan", async () => {
    held = WATCHER;
    const refused = await start(projectId, { runner_id: runnerId });

    expect(refused.status).toBe(403);
    expect(await jobRows()).toEqual([]);
  });

  it("records who started it in the Audit trail", async () => {
    await start(projectId, { runner_id: runnerId });

    const rows = await test.raw
      .select({ action: accessAuditLog.action, actor: accessAuditLog.actorPartyId, subject: accessAuditLog.subjectId })
      .from(accessAuditLog);
    expect(rows.slice(auditSeen)).toEqual([{ action: "cross_check.started", actor: partyId, subject: projectId }]);
  });
});
